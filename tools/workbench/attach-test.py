"""Private loopback DAP target. Never attaches to an existing user process."""
import json
from pathlib import Path
import time
import debugpy

workspace = Path.cwd()
endpoint = debugpy.listen(("127.0.0.1", 0))
(workspace / "attach-target.json").write_text(json.dumps(endpoint), encoding="utf-8")
debugpy.wait_for_client()
sample = 21
result = sample * 2
# An explicit detach must leave this independently owned process alive.
for _ in range(300):
    if not debugpy.is_client_connected():
        break
    time.sleep(0.05)
(workspace / "attach-answer.txt").write_text(str(result), encoding="utf-8")
