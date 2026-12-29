"""Ephemeral SSH/SFTP fixture for the desktop preset test. Requires Paramiko.

Only an in-memory tree and a byte counter are exposed on a loopback port.
There is no command execution, local file access or forwarding.
"""
import json
import logging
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
                    channel.sendall(b"\x1b[?1049h\x1b[2J\x1b[?1002h\x1b[?1006h\x1b[H TUI | button-motion + SGR reporting\r\n Click anywhere on the grid")
                else:
                    channel.sendall(b"Local SFTP test | no commands\r\natlas:/lab $ ")
                while data := channel.recv(4096):
                    stats["inputBytes"] += len(data)
                    if tui:
                        stats["mouse"] = (stats["mouse"] + data.hex())[-8192:]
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
