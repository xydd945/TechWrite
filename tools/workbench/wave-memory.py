"""Measure a private benchmark process group. Requires psutil, never attaches to a real app."""
import json
import sys
import time
from pathlib import Path
import psutil

base = Path(__file__).resolve().parents[2] / ".tmp-workbench"
target = Path(sys.argv[2]).resolve()
if target.parent.parent != (base / "results").resolve() or target.name != "memory.ndjson":
    raise SystemExit("Not a private results folder")
root = psutil.Process(int(sys.argv[1]))
if Path(root.exe()).resolve() != (base / "bin" / "dig-writer-bench.exe").resolve():
    raise SystemExit("Not a private benchmark process")
root_created = root.create_time()
group = []
refresh = 0
with target.open("x", encoding="utf-8", buffering=1) as fh:
    while root.is_running():
        current = time.perf_counter()
        if current >= refresh:
            try:
                group = [root, *root.children(recursive=True)]
            except psutil.Error:
                break
            refresh = current + 0.45
        counters = {}
        components = {}
        for proc in group:
            try:
                with proc.oneshot():
                    name = proc.name().lower()
                    if proc != root and name != "msedgewebview2.exe":
                        continue
                    role = "native" if proc == root else "webview"
                    mem = proc.memory_info()
                    if role == "webview":
                        kind = next((a[7:] for a in proc.cmdline() if a.startswith("--type=")), "browser")
                        if kind == "gpu-process":
                            role = "gpuProcess"
                        else:
                            if kind not in ("browser", "renderer", "utility"):
                                kind = "other"
                            private = components.setdefault(kind, [0, 0])
                            private[0] += 1
                            private[1] += mem.private
                    cpu = proc.cpu_times()
                    io = proc.io_counters()
                    row = counters.setdefault(role, [0, 0, 0, 0, 0, 0, 0])
                    row[0] += 1
                    row[1] += mem.private
                    row[2] += mem.rss
                    row[3] += round((cpu.user + cpu.system) * 1000)
                    row[4] += proc.num_handles()
                    row[5] += io.read_bytes
                    row[6] += io.write_bytes
            except psutil.Error:
                continue
        avail = psutil.virtual_memory().available
        stamp = int(time.time() * 1000)
        sample = {"parts": components, "unixMs": stamp, "freeRam": avail, **counters}
        if avail < 2304 * 1024**2 and root.is_running():
            sample["aborted"] = "available RAM fell below 2304 MiB"
            if root.create_time() == root_created:
                root.kill()
            fh.write(json.dumps(sample) + "\n")
            break
        fh.write(json.dumps(sample, separators=(",", ":")) + "\n")
        time.sleep(max(0.005, 0.075 - (time.perf_counter() - current)))
