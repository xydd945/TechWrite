//! Probe the negotiated XI2 version on a fresh authenticated connection.
//! No devices are opened, no event masks are set and no input is sampled.
//! X11 QueryExtension (98), X Input 2 XIQueryVersion (47).
//! https://www.x.org/releases/current/doc/inputproto/XI2proto.txt
use std::io::{self, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

fn connect(port: u16) -> io::Result<TcpStream> {
    let timeout = Duration::from_millis(750);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let stream = TcpStream::connect_timeout(&addr, timeout)?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    Ok(stream)
}

pub(super) fn version(port: u16, auth: &[u8]) -> io::Result<Option<(u16, u16)>> {
    negotiate(&mut connect(port)?, auth)
}

pub(super) fn extensions(port: u16, auth: &[u8]) -> io::Result<Vec<&'static str>> {
    let mut stream = connect(port)?;
    setup(&mut stream, auth)?;
    let mut available = Vec::new();
    for (index, name) in [
        "GLX",
        "RANDR",
        "RENDER",
        "XKEYBOARD",
        "SHAPE",
        "Composite",
        "XFIXES",
    ]
    .into_iter()
    .enumerate()
    {
        if query(&mut stream, name.as_bytes(), (index + 1) as u16)?.is_some() {
            available.push(name);
        }
    }
    Ok(available)
}

fn invalid(detail: &'static str) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, detail)
}

fn setup(stream: &mut (impl Read + Write), auth: &[u8]) -> io::Result<()> {
    if auth.first() != Some(&b'l') {
        return Err(invalid("X11 字节序不匹配"));
    }
    stream.write_all(auth)?;
    let mut head = [0; 8];
    stream.read_exact(&mut head)?;
    if head[0] != 1 {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "显示服务拒绝认证",
        ));
    }
    if head[2..4] != [11, 0] {
        return Err(invalid("X11 协议版本不匹配"));
    }
    let bytes = u16::from_le_bytes([head[6], head[7]]) as usize * 4;
    stream.read_exact(&mut vec![0; bytes])?;
    Ok(())
}

fn query(stream: &mut (impl Read + Write), name: &[u8], seq: u16) -> io::Result<Option<u8>> {
    let words = 2 + name.len().div_ceil(4);
    let mut ext = vec![0; words * 4];
    ext[0] = 98;
    ext[2..4].copy_from_slice(&(words as u16).to_le_bytes());
    ext[4] = name.len() as u8;
    ext[8..8 + name.len()].copy_from_slice(name);
    stream.write_all(&ext)?;
    let mut reply = [0; 32];
    stream.read_exact(&mut reply)?;
    if reply[0] != 1 || reply[2..4] != seq.to_le_bytes() || reply[4..8] != [0; 4] {
        return Err(invalid("X11 扩展查询响应无效"));
    }
    if reply[8] == 0 {
        return Ok(None);
    }
    let opcode = reply[9];
    if opcode < 128 {
        return Err(invalid("XInput 扩展编号无效"));
    }
    Ok(Some(opcode))
}

fn negotiate(stream: &mut (impl Read + Write), auth: &[u8]) -> io::Result<Option<(u16, u16)>> {
    setup(stream, auth)?;
    let Some(opcode) = query(stream, b"XInputExtension", 1)? else {
        return Ok(None);
    };
    let mut reply = [0; 32];
    // Ask for 2.4; the server may negotiate an earlier minor version.
    stream.write_all(&[opcode, 47, 2, 0, 2, 0, 4, 0])?;
    stream.read_exact(&mut reply)?;
    if reply[2..4] != [2, 0] {
        return Err(invalid("XIQueryVersion 序号不匹配"));
    }
    if reply[0] == 0 && reply[1] == 1 && reply[10] == opcode {
        return Ok(None);
    }
    if reply[0] != 1 || reply[1] != 47 || reply[4..8] != [0; 4] {
        return Err(invalid("XIQueryVersion 查询失败"));
    }
    let version = (
        u16::from_le_bytes([reply[8], reply[9]]),
        u16::from_le_bytes([reply[10], reply[11]]),
    );
    Ok((version.0 >= 2).then_some(version))
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Loop {
        rx: io::Cursor<Vec<u8>>,
        tx: Vec<u8>,
    }
    impl Read for Loop {
        fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
            self.rx.read(to)
        }
    }
    impl Write for Loop {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.tx.write(bytes)
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    #[test]
    fn negotiate_requires_more_than_an_extension_name() {
        let fixture = |version: [u8; 4], bad: bool| {
            let mut bytes = vec![1, 0, 11, 0, 0, 0, 4, 0];
            bytes.extend([0; 16]);
            let mut ext = [0; 32];
            ext[0] = 1;
            ext[2] = 1;
            ext[8] = 1;
            ext[9] = 133;
            let mut result = [0; 32];
            result[2] = 2;
            if bad {
                result[1] = 1;
                result[10] = 133;
            } else {
                result[0] = 1;
                result[1] = 47;
                result[8..12].copy_from_slice(&version);
            }
            bytes.extend(ext);
            bytes.extend(result);
            Loop {
                rx: io::Cursor::new(bytes),
                tx: vec![],
            }
        };
        let packet = [b'l'; 12];
        let mut good = fixture([2, 0, 3, 0], false);
        assert_eq!(negotiate(&mut good, &packet).unwrap(), Some((2, 3)));
        assert_eq!(&good.tx[36..], &[133, 47, 2, 0, 2, 0, 4, 0]);
        assert_eq!(
            negotiate(&mut fixture([1, 0, 5, 0], false), &packet).unwrap(),
            None
        );
        assert_eq!(
            negotiate(&mut fixture([0; 4], true), &packet).unwrap(),
            None
        );
        let mut truncated = fixture([2, 0, 0, 0], false);
        truncated.rx.get_mut().truncate(56);
        assert!(negotiate(&mut truncated, &packet).is_err());
    }
}
