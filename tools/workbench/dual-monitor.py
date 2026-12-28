"""Sample only the isolated process and its own WebViews. Requires psutil."""
import json
import re
import sys
import time
from pathlib import Path
import psutil

repo = Path(__file__).resolve().parents[2]
label = sys.argv[2]
assert re.fullmatch("[a-z][a-z0-9-]{0,35}", label)
root = psutil.Process(int(sys.argv[1]))
assert Path(root.exe()).resolve() == (repo / ".tmp-build" / ("dual-" + label) / "bin/dig-writer.exe").resolve()
output = repo / ".tmp-workbench/results" / ("dual-" + label) / ("samples-" + str(root.pid) + "-" + str(time.time_ns()) + ".jsonl")
start = time.monotonic()
with output.open("x", encoding="utf-8", buffering=1) as fh:
    while root.is_running():
        values = dict(private=0, rss=0, cpu=0, handles=0, gpuProcessPrivate=0)
        try:
            group = [root, *root.children(recursive=True)]
        except psutil.Error:
            break
        for p in group:
            try:
                with p.oneshot():
                    if p != root and p.name().lower() != "msedgewebview2.exe":
                        continue
                    mem = p.memory_info()
                    values["private"] += mem.private
                    values["rss"] += mem.rss
                    cpu = p.cpu_times()
                    values["cpu"] += cpu.user + cpu.system
                    values["handles"] += p.num_handles()
                    if "--type=gpu-process" in p.cmdline():
                        values["gpuProcessPrivate"] += mem.private
            except psutil.Error:
                continue
        values["seconds"] = round(time.monotonic() - start, 2)
        values["free"] = psutil.disk_usage(str(repo)).free
        print(json.dumps(values), file=fh)
        time.sleep(0.5)
