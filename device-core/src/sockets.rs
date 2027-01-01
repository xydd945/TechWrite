use super::*;
use std::net::{Shutdown, TcpListener};

pub(super) fn address(value: &str, destination: bool) -> Result<SocketAddr> {
    let addr: SocketAddr = value
        .trim()
        .parse()
        .map_err(|_| "请输入 IP:端口，IPv6 地址使用方括号")?;
    if destination && (addr.port() == 0 || addr.ip().is_unspecified()) {
        return Err("请选择实际的目标 IP 和端口".into());
    }
    Ok(addr)
}
pub(super) fn interfaces() -> Result<Value> {
    let mut list=if_addrs::get_if_addrs().map_err(err)?.into_iter().map(|item|
        json!({"name":item.name,"index":item.index,"ip":item.ip().to_string(),"loopback":item.is_loopback()})
    ).collect::<Vec<_>>();
    list.sort_by_key(|x| {
        (
            !x["loopback"].as_bool().unwrap_or(false),
            x["index"].as_u64(),
            x["ip"].to_string(),
        )
    });
    Ok(Value::Array(list))
}
fn configure(stream: &TcpStream) -> Result<()> {
    stream.set_nonblocking(false).map_err(err)?;
    stream.set_nodelay(true).map_err(err)?;
    stream.set_read_timeout(Some(TIMEOUT)).map_err(err)?;
    stream.set_write_timeout(Some(WRITE_TIMEOUT)).map_err(err)
}

// A peer rejecting a datagram is not the end of this unconnected listener.
// Windows reports a previous ICMP port-unreachable on the next recv_from.
fn udp_peer_error(kind: std::io::ErrorKind) -> bool {
    use std::io::ErrorKind::{ConnectionRefused, ConnectionReset};
    matches!(kind, ConnectionReset | ConnectionRefused)
}

// A receive timeout should be a wake-up to check Link::stop, not an in-flight
// datagram read that Windows has to cancel. Drain bursts without polling
// between packets. Only sleep when the nonblocking queue is actually empty.
#[cfg(windows)]
fn wait_udp(socket: &UdpSocket, write: bool, timeout: Duration) -> std::io::Result<bool> {
    use std::os::windows::io::AsRawSocket;
    use windows_sys::Win32::Networking::WinSock::{
        WSAGetLastError, WSAPoll, POLLRDNORM, POLLWRNORM, WSAPOLLFD,
    };
    let mut descriptor = WSAPOLLFD {
        fd: socket.as_raw_socket() as _,
        events: if write { POLLWRNORM } else { POLLRDNORM },
        revents: 0,
    };
    // SAFETY: the socket is borrowed for the entire call and exactly one
    // writable poll descriptor is on the stack. There is no pending buffer.
    let rc = unsafe {
        WSAPoll(
            &mut descriptor,
            1,
            timeout.as_millis().min(i32::MAX as u128) as i32,
        )
    };
    if rc < 0 {
        return Err(std::io::Error::from_raw_os_error(unsafe {
            WSAGetLastError()
        }));
    }
    Ok(rc != 0)
}

pub(super) fn send_udp(socket: &UdpSocket, data: &[u8], to: SocketAddr) -> std::io::Result<usize> {
    #[cfg(windows)]
    {
        let deadline = std::time::Instant::now() + WRITE_TIMEOUT;
        loop {
            match socket.send_to(data, to) {
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    let left = deadline.saturating_duration_since(std::time::Instant::now());
                    if left.is_zero() || !wait_udp(socket, true, left)? {
                        return Err(std::io::ErrorKind::TimedOut.into());
                    }
                }
                result => return result,
            }
        }
    }
    #[cfg(not(windows))]
    socket.send_to(data, to)
}
pub(super) fn open(link: &Arc<Link>, opts: Options) -> Result<Value> {
    let worker = link.clone();
    match opts.kind.as_str() {
        "udp" => {
            let bind = address(&opts.bind, false)?;
            let target = if opts.target.is_empty() {
                None
            } else {
                Some(address(&opts.target, true)?)
            };
            let socket = UdpSocket::bind(bind).map_err(err)?;
            let endpoint = socket.local_addr().map_err(err)?;
            let sock = socket2::SockRef::from(&socket);
            let _ = sock.set_recv_buffer_size(4 * 1024 * 1024);
            let receive_buffer = sock.recv_buffer_size().ok();
            #[cfg(windows)]
            socket.set_nonblocking(true).map_err(err)?;
            #[cfg(not(windows))]
            {
                socket.set_read_timeout(Some(TIMEOUT)).map_err(err)?;
                socket.set_write_timeout(Some(WRITE_TIMEOUT)).map_err(err)?;
            }
            *link.output.lock().unwrap() = Output::Udp(socket.try_clone().map_err(err)?, target);
            background("udp", move || {
                let mut buf = vec![0u8; 65536];
                let mut warned = None::<std::time::Instant>;
                while !worker.stopped() {
                    match socket.recv_from(&mut buf) {
                        Ok((n, from)) => worker.received(&from.to_string(), &buf[..n]),
                        #[cfg(windows)]
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            if let Err(e) = wait_udp(&socket, false, TIMEOUT) {
                                if e.kind() != std::io::ErrorKind::Interrupted {
                                    worker.end(Some(e.to_string()));
                                    break;
                                }
                            }
                        }
                        Err(e) if udp_peer_error(e.kind()) => {
                            if warned.is_none_or(|last| last.elapsed() >= Duration::from_secs(1)) {
                                worker.status(
                                    "",
                                    "warning",
                                    "UDP 对端拒绝了数据报，请核对目标端口。仍在监听",
                                );
                                warned = Some(std::time::Instant::now());
                            }
                        }
                        Err(e)
                            if matches!(
                                e.kind(),
                                std::io::ErrorKind::WouldBlock
                                    | std::io::ErrorKind::TimedOut
                                    | std::io::ErrorKind::Interrupted
                            ) =>
                        {
                            continue
                        }
                        Err(e) => {
                            worker.end(Some(e.to_string()));
                            break;
                        }
                    }
                }
            })?;
            Ok(
                json!({"local":endpoint,"target":target,"kind":"udp","receiveBuffer":receive_buffer}),
            )
        }
        "client" => {
            let target = address(&opts.target, true)?;
            let stream = TcpStream::connect_timeout(&target, WRITE_TIMEOUT).map_err(err)?;
            configure(&stream)?;
            let local = stream.local_addr().map_err(err)?;
            *link.output.lock().unwrap() = Output::Tcp(stream.try_clone().map_err(err)?);
            background("tcp-client", move || {
                let error = worker.read_stream(stream, &target.to_string(), false);
                worker.end(error);
            })?;
            Ok(json!({"local":local,"target":target,"kind":"client"}))
        }
        "server" => {
            let listen = TcpListener::bind(address(&opts.bind, false)?).map_err(err)?;
            let endpoint = listen.local_addr().map_err(err)?;
            listen.set_nonblocking(true).map_err(err)?;
            background("tcp-accept", move || {
                while !worker.stopped() {
                    match listen.accept() {
                        Ok((stream, address)) => {
                            let peer = address.to_string();
                            if let Err(e) = accept(&worker, stream, &peer) {
                                worker.status(&peer, "disconnected", &e);
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(15))
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(e) => {
                            worker.end(Some(e.to_string()));
                            break;
                        }
                    }
                }
            })?;
            Ok(json!({"local":endpoint,"kind":"server"}))
        }
        _ => Err("未知网络会话".into()),
    }
}
fn accept(link: &Arc<Link>, stream: TcpStream, address: &str) -> Result<()> {
    configure(&stream)?;
    let clone = stream.try_clone().map_err(err)?;
    {
        let mut clients = link.clients.lock().unwrap();
        if link.stopped() {
            return Ok(());
        }
        if clients.contains_key(address) {
            return Err("同一地址的上一条连接尚未释放".into());
        }
        clients.insert(address.to_owned(), clone);
    }
    let receiver = link.clone();
    let peer = address.to_owned();
    if let Err(e) = background("tcp-peer", move || {
        receiver.status(&peer, "connected", "");
        let error = receiver.read_stream(&stream, &peer, false);
        let _ = stream.shutdown(Shutdown::Both);
        receiver.clients.lock().unwrap().remove(&peer);
        receiver.status(&peer, "disconnected", error.as_deref().unwrap_or_default());
    }) {
        link.clients.lock().unwrap().remove(address);
        return Err(e);
    }
    Ok(())
}

#[test]
fn udp_only_retries_peer_notifications() {
    use std::io::ErrorKind::*;
    assert!(udp_peer_error(ConnectionReset) && udp_peer_error(ConnectionRefused));
    assert!(!udp_peer_error(PermissionDenied) && !udp_peer_error(InvalidInput));
}
