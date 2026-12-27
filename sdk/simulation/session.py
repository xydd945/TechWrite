#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""DigWriter simulation adapter for a locally built Vdw model.

Use plain stdio for Launch. Explicit --listen binds loopback and prints a
one-session control key to the invoking terminal. No key or target is saved.
"""
from __future__ import annotations

import argparse
from collections import deque
import hmac
import json
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import threading
import uuid

MAX_TICK = (1 << 64) - 1
HIGH_WATER = 8 * 1024 * 1024


def packets(stream):
    while True:
        length = None
        used = 0
        while True:
            line = stream.readline(8193)
            if not line:
                return
            used += len(line)
            if used > 8192:
                raise ValueError("frame header too large")
            if line in (b"\r\n", b"\n"):
                break
            header, value = line.split(b":", 1)
            if header.strip().lower() == b"content-length":
                if length is not None:
                    raise ValueError("duplicate length")
                length = int(value.strip())
        if not length or not 0 < length <= 8 * 1024 * 1024:
            raise ValueError("invalid message length")
        buf = stream.read(length)
        if len(buf) != length:
            return
        yield json.loads(buf)


def send(stream, data):
    buf = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf8")
    stream.write(b"Content-Length: %d\r\n\r\n" % len(buf))
    stream.write(buf)
    stream.flush()


def bounded(n, low, high):
    if not isinstance(n, (int, str)) or isinstance(n, bool) or not str(n).isdigit():
        raise ValueError("expected unsigned integer")
    v = int(n)
    if not low <= v <= high:
        raise ValueError("value out of range")
    return v


class Target:
    def __init__(self, model, extra, listener):
        self.listener = listener
        self.proc = subprocess.Popen(
            [str(Path(model).resolve(strict=True)), *extra],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=sys.stderr,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        self.key = uuid.uuid4().hex
        self.condition = threading.Condition()
        self.running = self.closed = self.finished = False
        self.fault = None
        self.target = None
        self.clock = None
        self.half_period = 1
        self.time = self.sequence = self.acknowledged = self.weight = 0
        self.queue = deque()
        self.catalog = {}
        self.watched = []
        self.forced = set()
        self.breaks = []
        self.stop = None
        self.precision = None
        try:
            self.command("catalog")
            if self.precision is None:
                raise ValueError("not a DigWriter model")
        except BaseException:
            self.dispose()
            raise
        self.runner = threading.Thread(target=self.loop, name="verilator", daemon=True)
        self.runner.start()

    def pin(self, value, memory=False):
        key = bounded(value, 0, 0xffffffff)
        desc = self.catalog.get(key)
        if not desc or desc["array"] != memory:
            raise ValueError("unknown signal or array")
        return desc

    def literal(self, desc, value):
        if not isinstance(value, str) or not value or len(value) > desc["bits"] or set(value) - set("01"):
            raise ValueError("expected a two-state binary string of the selected width")
        return value.zfill(desc["bits"])

    def record(self, t, changes):
        # Account for Python containers, not just the pin text. At the high
        # water mark pause the producer, never discard unacknowledged frames.
        size = 192 + sum(96 + len(v) for _, v in changes)
        self.sequence += 1
        self.weight += size
        self.queue.append((self.sequence, str(t), changes, size))

    def command(self, line):
        pipe = self.proc
        pipe.stdin.write((line + "\n").encode("ascii"))
        pipe.stdin.flush()
        answer = None
        while True:
            result = pipe.stdout.readline()
            if not result:
                raise RuntimeError("compiled simulator closed its control stream")
            row = result.decode("ascii").strip().split()
            if not row:
                continue
            op = row[0]
            if op == "OK":
                self.time = int(row[1])
                self.finished = row[2] == "1"
                if self.finished:
                    self.running = False
                    self.stop = {"kind": "finished"}
                return answer
            if op == "ERR":
                raise ValueError(" ".join(row[1:]))
            if op == "V":
                if row[1] != "1":
                    raise ValueError("incompatible model version")
                self.precision = int(row[2])
            elif op == "P":
                key = int(row[1])
                name = bytes.fromhex(row[9]).decode("utf8", errors="replace")
                name = name[4:] if name.startswith("TOP.") else name
                answer = self.catalog[key] = {
                    "id": key, "name": name, "bits": int(row[2]),
                    "write": row[3] == "1", "force": row[4] == "1",
                    "signed": row[5] == "1", "array": row[6] == "1",
                    "low": int(row[7]), "high": int(row[8]),
                }
            elif op == "T":
                if len(row) != 3 + int(row[2]) * 2:
                    raise RuntimeError("truncated sample")
                self.record(row[1], [[int(row[j]), row[j+1]] for j in range(3, len(row), 2)])
            elif op == "B":
                self.running = False
                self.stop = {"kind": "condition", "signal": int(row[1])}
            elif op == "D":
                answer = row[2]
            else:
                raise RuntimeError("invalid simulator reply")

    def poll(self, after):
        after = bounded(after, 0, self.sequence)
        if after < self.acknowledged:
            raise ValueError("samples already acknowledged, request a fresh snapshot")
        self.acknowledged = after
        while self.queue and self.queue[0][0] <= after:
            self.weight -= self.queue.popleft()[3]
        result, size = [], 0
        for seq, tick, changes, weight in self.queue:
            result.append([seq, tick, changes])
            size += weight
            if size >= 512 * 1024:
                break
        self.condition.notify_all()
        return dict(self.status(), frames=result, more=len(result) < len(self.queue))

    def status(self):
        return {
            "running": self.running, "time": str(self.time), "finished": self.finished,
            "queued": self.weight, "blocked": self.weight >= HIGH_WATER,
            "reason": self.stop, "error": self.fault, "serial": self.sequence,
            "forced": sorted(self.forced), "watched": self.watched,
        }

    def describe(self):
        return dict(self.status(), protocol="digwriter.sim/1", session=self.key,
                    precision=self.precision, acknowledged=self.acknowledged,
                    capabilities={"pause": True, "resume": True, "step": True, "until": True,
                                  "watch": True, "breakpoint": True, "write": True,
                                  "memoryWrite": any(p["array"] and p["write"] for p in self.catalog.values()),
                                  "force": any(p["force"] for p in self.catalog.values()),
                                  "attach": self.listener},
                    signals=list(self.catalog.values()), clock=self.clock, halfPeriod=self.half_period,
                    breakpoints=self.breaks)

    def loop(self):
        while True:
            with self.condition:
                self.condition.wait_for(lambda: self.closed or
                                        (self.running and not self.finished and self.weight < HIGH_WATER))
                if self.closed:
                    return
                end = min(self.target if self.target is not None else MAX_TICK,
                          self.time + max(1, self.half_period) * 128, MAX_TICK)
                try:
                    self.command("run %d" % end)
                    if self.running and (self.time == self.target or self.time == MAX_TICK):
                        self.running = False
                        self.stop = {"kind": "time"}
                except (RuntimeError, OSError, ValueError) as error:
                    self.running = False
                    self.fault = str(error)
                # Yield the control lock even on a zero-delay design.
                self.condition.wait(timeout=0.002)

    def handle(self, method, args):
        with self.condition:
            if method == "session.hello":
                return self.describe()
            if method == "session.poll":
                return self.poll(args.get("after", self.acknowledged))
            if method == "session.pause":
                self.running = False
                self.stop = {"kind": "user"}
                return self.status()
            if method in ("session.detach", "session.close"):
                self.running = False
                if method == "session.close":
                    self.closed = True
                self.condition.notify_all()
                return self.status()
            if self.fault:
                raise ValueError(self.fault)
            if method == "session.watch":
                ids = list(dict.fromkeys(self.pin(k)["id"] for k in args["ids"]))
                if self.weight >= HIGH_WATER:
                    raise ValueError("drain queued samples before adding signals")
                self.watched = ids
                self.command("watch %d %s" % (len(ids), " ".join(map(str, ids))))
            elif method == "session.clock":
                if self.running:
                    raise ValueError("pause before changing the clock")
                key = None if args.get("pin") is None else self.pin(args["pin"])["id"]
                half = bounded(args["halfPeriod"], 1, 10**12)
                self.command("clock %d %d" % (-1 if key is None else key, half))
                self.clock, self.half_period = key, half
            elif method == "session.breakpoints":
                entries, unique = [], set()
                for entry in args["items"]:
                    pin = self.pin(entry["pin"])
                    if pin["id"] in unique:
                        raise ValueError("one condition at a time per signal")
                    unique.add(pin["id"])
                    entries.append({"pin": pin["id"], "bits": self.literal(pin, entry["bits"])})
                self.command("breaks %d %s" % (
                    len(entries), " ".join("%d %s" % (i["pin"], i["bits"]) for i in entries)))
                self.breaks = entries
            elif method == "session.resume":
                if self.finished:
                    raise ValueError("simulation has finished")
                until = args.get("until")
                self.target = None if until is None else bounded(until, self.time + 1, MAX_TICK)
                self.stop = None
                self.running = True
                self.condition.notify_all()
            elif method == "session.step":
                if self.finished or self.running or self.weight >= HIGH_WATER:
                    raise ValueError("step requires a paused, drained model")
                ticks = bounded(args.get("ticks", self.half_period), 1, MAX_TICK - self.time)
                self.stop = None
                self.command("run %d" % (self.time + ticks))
                if not self.stop:
                    self.stop = {"kind": "step"}
            elif method == "session.memory":
                mem = self.pin(args["pin"], True)
                at = args["index"]
                if not isinstance(at, int) or not mem["low"] <= at <= mem["high"]:
                    raise ValueError("memory index out of range")
                return self.command("memory %d %d" % (mem["id"], at))
            elif method == "session.read":
                key = self.pin(args["pin"])["id"]
                return {"bits": self.command("read %d" % key), "time": str(self.time)}
            elif method in ("session.write", "session.force", "session.release"):
                if self.running or self.weight >= HIGH_WATER:
                    raise ValueError("pause and drain the simulation before writes")
                pin = self.pin(args["pin"])
                key = pin["id"]
                op = method.split(".")[1]
                bits = "" if op == "release" else self.literal(pin, args["bits"])
                if op == "write" and key in self.forced:
                    raise ValueError("release the force before driving")
                if op == "release" and key not in self.forced:
                    raise ValueError("signal is not forced")
                self.command("%s %d %s" % (op, key, bits))
                if op == "force":
                    self.forced.add(key)
                elif op == "release":
                    self.forced.discard(key)
            else:
                raise ValueError("unsupported simulation operation")
            return self.status()

    def dispose(self):
        with self.condition:
            self.closed = True
            self.running = False
            self.condition.notify_all()
        try:
            self.proc.stdin.write(b"close\n")
            self.proc.stdin.close()
            self.proc.wait(timeout=2)
        except (subprocess.TimeoutExpired, OSError):
            self.proc.kill()
            self.proc.wait()
        self.proc.stdout.close()


def serve(target, reader, writer, token=None):
    ready = False
    try:
        for msg in packets(reader):
            if not isinstance(msg, dict) or "id" not in msg:
                continue
            method, params, uid = msg.get("method"), msg.get("params", {}), msg["id"]
            if not isinstance(method, str) or not isinstance(params, dict):
                return
            if not ready:
                if method != "session.hello" or params.get("protocol") != "digwriter.sim/1" or (
                    token is not None and not hmac.compare_digest(
                        str(params.get("key", "")).encode("utf8"), token.encode("utf8")
                    )
                ):
                    send(writer, {"jsonrpc": "2.0", "id": uid, "error": {
                        "code": -32001, "message": "select the right session and control key"}})
                    return
                ready = True
            reply = {"jsonrpc": "2.0", "id": uid}
            try:
                reply["result"] = target.handle(method, params)
            except (KeyError, ValueError, TypeError, RuntimeError, OSError) as error:
                reply["error"] = {"code": -32002, "message": str(error)}
            send(writer, reply)
            if method in ("session.close", "session.detach"):
                return
    finally:
        if ready and not target.closed:
            with target.condition:
                target.running = False
                if target.stop is None:
                    target.stop = {"kind": "detached"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--listen", action="store_true", help="offer explicit loopback attachment")
    parser.add_argument("model", help="path to built model executable")
    parser.add_argument("arguments", nargs=argparse.REMAINDER)
    opts = parser.parse_args()
    target = Target(opts.model, opts.arguments, opts.listen)
    try:
        if not opts.listen:
            serve(target, sys.stdin.buffer, sys.stdout.buffer)
            return
        with socket.socket() as server:
            server.bind(("127.0.0.1", 0))
            server.listen(1)
            token = secrets.token_urlsafe(24)
            print(json.dumps({"port": server.getsockname()[1], "key": token}), flush=True)
            while not target.closed:
                conn, _ = server.accept()
                try:
                    with conn, conn.makefile("rb") as reader, conn.makefile("wb") as writer:
                        conn.settimeout(60)
                        serve(target, reader, writer, token)
                except (OSError, ValueError):
                    continue
    finally:
        target.dispose()


if __name__ == "__main__":
    main()
