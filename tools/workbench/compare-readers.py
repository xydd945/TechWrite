"""Isolated Wellen measurements on generated, immutable fixtures only."""
import os
import subprocess
import json
import time
from pathlib import Path
import psutil

base = Path(__file__).resolve().parents[2]
work = base / '.tmp-workbench'
source = work / 'wave-fixtures-v1'
exe = work / 'wellen-target' / 'release' / 'dw-wellen-eval.exe'
if not exe.is_file() or (source / '.owner').read_text() != 'DigWriter generated test waves v1':
    raise RuntimeError('Prepare the comparison binary and fixtures')
env = {**os.environ, 'RAYON_NUM_THREADS': '2'}
samples = []
inputs = ['history', 'medium', 'board1g', 'edge', 'capture']
if (base / 'docs/example/Protocols/capture.fst').exists():
    inputs.append('fst')
for key in inputs:
    if key == 'edge':
        file = base / 'tools/workbench/trace-edge.vcd'
    elif key in ['capture', 'fst']:
        file = base / ('docs/example/Protocols/capture.' + ('fst' if key == 'fst' else 'vcd'))
    else:
        file = source / (key + '.vcd')
    if not file.is_file():
        continue
    for mode in ['parallel', 'serial']:
        for n in range(3):
            if psutil.virtual_memory().available < 5*1024**3:
                raise RuntimeError('Low memory, retry independently')
            start = time.perf_counter()
            peak = resident = 0
            # Redirect stdout to avoid a pipe-full stall for small full event dumps.
            temp = work / ('wellen-' + str(os.getpid()) + '.tmp')
            with temp.open('xb') as stream:
                task = subprocess.Popen([exe, file, mode], stdout=stream, env=env, creationflags=subprocess.CREATE_NO_WINDOW)
                proc = psutil.Process(task.pid)
                while task.poll() is None:
                    try:
                        mem = proc.memory_info()
                        peak = max(peak, mem.private)
                        resident = max(resident, mem.rss)
                        if psutil.virtual_memory().available < 2304*1024**2 or time.perf_counter()-start > 300:
                            task.kill()
                            task.wait()
                            raise RuntimeError('Resource guard')
                    except psutil.NoSuchProcess:
                        break
                    time.sleep(0.012)
            task.wait()
            wall = round(1000*(time.perf_counter()-start), 2)
            try:
                if task.returncode:
                    raise RuntimeError('Wellen failed for ' + key)
                sample = json.loads(temp.read_bytes())
            finally:
                temp.unlink()
            values = sample.pop('probe')
            if key == 'edge':
                by_name = {v['name']: v['values'] for v in values}
                assert by_name['dut.clk'] == by_name['dut.other_clock']
                assert by_name['dut.clk'][1:3] == [['4', '1'], ['4', '0']]
                assert by_name['dut.flags'][-1] == ['9007199254740995', 'x0z1']
            if key not in ('edge', 'capture', 'fst'):
                cfg = json.loads((source / (key + '.json')).read_text())
                assert sample['timestamps'] == cfg['timestamps'] and sample['variables'] == 256
            sample.update(id=key, trial=n+1, processMs=wall, peakPrivateSample=peak or None, peakResidentSample=resident or None)
            samples.append(sample)
            print(key, mode, n+1, round(sample['first80Ms'], 2), 'ms', round(peak/2**20, 2), 'MiB', flush=True)
(work / 'wellen-results.json').write_text(json.dumps({'threads':2,'runs':samples}, indent=2)+'\n', encoding='utf-8')
