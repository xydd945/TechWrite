"""Opt-in, isolated Windows HDL IDE -> GNU Make -> Linux VCS integration test.

Only the five fixed example files go to the verified host. The parent owns
SSH; neither the WebView nor Make receives a password or a private key.
"""
import argparse
from contextlib import contextmanager
import getpass
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import uuid

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
WORK = ROOT / ".tmp-workbench"
FILES = ("Makefile", "rtl.f", "capture_gate.sv", "capture.sv", "tb.sv")
BUILD = ("vcs", "-full64", "-sverilog", "-timescale=1ns/1ps", "-f", "rtl.f", "-top", "tb")
RUN = ("./simv", "-no_save", "-exitstatus")
COMMANDS = {
    BUILD + ("-o", "simv"): "vcs-build",
    BUILD + ("+define+DW_SYNTAX_TEST", "-o", "bad_simv"): "vcs-compile-fail",
    RUN: "vcs-sim",
    ("./simv", "-no_save", "+NEGATIVE_TEST"): "vcs-status-probe",
    RUN + ("+NEGATIVE_TEST",): "vcs-runtime-fail",
}


def send_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), encoding="utf8")
    tmp.replace(path)


def relay(args):
    """One short-lived compiler shim per invocation from the test Makefile."""
    if tuple(args) not in COMMANDS:
        raise RuntimeError("Unexpected command from test Makefile")
    folder = Path(os.environ["DW_VCS_LAB"])
    token = uuid.uuid4().hex
    reply = folder / (token + ".json")
    send_json(folder / "request.json", [token, args])
    end = time.monotonic() + 190
    while not reply.exists():
        if time.monotonic() > end:
            raise TimeoutError("VCS relay did not answer")
        time.sleep(.05)
    code, output = json.loads(reply.read_text(encoding="utf8"))
    if tuple(args) == RUN and code == 0:
        shutil.copyfile(folder / "capture.vcd", "capture.vcd")
    sys.stdout.buffer.write(output.encode("utf8"))
    return code


def execute(client, command, timeout=30):
    stdin, stdout, _ = client.exec_command(command + " 2>&1", timeout=timeout)
    stdin.close()
    text = stdout.read().decode("utf8", "replace")
    return stdout.channel.recv_exit_status(), text


@contextmanager
def snapshot(client, label):
    status, output = execute(client, "umask 077; mktemp -d /tmp/dw-vcs-XXXXXXXXXX")
    folder = output.strip().splitlines()[-1] if output.strip() else ""
    if status or not re.fullmatch(r"/tmp/dw-vcs-[A-Za-z0-9]{10}", folder):
        raise RuntimeError("Unable to establish a private test folder")
    marker = WORK / (label + "-pending.txt")
    try:
        marker.write_text(folder, encoding="ascii")
        with client.open_sftp() as sftp:
            attrs = sftp.lstat(folder)
            if not stat.S_ISDIR(attrs.st_mode) or stat.S_IMODE(attrs.st_mode) != 0o700:
                raise RuntimeError("Expected a private directory")
            if execute(client, "test $(df -Pk /tmp | tail -1 | awk '{print $4}') -gt 2097152")[0]:
                raise RuntimeError("Insufficient space for VCS on the test host")
            for name in FILES:
                source = HERE / "vcs" / name
                if source.resolve() != source or not source.is_file():
                    raise RuntimeError("Invalid fixture")
                data = source.read_bytes().replace(b"\r\n", b"\n")
                with sftp.open(folder + "/" + name, "wb") as target:
                    target.write(data)
                with sftp.open(folder + "/" + name, "rb") as target:
                    if target.read() != data:
                        raise RuntimeError("Fixture transfer failed")
        yield folder
    finally:
        # Never recurse through a symlink or remove a path supplied by the caller.
        p = shlex.quote(folder)
        code, _ = execute(client, f'test -d {p} && test ! -L {p} && test -O {p} && '
                          f'test "$(stat -c %a {p})" = 700 && rm -rf -- {p} && '
                          f'test ! -e {p} && test ! -L {p}')
        if code:
            raise RuntimeError("Cannot verify cleanup. Keep " + str(marker))
        marker.unlink(missing_ok=True)
        print("Remote cleanup verified", flush=True)


def invoke(client, remote, folder, args):
    start = time.monotonic()
    # These are the compiler arguments from the real Make invocation, not
    # arbitrary shell text. Only accept the exact synthetic project commands.
    name = COMMANDS[args]
    command = shlex.join(args)
    inner = f'cd {shlex.quote(remote)} && umask 077 && export TMPDIR="$PWD" TMP="$PWD" TEMP="$PWD" && exec {command}'
    code, text = execute(client, "timeout -k 5s 150s bash -lc " + shlex.quote(inner), 170)
    if args == RUN and code == 0:
        with client.open_sftp() as sftp:
            file = remote + "/capture.vcd"
            attrs = sftp.lstat(file)
            if not stat.S_ISREG(attrs.st_mode) or not 0 < attrs.st_size < 1024*1024:
                raise RuntimeError("Unexpected size or type of smoke-test trace")
            with sftp.open(file, "rb") as f:
                data = f.read()
            if len(data) != attrs.st_size:
                raise RuntimeError("Truncated VCD")
            (folder / "capture.vcd").write_bytes(data)
    elapsed = round(time.monotonic()-start, 3)
    print(name, "remote exit", code, "elapsed", elapsed, "s", flush=True)
    # Keep only the lines needed to exercise the UI. No host, paths, licence
    # settings, compiler arguments or third-party banners in the evidence.
    keep = re.compile(r'^(?:DW_\w+|Fatal: "tb\.sv"|Error-\[|Warning-\[| *"tb\.sv",| *Following verilog|CPU [Tt]ime:|\$finish at)')
    output = "\n".join(s for s in text.splitlines() if keep.match(s)) + "\n"
    return code, output, elapsed, re.search(r'\b[A-Z]-20\d\d\.\d\d\S*Full64\b', text)


def run(client, label, remote, folder):
    env = os.environ.copy()
    helper = f'"{Path(sys.executable).as_posix()}" "{Path(__file__).resolve().as_posix()}" --relay'
    env.update(DW_VCS_LAB=str(folder), VCS=helper+" vcs", SIMV=helper+" ./simv")
    calls = []
    version = ""
    argv = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
            str(HERE/"run.ps1"), "-Case", "vcsflow", "-Label", label,
            "-Profile", label, "-TimeoutSec", "600", "-LiveUi"]
    proc = subprocess.Popen(argv, cwd=ROOT, env=env, stdin=subprocess.DEVNULL)
    request = folder / "request.json"
    while proc.poll() is None:
        if not request.exists():
            time.sleep(.05)
            continue
        token, args = json.loads(request.read_text(encoding="utf8"))
        request.unlink()
        if not re.fullmatch("[a-f0-9]{32}", token) or tuple(args) not in COMMANDS:
            raise RuntimeError("Unknown VCS request")
        code, output, elapsed, match = invoke(client, remote, folder, tuple(args))
        if match:
            version = match[0]
        calls.append(dict(target=COMMANDS[tuple(args)], exit=code, seconds=elapsed))
        send_json(folder / (token + ".json"), [code, output])
    if proc.returncode:
        raise RuntimeError(f"Desktop test failed. See .tmp-workbench/results/{label}/report.json")
    return dict(version=version, calls=calls)


def main():
    import paramiko
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", required=True)
    parser.add_argument("--user", required=True)
    parser.add_argument("--port", type=int, default=22)
    args = parser.parse_args()
    label = "vcs-" + uuid.uuid4().hex[:10]
    print("Run", label, flush=True)
    if not (WORK / "bin/dig-writer-bench.exe").is_file() or not (WORK / "fixtures/Atlas.md").is_file():
        raise RuntimeError("Prepare the desktop workbench and fixtures first")
    if shutil.disk_usage(WORK).free < 28*1024**3:
        raise RuntimeError("Keep 28 GiB free on the workbench drive")
    with paramiko.SSHClient() as client:
        client.load_host_keys(str(Path.home()/".ssh/known_hosts"))
        client.set_missing_host_key_policy(paramiko.RejectPolicy())
        client.connect(args.host, port=args.port, username=args.user, password=getpass.getpass("SSH password: "),
                       allow_agent=False, look_for_keys=False, timeout=12, auth_timeout=15)
        with tempfile.TemporaryDirectory(prefix="vcs-link-", dir=WORK) as tmp:
            with snapshot(client, label) as remote:
                result = run(client, label, remote, Path(tmp))
    result["cleanup"] = True
    send_json(WORK / "results" / label / "vcs.json", result)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--relay"]:
        sys.exit(relay(sys.argv[2:]))
    main()
