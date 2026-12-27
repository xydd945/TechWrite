#!/usr/bin/env python3
"""Build a read-only preview from tracked web resources, without any project files."""
import io
import os
from pathlib import Path
import json
import subprocess
import sys
import tarfile

root = Path(__file__).resolve().parents[2]
version = json.loads((root / 'src-tauri/tauri.conf.json').read_text(encoding='utf8'))['version']
dest = root / 'dist' / ('DigWriter_' + version + '_linux-ui-preview.tar.gz')
folder = 'DigWriter-preview/'
paths = subprocess.check_output(['git','ls-files','-z','--','ui','licenses','LICENSE','THIRD_PARTY_NOTICES.md'], cwd=root).decode().split('\0')
with tarfile.open(dest, 'x:gz', compresslevel=3) as bundle:
    def put(name, data, executable=False):
        info = tarfile.TarInfo(folder + name)
        info.mode = 0o755 if executable else 0o644
        info.size = len(data)
        bundle.addfile(info, io.BytesIO(data))
    for name in filter(None, paths):
        f = root / name
        if not f.is_file() or f.is_symlink() or '.digwriter' in f.parts or f.suffix in ('.env','.log'):
            sys.exit('Unexpected preview input '+name)
        data = f.read_bytes()
        if name == 'ui/index.html':
            # The browser already has native window chrome. Use the normal
            # browser demo fallback; no desktop IPC is simulated here.
            data = data.replace(b'</head>', b'<style>#tb-winctl{display:none!important}</style></head>')
        put(name,data)
    put('preview.py',Path(__file__).with_name('preview.py').read_bytes().replace(b'\r\n',b'\n'),True)
    put('start.sh',b'#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nexec python3 -B ./preview.py "$@"\n',True)
    put('README.txt',('DigWriter '+version+' · Linux 界面预览\n完整解压后，在图形桌面的终端中运行 ./start.sh 或 python3 preview.py。需 Python 3.7+ 和浏览器。\n仅使用本机回环地址。按 Ctrl+C 停止。工程菜单内可查看波形、网络报文和虚拟 PCIe 等示例。\n此包使用浏览器演示模式。文件系统、编译、SSH、物理接口和窗口停靠等原生能力以桌面端为准。\n').encode())
print(dest.name,dest.stat().st_size)
