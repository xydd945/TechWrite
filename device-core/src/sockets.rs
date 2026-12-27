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
            socket.set_read_timeout(Some(TIMEOUT)).map_err(err)?;
            socket.set_write_timeout(Some(WRITE_TIMEOUT)).map_err(err)?;
            *link.output.lock().unwrap() = Output::Udp(socket.try_clone().map_err(err)?, target);
            background("udp", move || {
                let mut buf = vec![0u8; 65536];
                while !worker.stopped() {
                    match socket.recv_from(&mut buf) {
                        Ok((n, from)) => worker.received(&from.to_string(), &buf[..n]),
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
            Ok(json!({"local":endpoint,"target":target,"kind":"udp"}))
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
