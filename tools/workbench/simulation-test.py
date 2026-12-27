"""End-to-end JSON-RPC test. Launches only a generated local model."""
import json
from pathlib import Path
import socket
import subprocess
import sys
import time
import runpy

root = Path(__file__).resolve().parents[2]
adapter = root / 'sdk' / 'simulation' / 'session.py'
model = Path(sys.argv[1]).resolve(strict=True)
if (not model.is_relative_to((root / '.tmp-workbench' / 'profiles').resolve())
        or model.name.lower() not in ('vdw.exe', 'vdw')):
    raise RuntimeError('expected a private Vdw build')
api = runpy.run_path(str(adapter))
wire = api['send']
stream = api['packets']
seq = 0
checks = 0


def connect(peer, key=None, reject=False):
    global seq
    r, w = peer
    incoming = stream(r)

    def call(name, fail=False, **values):
        global seq, checks
        seq += 1
        wire(w, dict(jsonrpc='2.0', id=seq, method='session.'+name, params=values))
        answer = next(incoming)
        assert answer['id'] == seq
        assert ('error' in answer) == fail, (name, answer.get('error'))
        checks += 1
        return answer.get('result')
    info = call('hello', protocol='digwriter.sim/1', key=key, fail=reject)
    return call, info


def trial(attach):
    start = time.monotonic()
    command = [sys.executable, '-B', '-I', str(adapter)] + (['--listen'] if attach else []) + [str(model)]
    proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    try:
        if attach:
            settings = json.loads(proc.stdout.readline())
            address = ('127.0.0.1', settings['port'])

            def open_peer():
                sock = socket.create_connection(address, 4)
                return sock, (sock.makefile('rb'), sock.makefile('wb'))

            with open_peer()[0]:
                pass
            sock, peer = open_peer()
            connect(peer, key='not-a-control-key', reject=True)
            for handle in (*peer, sock):
                handle.close()
            sock, peer = open_peer()
            call, i = connect(peer, key=settings['key'])
        else:
            call, i = connect((proc.stdout, proc.stdin))
        ready = time.monotonic()
        ids = {p['name']: p['id'] for p in i['signals']}
        assert i['precision'] == -9 and i['capabilities']['memoryWrite'] and i['capabilities']['force']
        clk, en, rst, data, stim, index, strobe = [ids['TOP.'+name] for name in
                                                  ('clk','enable','rst_n','data_out','stimulus','index','write_strobe')]
        held, state, ram = [ids['debug_dut.'+name] for name in ('held','state','ram')]
        call('watch', ids=[clk,data,held,state])
        call('clock', pin=clk, halfPeriod=5)
        assert call('step')['time'] == '5'
        assert call('step')['time'] == '10'
        call('write', pin=rst, bits='1')
        call('write', pin=en, bits='1')
        call('write', pin=stim, bits='00110100')
        call('force', pin=data, bits='111', fail=True)
        call('breakpoints', items=[dict(pin=state,bits='01')])
        call('resume', until='200')
        after = 0
        seen = []

        def pull():
            nonlocal after
            result = call('poll', after=after)
            for k, t, changes in result['frames']:
                assert k == after+1
                after = k
                seen.append((t, changes))
            return result

        def stopped():
            deadline = time.monotonic()+8
            while time.monotonic()<deadline:
                result = pull()
                if not result['running'] and not result['more']:
                    return result
                time.sleep(0.005)
            raise RuntimeError('condition did not stop')

        stop = stopped()
        assert stop['time'] == '15' and stop['reason'] == dict(kind='condition', signal=state)
        assert call('read', pin=data)['bits'] == '01101110'
        call('force', pin=held, bits='01000010')
        assert call('read', pin=data)['bits'] == '01000010'
        if attach:
            call('detach')
            for handle in (*peer, sock):
                handle.close()
            sock, peer = open_peer()
            call, again = connect(peer, key=settings['key'])
            assert again['session'] == i['session'] and again['time'] == '15' and held in again['forced']
            assert pull()['frames'] and not pull()['frames']
        call('resume', until='20')
        assert stopped()['time'] == '20'
        call('release', pin=held)
        assert call('read', pin=data)['bits'] == '01101110'
        word = call('memory', pin=ram, index=4)['id']
        call('memory', pin=ram, index=18, fail=True)
        call('write', pin=index, bits='0100')
        call('write', pin=word, bits='11001100')
        assert call('read', pin=word)['bits'] == '11001100'
        call('write', pin=strobe, bits='1')
        call('resume', until='25')
        assert stopped()['time']=='25' and call('read', pin=word)['bits'] == '01101110'
        call('breakpoints', items=[])
        call('resume')
        time.sleep(.018)
        call('watch', ids=[clk, data, held, state, word])
        pause = call('pause')
        assert not pause['running']
        stopped()
        assert any(any(pair[0] == word for pair in changes) for t, changes in seen)
        call('close')
        if attach:
            for handle in (*peer, sock):
                handle.close()
        proc.wait(timeout=4)
        assert not proc.returncode
        print(json.dumps(dict(mode='attach' if attach else 'launch', readyMs=round((ready-start)*1000,2),
                              rows=len(seen),stop=int(stop['time']),assertedReplies=checks)))
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait()


trial(False)
trial(True)
