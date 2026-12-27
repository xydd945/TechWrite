//! Built-in passive capture for a user-selected local lab interface.
//! Windows exposes IP datagrams through Winsock. Linux AF_PACKET delivers
//! link frames. A packet must match the requested TCP/UDP test port before
//! it can enter the PCAPNG stream. There is no raw transmit API.
use super::*;
use pcap_file::{
    pcapng::{
        blocks::{
            enhanced_packet::{EnhancedPacketBlock, EnhancedPacketOption},
            interface_description::{InterfaceDescriptionBlock, InterfaceDescriptionOption},
        },
        PcapNgWriter,
    },
    DataLink,
};
use socket2::{Domain, Socket, Type};
use std::{borrow::Cow, net::IpAddr};
const PREFIX: &str = "builtin:";
struct Interface {
    id: String,
    label: String,
    index: u32,
    addresses: Vec<IpAddr>,
}
fn interfaces() -> Result<Vec<Interface>> {
    let mut all = Vec::<Interface>::new();
    for item in if_addrs::get_if_addrs().map_err(err)? {
        let Some(index) = item.index.filter(|n| *n != 0) else {
            continue;
        };
        let ip = item.ip();
        #[cfg(windows)]
        if !ip.is_ipv4() {
            continue;
        }
        if ip.is_unspecified() {
            continue;
        }
        #[cfg(windows)]
        let id = format!("{PREFIX}{index}:{ip}");
        #[cfg(target_os = "linux")]
        let id = format!("{PREFIX}{index}:{}", item.name);
        if let Some(existing) = all.iter_mut().find(|i| i.id == id) {
            existing.addresses.push(ip);
            continue;
        }
        all.push(Interface {
            id,
            index,
            label: format!("{} · {}", item.name, ip),
            addresses: vec![ip],
        });
    }
    all.sort_by_key(|x| (x.addresses[0].is_loopback(), x.index));
    Ok(all)
}
pub(super) fn catalog() -> Result<Vec<(String, String)>> {
    Ok(interfaces()?.into_iter().map(|v| (v.id, v.label)).collect())
}
pub(super) fn internal(name: &str) -> bool {
    name.starts_with(PREFIX)
}
#[cfg(windows)]
fn socket(iface: &Interface) -> Result<Socket> {
    use std::os::windows::io::AsRawSocket;
    use windows_sys::Win32::Networking::WinSock::{
        WSAGetLastError, WSAIoctl, RCVALL_IPLEVEL, SIO_RCVALL,
    };
    let fail = |e: std::io::Error| {
        if matches!(e.raw_os_error(), Some(10013 | 5)) {
            "Windows 网卡采集需要管理员授权。请以管理员身份启动后再试，或使用本应用的会话录制。无需安装抓包驱动。".to_owned()
        } else {
            e.to_string()
        }
    };
    let sock = Socket::new(Domain::IPV4, Type::RAW, None).map_err(fail)?;
    sock.bind(&SocketAddr::new(iface.addresses[0], 0).into())
        .map_err(fail)?;
    let level = RCVALL_IPLEVEL;
    let mut returned = 0;
    // SAFETY: winsock is initialised by socket2. The option and result
    // pointers stay valid until the non-overlapped call returns.
    let res = unsafe {
        WSAIoctl(
            sock.as_raw_socket() as _,
            SIO_RCVALL,
            (&level as *const i32).cast(),
            std::mem::size_of_val(&level) as u32,
            std::ptr::null_mut(),
            0,
            &mut returned,
            std::ptr::null_mut(),
            None,
        )
    };
    if res != 0 {
        return Err(fail(std::io::Error::from_raw_os_error(unsafe {
            WSAGetLastError()
        })));
    }
    Ok(sock)
}
#[cfg(target_os = "linux")]
fn socket(iface: &Interface) -> Result<Socket> {
    use std::os::fd::AsRawFd;
    // Protocol zero receives nothing before the interface-specific bind.
    let sock = Socket::new(Domain::PACKET, Type::RAW, None).map_err(|e| {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            "Linux 网卡采集需要 CAP_NET_RAW 权限。可使用本应用的会话录制。".to_owned()
        } else {
            err(e)
        }
    })?;
    // SAFETY: a zero-filled sockaddr_ll represents an unassigned protocol
    // and interface. Only the family, index and protocol are needed to bind.
    let mut addr: libc::sockaddr_ll = unsafe { std::mem::zeroed() };
    addr.sll_family = libc::AF_PACKET as _;
    addr.sll_ifindex = iface.index as _;
    addr.sll_protocol = (libc::ETH_P_ALL as u16).to_be();
    let ok = unsafe {
        libc::bind(
            sock.as_raw_fd(),
            (&addr as *const libc::sockaddr_ll).cast(),
            std::mem::size_of_val(&addr) as _,
        )
    };
    if ok != 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(sock)
}
fn be(data: &[u8], pos: usize) -> Option<u16> {
    Some(u16::from_be_bytes(data.get(pos..pos + 2)?.try_into().ok()?))
}
// Return PCAPNG's inbound/outbound flag, or zero for unknown direction.
fn matched(data: &[u8], ethernet: bool, ips: &[IpAddr], proto: u8, port: u16) -> Option<u32> {
    let mut off = 0;
    if ethernet {
        let mut kind = be(data, 12)?;
        off = 14;
        while matches!(kind, 0x8100 | 0x88a8) {
            kind = be(data, off + 2)?;
            off += 4;
        }
        if !matches!(kind, 0x0800 | 0x86dd) {
            return None;
        }
    }
    let packet = data.get(off..)?;
    let (src, dst, pos, end) = match packet.first()? >> 4 {
        4 => {
            let n = (packet[0] & 15) as usize * 4;
            let end = be(packet, 2)? as usize;
            if n < 20 || *packet.get(9)? != proto || be(packet, 6)? & 0x1fff != 0 || end < n + 4 {
                return None;
            }
            (
                IpAddr::from(<[u8; 4]>::try_from(packet.get(12..16)?).ok()?),
                IpAddr::from(<[u8; 4]>::try_from(packet.get(16..20)?).ok()?),
                n,
                end,
            )
        }
        6 => {
            let mut next = *packet.get(6)?;
            let mut pos = 40;
            let end = 40 + be(packet, 4)? as usize;
            while matches!(next, 0 | 43 | 44 | 60) {
                let n = if next == 44 {
                    if be(packet, pos + 2)? & 0xfff8 != 0 {
                        return None;
                    }
                    8
                } else {
                    (*packet.get(pos + 1)? as usize + 1) * 8
                };
                next = *packet.get(pos)?;
                pos += n;
            }
            if next != proto {
                return None;
            }
            (
                IpAddr::from(<[u8; 16]>::try_from(packet.get(8..24)?).ok()?),
                IpAddr::from(<[u8; 16]>::try_from(packet.get(24..40)?).ok()?),
                pos,
                end,
            )
        }
        _ => return None,
    };
    if end < pos + 4
        || end > packet.len()
        || be(packet, pos)? != port && be(packet, pos + 2)? != port
    {
        return None;
    }
    Some(match (ips.contains(&src), ips.contains(&dst)) {
        (true, false) => 2,
        (false, true) => 1,
        _ => 0,
    })
}
type Encoder = PcapNgWriter<Vec<u8>>;
fn encoder(interfaces: &[Interface], ethernet: bool) -> Result<Encoder> {
    let mut out = PcapNgWriter::new(Vec::new()).map_err(err)?;
    for iface in interfaces {
        let mut entry = InterfaceDescriptionBlock::new(
            if ethernet {
                DataLink::ETHERNET
            } else {
                DataLink::IPV4
            },
            131072,
        );
        entry.options = vec![
            InterfaceDescriptionOption::IfName(Cow::Owned(iface.label.clone())),
            InterfaceDescriptionOption::IfTsResol(9),
        ];
        out.write_pcapng_block(entry).map_err(err)?;
    }
    Ok(out)
}
fn encode(
    out: &mut Encoder,
    interface_id: u32,
    data: &[u8],
    direction: u32,
    time: Duration,
) -> Result<Vec<u8>> {
    out.write_pcapng_block(EnhancedPacketBlock {
        interface_id,
        timestamp: time,
        original_len: data.len() as u32,
        data: Cow::Borrowed(data),
        options: vec![EnhancedPacketOption::Flags(direction)],
    })
    .map_err(err)?;
    Ok(std::mem::take(out.get_mut()))
}
pub(super) fn start(link: &Arc<Link>, opt: Options) -> Result<Value> {
    let proto = if opt.capture_protocol == "tcp" { 6 } else { 17 };
    let port = opt.capture_port;
    let mut choices = interfaces()?;
    let mut active = vec![];
    for id in &opt.interfaces {
        let index = choices
            .iter()
            .position(|item| item.id == *id)
            .ok_or("网卡已变化，或混选了两种采集方式。请重新选择")?;
        active.push(choices.swap_remove(index));
    }
    let sockets = active
        .iter()
        .map(|nic| {
            let sock = socket(nic)?;
            sock.set_read_timeout(Some(TIMEOUT)).map_err(err)?;
            Ok(sock)
        })
        .collect::<Result<Vec<_>>>()?;
    let ethernet = cfg!(target_os = "linux");
    let mut writer = encoder(&active, ethernet)?;
    link.received("capture", writer.get_ref());
    writer.get_mut().clear();
    let output = Arc::new(Mutex::new(writer));
    for (index, (mut sock, nic)) in sockets.into_iter().zip(active).enumerate() {
        let handle = link.clone();
        let writer = output.clone();
        background("pcap", move || {
            let mut storage = vec![0u8; 131072];
            while !handle.stopped() {
                match sock.read(&mut storage) {
                    Ok(n) => {
                        let data = &storage[..n];
                        let Some(direction) = matched(data, ethernet, &nic.addresses, proto, port)
                        else {
                            continue;
                        };
                        let time = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .unwrap_or_default();
                        let frame = encode(
                            &mut writer.lock().unwrap(),
                            index as u32,
                            data,
                            direction,
                            time,
                        );
                        match frame {
                            Ok(data) => handle.received("capture", &data),
                            Err(e) => {
                                handle.end(Some(e));
                                break;
                            }
                        }
                    }
                    Err(e)
                        if matches!(
                            e.kind(),
                            std::io::ErrorKind::Interrupted
                                | std::io::ErrorKind::WouldBlock
                                | std::io::ErrorKind::TimedOut
                        ) =>
                    {
                        continue
                    }
                    Err(e) => {
                        handle.end(Some(err(e)));
                        break;
                    }
                }
            }
        })?;
    }
    Ok(
        json!({"kind":"capture","interfaces":opt.interfaces,"filter":format!("{} port {port}",opt.capture_protocol),
        "driver":"pcap-file","layer":if ethernet{"ethernet"}else{"ipv4"}}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_filter_and_pcapng_stream() {
        let mut packet = vec![
            0x45, 0, 0, 30, 0, 0, 0, 0, 64, 17, 0, 0, 192, 0, 2, 1, 192, 0, 2, 2, 0x17, 0x70, 0x23,
            0x28, 0, 10, 0, 0, 0xa5, 0x5a,
        ];
        let ips = [IpAddr::from([192, 0, 2, 2])];
        assert_eq!(matched(&packet, false, &ips, 17, 9000), Some(1));
        assert_eq!(matched(&packet, false, &ips, 17, 6000), Some(1));
        assert_eq!(matched(&packet, false, &ips, 17, 8999), None);
        assert_eq!(matched(&packet, false, &ips, 6, 9000), None);
        for n in 0..packet.len() {
            assert_eq!(matched(&packet[..n], false, &ips, 17, 9000), None);
        }
        let mut vlan = vec![0u8; 12];
        vlan.extend([0x81, 0, 0, 2, 8, 0]);
        vlan.extend(&packet);
        assert_eq!(matched(&vlan, true, &ips, 17, 9000), Some(1));
        packet[7] = 1;
        assert_eq!(matched(&packet, false, &ips, 17, 9000), None);
        packet[7] = 0;
        let iface = Interface {
            id: "builtin:1".into(),
            index: 1,
            addresses: ips.to_vec(),
            label: "Atlas".into(),
        };
        let mut output = encoder(&[iface], false).unwrap();
        let stamp = Duration::new(1789557198, 123456789);
        let bytes = encode(&mut output, 0, &packet, 1, stamp).unwrap();
        let mut reader = pcap_file::pcapng::PcapNgReader::new(&bytes[..]).unwrap();
        assert!(reader.next_block().unwrap().is_ok());
        match reader.next_block().unwrap().unwrap() {
            pcap_file::pcapng::Block::EnhancedPacket(p) => {
                assert_eq!(p.timestamp, stamp);
                assert_eq!(p.data.as_ref(), &packet);
                assert!(matches!(p.options[0], EnhancedPacketOption::Flags(1)));
            }
            _ => panic!("expected packet"),
        }
        assert!(reader.next_block().is_none());
    }
    #[test]
    fn stale_native_interface_fails_before_open() {
        let options = Options {
            kind: "capture".into(),
            capture_port: 9000,
            capture_protocol: "udp".into(),
            consent: true,
            interfaces: vec!["builtin:invalid".into()],
            ..Default::default()
        };
        assert!(start(&Link::new("qa", false), options).is_err());
    }
}
