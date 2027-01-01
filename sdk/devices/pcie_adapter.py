"""Standalone virtual PCIe adapter, for testing without a driver.

Implements digwriter.pcie/1 over JSON-RPC Content-Length frames. Never opens
a real device. Production integrations should replace Backend and negotiate
only the operations supported by the specific driver, device and license.
"""
import base64
import json
import sys
import time

API = 'digwriter.pcie/1'
FAMILIES = ('xdma', 'qdma', 'intel', 'endpoint', 'analyzer')


class Backend:
    def __init__(self):
        self.pending = []
        self.opened = False
        self.family = None

    def emit(self, channel, protocol, raw, direction='rx', timestamp=None):
        value = timestamp if timestamp is not None else time.time_ns()
        self.pending.append(dict(channel=channel, protocol=protocol,
                                 direction=direction, time=str(value),
                                 data=base64.b64encode(raw).decode()))

    def request(self, method, params):
        if method == 'pcie.list':
            family = params['family']
            if self.opened or params['protocol'] != API or family not in FAMILIES:
                raise ValueError('Unsupported discovery request')
            features = (['transactions', 'tlp', 'dllp', 'generate']
                        if family == 'analyzer' else ['dmaRead', 'dmaWrite'])
            return dict(protocol=API, devices=[dict(
                protocol=API, device='simulation-' + family, family=family,
                label='Atlas / ' + family.upper() + ' 00', driver='virtual/1',
                virtual=True, capabilities=features)])
        if method == 'pcie.hello':
            if self.opened or params['protocol'] != API or params['family'] not in FAMILIES:
                raise ValueError('Unsupported protocol or device')
            self.family = params['family']
            self.analyzer = self.family == 'analyzer'
            self.device = 'simulation-' + self.family
            capabilities = (['transactions', 'tlp', 'dllp', 'generate'] if self.analyzer
                            else ['dmaRead', 'dmaWrite'])
            return dict(protocol=API, family=self.family, device=self.device,
                        driver='virtual/1', virtual=True, capabilities=capabilities)
        if method == 'pcie.close':
            self.opened = False
            return True
        if not self.family or params['id'] != self.device:
            raise ValueError('Session mismatch')
        if method == 'pcie.open' and params.get('inputOnly') is True:
            self.opened = True
            if self.analyzer:
                self.emit('link', 'tlp', bytes.fromhex('400000011234560F40000008DEADBEEF'),
                          timestamp=1700000000000000120)
                self.emit('link', 'dllp', bytes.fromhex('00000ABC'), 'tx',
                          timestamp=1700000000000000140)
            return True
        if not self.opened:
            raise ValueError('Not connected')
        if method == 'pcie.read':
            out, limit = [], params['maxBytes']
            while self.pending:
                cost = len(self.pending[0]['data']) + 256
                if out and cost > limit:
                    break
                limit -= cost
                out.append(self.pending.pop(0))
            return dict(records=out, pending=len(self.pending), closed=False)
        if method == 'pcie.write' and not self.analyzer:
            data = base64.b64decode(params['data'], validate=True)
            stamp = time.time_ns()
            self.emit('dma', 'raw', data, timestamp=stamp+100)
            return dict(written=len(data), time=str(stamp))
        if method == 'pcie.generate' and self.analyzer:
            protocol = params['protocol']
            if protocol not in ('tlp', 'dllp'):
                raise ValueError('Unsupported protocol')
            raw = base64.b64decode(params['data'], validate=True)
            stamp = time.time_ns()
            self.emit('generator', protocol, raw, 'tx', stamp)
            self.emit('link', protocol, raw, 'rx', stamp+100)
            return dict(accepted=True)
        raise ValueError('Operation not supported')


def main():
    device = Backend()
    stream = sys.stdin.buffer
    while True:
        size = 0
        while True:
            header = stream.readline(4096)
            if not header:
                return
            if not header.strip():
                break
            name, _, value = header.partition(b':')
            if name.lower() == b'content-length':
                size = int(value)
        if not 0 < size <= 134217728:
            raise ValueError('Invalid request length')
        data = json.loads(stream.read(size))
        if 'id' not in data:
            continue
        reply = {'id': data['id'], 'jsonrpc': '2.0'}
        try:
            reply['result'] = device.request(data['method'], data['params'])
        except Exception as error:
            reply['error'] = {'code': -32000, 'message': str(error)}
        raw = json.dumps(reply).encode('utf-8')
        sys.stdout.buffer.write(b'Content-Length: %d\r\n\r\n' % len(raw) + raw)
        sys.stdout.buffer.flush()
        if data['method'] == 'pcie.close':
            return


if __name__ == '__main__':
    main()
