"""Independent PCAP/PCAPNG interchange check. Run with Python, dpkt 1.9.8 and Node."""
import base64
import io
import json
from pathlib import Path
import subprocess
import struct
import math
import dpkt

ROOT = Path(__file__).resolve().parents[2]
DATA = [bytes(range(255)), b'\0\xff\0\x10', b'\xaa\xfe\xbb\x03\x19\x02']
STAMP = 1789557198


def node(body, payload):
    source = """const cap=require('./ui/js/capture-file');
const data=JSON.parse(require('fs').readFileSync(0,'utf8'));
""" + body
    return json.loads(subprocess.check_output(
        ['node', '-e', source], input=json.dumps(payload).encode(), cwd=ROOT))


def main():
    raw = [base64.b64encode(chunk).decode() for chunk in DATA]
    for fmt, driver in (('pcap', dpkt.pcap), ('pcapng', dpkt.pcapng)):
        target = io.BytesIO()
        writer = driver.Writer(target)
        for i, chunk in enumerate(DATA):
            writer.writepkt(chunk, ts=STAMP+i*0.125)
        decoded = node("""
const d=new cap.Decoder(),rows=d.feed(Buffer.from(data,'base64'),true);
console.log(JSON.stringify(rows.map(r=>[String(r.time),r.link,Buffer.from(r.bytes).toString('base64')])));
""", base64.b64encode(target.getvalue()).decode())
        expected = [[str(STAMP*10**9+i*125000000), 1, item] for i, item in enumerate(raw)]
        assert decoded == expected, (fmt, decoded)
        out = node("""
const records=data.rows.map(([time,link,text])=>({time,link,source:'test0',direction:'rx',bytes:Buffer.from(text,'base64')}));
console.log(JSON.stringify(Buffer.from(cap.join([...cap.write(records,data.fmt)])).toString('base64')));
""", dict(rows=expected, fmt=fmt))
        encoded = base64.b64decode(out)
        independent = driver.Reader(io.BytesIO(encoded))
        assert independent.datalink() == 1
        result = list(independent)
        assert [buf for _, buf in result] == DATA
        seconds = [STAMP, STAMP+0.125, STAMP+0.25]
        if fmt == 'pcap':
            assert [float(t) for t, _ in result] == seconds
        else:
            # dpkt's public PCAPNG iterator converts epoch ns to a float.
            # Verify both the integer timestamp words and its rounded value.
            ticks, offset = [], 0
            while offset < len(encoded):
                block_type, size = struct.unpack_from('<II', encoded, offset)
                assert size >= 12 and size % 4 == 0
                if block_type == 6:
                    packet = dpkt.pcapng.EnhancedPacketBlockLE(encoded[offset:offset+size])
                    ticks.append((packet.ts_high << 32) | packet.ts_low)
                offset += size
            assert ticks == [int(row[0]) for row in expected]
            assert all(abs(t-s) <= math.ulp(float(s)) for (t, _), s in zip(result, seconds))
        print(fmt, '3 records, both directions, timestamps, bytes and datalink OK')


if __name__ == '__main__':
    main()
