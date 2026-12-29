"""Opt-in live check for a disposable desktop preview and a licensed Linux host."""
import argparse
import base64
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import paramiko

ROOT=Path(__file__).resolve().parents[2]
VCD=b"""$timescale 1ns $end
$scope module tb $end
$var wire 1 ! clk $end
$var wire 8 # data [7:0] $end
$upscope $end
$enddefinitions $end
#0
$dumpvars
0!
b00000000 #
$end
#5
1!
b00000101 #
#10
0!
b00000111 #
#20
1!
b10xz0101 #
#30
0!
"""

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('label')
    parser.add_argument('--host',required=True)
    parser.add_argument('--user',required=True)
    parser.add_argument('--port',type=int,default=22)
    parser.add_argument('--fsdb',action='store_true')
    parser.add_argument('--fsdb-check',action='store_true',help='Test a tiny FSDB through the file tree, without running a build')
    parser.add_argument('--tree',action='store_true')
    parser.add_argument('--overview',action='store_true',help='Only open a generated file over SFTP and verify line ranges')
    args=parser.parse_args()
    isolated=args.overview or args.fsdb_check
    profile=r'(?:avatarpack350|overview|fsdbpreview)[a-z0-9-]+' if isolated else r'reports[a-z0-9-]+'
    if not re.fullmatch(profile,args.label) or isolated and (args.tree or args.fsdb) or args.overview and args.fsdb_check:
        raise ValueError('Expected an isolated preview for this test')
    if shutil.disk_usage(ROOT).free<28*1024**3:
        raise RuntimeError('Insufficient disk reserve')
    password=getpass.getpass('Verified SSH: ')
    with paramiko.SSHClient() as client:
        client.load_host_keys(str(Path.home()/'.ssh/known_hosts'))
        client.set_missing_host_key_policy(paramiko.RejectPolicy())
        client.connect(args.host,port=args.port,username=args.user,password=password,look_for_keys=False,allow_agent=False,timeout=12)
        name=args.host if args.port==22 else f'[{args.host}]:{args.port}'
        keys=['SHA256:'+base64.b64encode(hashlib.sha256(k.asbytes()).digest()).decode().rstrip('=') for k in client.get_host_keys()[name].values()]
        def run(command):
            _,out,err=client.exec_command(command)
            body=out.read().decode()
            if out.channel.recv_exit_status()!=0:
                raise RuntimeError('Remote fixture setup or cleanup failed')
            return body.strip()
        run('test $(df -Pk /tmp | tail -1 | awk \'{print $4}\') -gt 2097152')
        folder=run('umask 077; mktemp -d /tmp/dw-verify-XXXXXXXXXX')
        if not re.fullmatch(r'/tmp/dw-verify-[a-zA-Z0-9]{10}',folder):
            raise RuntimeError('Invalid private directory')
        try:
            with client.open_sftp() as ftp:
                files=('capture.sv',) if args.overview else ('Makefile','rtl.f','capture_gate.sv','capture.sv','tb.sv','tiny.vcd')
                if args.fsdb_check: files=('tiny.vcd',)
                for filename in files:
                    contents=VCD if filename=='tiny.vcd' else (ROOT/'tools'/'workbench'/'vcs'/filename).read_bytes().replace(b'\r\n',b'\n')
                    if filename=='Makefile':
                        contents+=b'\nSEED ?= 1\ntrace:\n\tvcd2fsdb tiny.vcd -o tiny.fsdb\n\t@echo "DW_ARTIFACT tiny.fsdb"\n'
                        if args.tree:
                            contents+=b'\nattached:\n\t@echo DW_FOREGROUND\ndurable:\n\t@echo DW_START\n\t@sleep 12\n\t@echo DW_END\n'
                    with ftp.open(folder+'/'+filename,'wb') as target:
                        target.write(contents)
                if args.tree:
                    with ftp.open(folder+'/Board.pdf','wb') as target:
                        target.write((ROOT/'docs/example/Atlas/Board.pdf').read_bytes())
            if args.tree:
                run('cd '+shlex.quote(folder)+' && git -c init.templateDir= init --quiet')
            if args.overview:
                run('cd '+shlex.quote(folder)+' && export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null HOME="$PWD"'
                    ' && git -c init.templateDir= init --quiet && git add -- capture.sv'
                    ' && git -c user.name=Atlas -c user.email=atlas@example.invalid commit -qm fixture')
                with client.open_sftp() as ftp:
                    with ftp.open(folder+'/capture.sv','wb') as target:
                        target.write(contents.replace(b'WIDTH = 16',b'WIDTH = 24')+b'// local test marker\n')
            if args.fsdb_check:
                # A small, known four-state recording. Leave both the user's
                # workspace and login configuration untouched.
                convert=('set -e; umask 077; cd '+shlex.quote(folder)+
                         '; ulimit -f 65536; vcd2fsdb tiny.vcd -o tiny.fsdb >convert.log 2>&1; '
                         'test -s tiny.fsdb; mkdir private; : >private/fsdb2vcd; chmod 600 private/fsdb2vcd')
                run('exec bash -lc '+shlex.quote(convert))
            payload=json.dumps(dict(host=args.host,port=args.port,user=args.user,password=password,folder=folder,keys=keys))
            env=dict(os.environ,DW_DUAL_CHECK='verification-live',DW_VERIFY_FSDB_CHECK='1' if args.fsdb_check else '0',DW_VERIFY_MAP='1' if args.overview else '0',DW_VERIFY_TREE='1' if args.tree else '0',DW_VERIFY_FSDB='1' if args.fsdb else '0')
            subprocess.run([shutil.which('pwsh') or 'powershell','-NoProfile','-File','tools/workbench/dual-desktop.ps1',args.label],
                           cwd=ROOT,input=payload.encode(),env=env,check=True)
        finally:
            path=shlex.quote(folder)
            run(f'test -d {path} && test ! -L {path} && test -O {path} && test "$(stat -c %a {path})" = 700 && rm -rf -- {path} && test ! -e {path}')
            print('Temporary SSH fixture removed')
if __name__=='__main__':
    main()
