"""Check the native Linux capture engine without a physical or virtual NIC.

Pass a trusted QEMU binary, Linux kernel and the statically linked
capture_loopback example as --init. No drive, network or host share is
attached. The archived packets contain only the in-guest fixture.
"""
import argparse
import base64
from pathlib import Path
import re
import stat
import subprocess
import tempfile


def newc(entries):
    out = bytearray()
    for index, (name, mode, data, dev) in enumerate(entries, 1):
        path = name.encode("ascii") + b"\0"
        fields = (index, mode, 0, 0, 1, 0, len(data), 0, 0, *dev, len(path), 0)
        out.extend(("070701" + "".join(f"{n:08x}" for n in fields)).encode())
        out.extend(path)
        out.extend(bytes(-len(out) % 4))
        out.extend(data)
        out.extend(bytes(-len(out) % 4))
    return out + bytes(-len(out) % 512)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    for key in ("qemu", "kernel", "init", "out"):
        args.add_argument("--" + key, type=Path, required=True)
    args.add_argument("--firmware", type=Path)
    opt = args.parse_args()
    if opt.out.exists():
        raise SystemExit("Choose a fresh PCAPNG output")
    image = newc([
        ("dev", stat.S_IFDIR | 0o755, b"", (0, 0)),
        ("dev/console", stat.S_IFCHR | 0o600, b"", (5, 1)),
        ("dev/null", stat.S_IFCHR | 0o666, b"", (1, 3)),
        ("dev/urandom", stat.S_IFCHR | 0o444, b"", (1, 9)),
        ("init", stat.S_IFREG | 0o755, opt.init.read_bytes(), (0, 0)),
        ("TRAILER!!!", 0, b"", (0, 0)),
    ])
    with tempfile.TemporaryDirectory(prefix="digwriter-offline-lab-") as work:
        init = Path(work) / "packets.cpio"
        init.write_bytes(image)
        command = [str(opt.qemu.resolve()), "-no-user-config", "-nodefaults",
                   "-machine", "pc,accel=tcg", "-cpu", "max", "-m", "320M",
                   "-nic", "none", "-display", "none", "-serial", "stdio",
                   "-monitor", "none", "-no-reboot",
                   "-kernel", str(opt.kernel.resolve()), "-initrd", str(init),
                   "-append", "console=ttyS0 loglevel=3 panic=1 rdinit=/init DW_PACKET_LAB=isolated"]
        if opt.firmware:
            command += ["-L", str(opt.firmware.resolve())]
        guest = subprocess.run(command, cwd=work, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, timeout=110,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    output = guest.stdout.decode(errors="replace")
    packets = re.search(r"(?m)^DW_PACKETS ([A-Za-z0-9+/=]+)\s*$", output)
    if not packets or "DW_CAPTURE_PASS" not in output or output.count("DW_RESULT ") != 4:
        raise SystemExit("Incomplete guest check\n" + output[-2400:])
    raw = base64.b64decode(packets[1], validate=True)
    if not raw.startswith(b"\x0a\x0d\x0d\x0a") or not all(
        item in raw for item in [b"DW-TEST-PACKET", b"DW-TCP-PAYLOAD"]
    ):
        raise SystemExit("PCAPNG fixture did not contain both payloads")
    with opt.out.open("xb") as dest:
        dest.write(raw)
    for line in output.splitlines():
        if line.startswith(("DW_RESULT", "DW_CAPTURE_PASS")):
            print(line)


if __name__ == "__main__":
    main()
