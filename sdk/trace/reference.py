"""DigWriter trace/1 reference reader. Python 3.9+, standard library only.

This is a real reader for the included digital JSON fixture format.
It never attempts to parse Synopsys FSDB. Adapt Reader to a licensed SDK.
"""
import bisect
import hashlib
import json
from pathlib import Path
import sys

PROTOCOL = 'digwriter.trace/1'


class Reader:
    def __init__(self, path):
        self.path = Path(path)
        if self.path.suffix.lower() != '.json':
            raise ValueError('Reference reader handles only the public JSON example')
        data = self.path.read_bytes()
        self.version = hashlib.sha256(data).hexdigest()
        self.stamp = self.signature()
        spec = json.loads(data)
        if spec.get('format') != 'atlas-digital/1':
            raise ValueError('Not an Atlas digital trace')
        self.signals = []
        self.columns = []
        stamps = set()
        for i, item in enumerate(spec['signals']):
            self.signals.append(dict(id=i, name=item['name'], bits=item['bits']))
            times, values = zip(*item['changes'])
            if list(times) != sorted(set(times)):
                raise ValueError('Changes must be sorted, unique integer ticks')
            self.columns.append((times, values))
            stamps.update(times)
        self.axis = sorted(stamps)
        self.header = dict(protocol=PROTOCOL, version=self.version, format='atlas-json',
                           count=len(self.signals), unit=spec['unit'], seconds=spec['seconds'],
                           first=str(self.axis[0]), last=str(self.axis[-1]), ticks=len(self.axis))

    def signature(self):
        stat = self.path.stat()
        return stat.st_size, stat.st_mtime_ns, stat.st_ino

    def invoke(self, operation, fields):
        if fields.get('version') != self.version or self.signature() != self.stamp:
            raise ValueError('The trace changed. Open it again.')
        if operation == 'catalog':
            start = int(fields['start'])
            return dict(version=self.version, signals=self.signals[start:start+2048])
        if operation == 'timeline':
            at = int(fields['at'])
            if fields['operation'] == 'index':
                value = max(0, bisect.bisect_right(self.axis, at)-1)
            elif fields['operation'] == 'time' and 0 <= at < len(self.axis):
                value = self.axis[at]
            else:
                raise ValueError('Read-only timeline')
            return dict(version=self.version, value=str(value))
        if operation != 'query':
            raise ValueError('Unknown method')
        a, end = int(fields['from']), int(fields['to'])
        b = end
        # Small pages deliberately exercise carry-in and continuation.
        if fields['mode'] == 'raw':
            cut = bisect.bisect_left(self.axis, a) + 16
            if cut < len(self.axis):
                b = min(b, self.axis[cut]-1)
        columns = []
        for key in fields['signals']:
            times, values = self.columns[key]
            lo = bisect.bisect_left(times, a)
            hi = bisect.bisect_right(times, b)
            events = [[str(times[i]), values[i]] for i in range(max(0, lo-1), hi)]
            columns.append(dict(id=key, events=events))
        response = {'from': str(a), 'to': str(b), 'columns': columns, 'version': self.version}
        if b < end:
            response['next'] = str(b+1)
        return response


def packets():
    stdin = sys.stdin.buffer
    while True:
        length = 0
        while True:
            line = stdin.readline(4096)
            if not line:
                return
            if not line.strip():
                break
            name, _, raw = line.partition(b':')
            if name.lower() == b'content-length':
                length = int(raw)
        if not 0 < length <= 134217728:
            raise ValueError('Invalid length')
        yield json.loads(stdin.read(length))


def main():
    reader = None
    for message in packets():
        if 'id' not in message:
            continue
        method = message['method']
        params = message.get('params', {})
        reply = {'id': message['id'], 'jsonrpc': '2.0'}
        try:
            if method == 'trace.hello' and params.get('protocol') == PROTOCOL:
                result = dict(protocol=PROTOCOL)
            elif method == 'trace.open' and params.get('readonly') is True:
                reader = Reader(params['path'])
                result = reader.header
            elif method == 'trace.close':
                result = True
            elif reader and method.startswith('trace.'):
                result = reader.invoke(method[6:], params)
            else:
                raise ValueError('Expected handshake and read-only open')
            reply['result'] = result
        except Exception as exc:
            reply['error'] = {'code': -32000, 'message': str(exc)}
        payload = json.dumps(reply, ensure_ascii=False).encode('utf-8')
        sys.stdout.buffer.write(b'Content-Length: %d\r\n\r\n' % len(payload) + payload)
        sys.stdout.buffer.flush()
        if method == 'trace.close':
            return


if __name__ == '__main__':
    main()
