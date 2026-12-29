"""Ephemeral SSH/SFTP fixture for the desktop preset test. Requires Paramiko.

Only an in-memory tree, byte counter and optional TUI use a loopback port.
There is no command execution, local file access or forwarding.
"""
import json
import logging
import re
import secrets
import socket
import stat
import sys
from threading import Thread

import paramiko

logging.getLogger("paramiko").setLevel(logging.CRITICAL)
secret = secrets.token_urlsafe(20)
key = paramiko.ECDSAKey.generate()
roots = {"/lab": ["alpha", "beta"], "/lab/alpha": ["capture.sv"], "/lab/beta": ["csr.sv"]}
stats = {"sessions": 0, "shells": 0, "inputBytes": 0, "readRoots": []}
tui = "--tui" in sys.argv
if tui:
    stats["mouse"] = ""


class MousePanel:
    """A minimal interactive terminal app, not a command interpreter."""

    def __init__(self):
        self.pending = b""
        self.last = []

    def consume(self, data):
        self.pending += data
        used = 0
        for match in re.finditer(rb"\x1b\[<(\d+);(\d+);(\d+)([Mm])", self.pending):
            button, x, y = (int(n) for n in match.groups()[:3])
            kind = ("WHEEL" if button & 64 else "DRAG" if button & 32 else
                    "RELEASE" if match[4] == b"m" else "PRESS")
            self.last.append(f"{kind:<8} {x:>3}  {y:>3}")
            used = match.end()
        self.pending = self.pending[used:][-48:]
        if not used:
            return b""
        self.last = self.last[-4:]
        lines = ["\x1b[3;1H\x1b[36mEVENT    COL  ROW\x1b[0m"]
        for i, event in enumerate(self.last):
            ink = "92" if i == len(self.last) - 1 else "37"
            lines.append(f"\x1b[{i+4};1H\x1b[2K\x1b[{ink}m{event}\x1b[0m")
        return "".join(lines).encode("ascii")


class Files(paramiko.SFTPServerInterface):
    def canonicalize(self, path):
        return "/lab" if path in (".", "") else path

    def list_folder(self, path):
        path = self.canonicalize(path).rstrip("/")
        if path not in roots:
            return paramiko.SFTP_NO_SUCH_FILE
        stats["readRoots"].append(path)
        rows = []
        for name in roots[path]:
            entry = paramiko.SFTPAttributes()
            entry.filename = name
            entry.st_mode = stat.S_IFDIR | 0o500 if path == "/lab" else stat.S_IFREG | 0o400
            entry.st_size, entry.st_mtime, entry.st_atime = 0, 1, 1
            rows.append(entry)
        return rows


class Account(paramiko.ServerInterface):
    def check_auth_password(self, username, password):
        if username != "atlas" or not secrets.compare_digest(password, secret):
            return paramiko.AUTH_FAILED
        stats["sessions"] += 1
        return paramiko.AUTH_SUCCESSFUL

    def get_allowed_auths(self, username):
        return "password"

    def check_channel_request(self, kind, chanid):
        if kind == "session":
            return paramiko.OPEN_SUCCEEDED
        return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED

    def check_channel_pty_request(self, *args):
        return True

    def check_channel_window_change_request(self, *args):
        return True

    def check_channel_shell_request(self, channel):
        def count():
            try:
                if tui:
                    viewer = MousePanel()
                    channel.sendall(b"\x1b[?1049h\x1b[2J\x1b[?1002h\x1b[?1006h\x1b[H\x1b[?25l"
                                    b"\x1b[1;36mATLAS / TUI  \x1b[0m  Mouse events")
                else:
                    channel.sendall(b"Local SFTP test | no commands\r\natlas:/lab $ ")
                while data := channel.recv(4096):
                    stats["inputBytes"] += len(data)
                    if tui:
                        stats["mouse"] = (stats["mouse"] + data.hex())[-8192:]
                        if response := viewer.consume(data):
                            channel.sendall(response)
            except (EOFError, OSError):
                pass

        stats["shells"] += 1
        Thread(target=count, daemon=True).start()
        return True


def peer(sock):
    with paramiko.Transport(sock) as transport:
        transport.add_server_key(key)
        transport.set_subsystem_handler("sftp", paramiko.SFTPServer, Files)
        try:
            transport.start_server(server=Account())
            transport.join(100)
        except (EOFError, OSError, paramiko.SSHException):
            # The first connection can end after the host-key prompt.
            pass


def accept(listener):
    while True:
        try:
            sock, _ = listener.accept()
        except OSError:
            return
        Thread(target=peer, args=(sock,), daemon=True).start()


if __name__ == "__main__":
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(3)
        Thread(target=accept, args=(listener,), daemon=True).start()
        # The test harness reads the first private pipe message, never logs it.
        print(json.dumps(dict(port=listener.getsockname()[1], key=key.fingerprint, token=secret)), flush=True)
        for command in sys.stdin:
            if command.strip() == "stats":
                print(json.dumps(stats), flush=True)
            else:
                break
