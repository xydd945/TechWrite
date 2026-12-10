#!/usr/bin/env python3
"""X11 ListFonts 探针：验证 X Server 到底能不能给出核心字体（xterm 的 fixed/6x13）。

xterm 报 `cannot load font "-Misc-Fixed-medium-R-*-*-13-120-75-75-C-120-ISO10646-1"`
的根因就是 X Server 的 font path 里没有 misc 位图字体。启动参数对不对，用这个探针一测就知道：
不给 `-fp` 时 ListFonts("fixed") 返回 0 条，给对了返回 1 条以上。

用法：
  python tools/x11-font-probe.py                 # 127.0.0.1:6000，查 fixed / 6x13 / 全 XLFD
  python tools/x11-font-probe.py 6005            # 指定端口（DISPLAY=:5）
  python tools/x11-font-probe.py 6005 6x13       # 只查一个模式
退出码：0 = 全部模式命中，1 = 有空命中，2 = 连接/协议失败。
"""
import socket
import struct
import sys

FIXED = "-Misc-Fixed-medium-R-*-*-13-120-75-75-C-120-ISO10646-1"


def pad4(n):
    return (4 - n % 4) % 4


class X11:
    def __init__(self, host, port, timeout=3.0):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.seq = 0
        self._setup()

    def _recv(self, n):
        buf = b""
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                raise EOFError("X Server 提前关闭连接")
            buf += chunk
        return buf

    def _setup(self):
        # 小端序 'l' + 协议 11.0 + 无认证
        req = b"l" + b"\x00" + struct.pack("<HHHH", 11, 0, 0, 0) + b"\x00\x00"
        self.sock.sendall(req)
        status = self._recv(1)[0]
        if status != 1:
            reason_len = self._recv(1)[0]
            self._recv(2)
            self._recv(2)  # protocol major/minor
            extra = self._recv(2)[0] * 4
            reason = self._recv(reason_len).decode("latin-1", "replace")
            self._recv(extra)
            raise RuntimeError("X11 setup 失败（status=%d）：%s" % (status, reason))
        self._recv(1)  # unused
        major, minor, extra_len = struct.unpack("<HHH", self._recv(6))
        if major != 11:
            raise RuntimeError("X11 协议版本异常：%d.%d" % (major, minor))
        self._recv(extra_len * 4)

    def list_fonts(self, pattern, max_names=64):
        name = pattern.encode("latin-1")
        length = 2 + (len(name) + pad4(len(name))) // 4
        req = struct.pack("<BBHHH", 49, 0, length, max_names, len(name))
        req += name + b"\x00" * pad4(len(name))
        self.seq += 1
        self.sock.sendall(req)
        while True:
            head = self._recv(32)
            if head[0] == 1:  # reply
                reply_len = struct.unpack("<I", head[4:8])[0]
                payload = self._recv(reply_len * 4) if reply_len else b""
                # 只按 STRING8 列表自身走：Xming 回复里 count/names_len 头部字段并不可靠
                # （实测是未初始化内存），但 payload 的 `len + 字符 + pad` 序列是准的。
                names = []
                off = 0
                while off < len(payload):
                    ln = payload[off]
                    if ln == 0 or off + 1 + ln > len(payload):
                        break
                    names.append(payload[off + 1: off + 1 + ln].decode("latin-1", "replace"))
                    off += 1 + ln + pad4(1 + ln)
                return names
            # 其它事件（例如 :0 上已有客户端的 MappingNotify）：吃掉继续等 reply。
            # 普通事件没有长度字段，只有 GenericEvent(35) 的 [4:8] 才是 4 字节单位的长度。
            if head[0] == 35:
                extra = struct.unpack("<I", head[4:8])[0] * 4
                if extra:
                    self._recv(extra)

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def main(argv):
    port = int(argv[1]) if len(argv) > 1 else 6000
    patterns = argv[2:] or ["fixed", "6x13", FIXED]
    try:
        x = X11("127.0.0.1", port)
    except Exception as exc:  # noqa: BLE001 - 探针只报事实
        print("连接 127.0.0.1:%d 失败：%s" % (port, exc))
        return 2
    try:
        miss = 0
        for pat in patterns:
            names = x.list_fonts(pat)
            print("ListFonts(%-62s) -> %d 条%s" % (
                pat[:62], len(names), "" if names else "  <-- 缺字体"))
            if names:
                print("    " + names[0])
            else:
                miss += 1
        return 0 if miss == 0 else 1
    finally:
        x.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
