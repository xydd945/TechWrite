//! Built-in passive capture for a user-selected local lab interface.
//! Windows exposes IP datagrams through Winsock. Linux AF_PACKET delivers
//! link frames. Filtering is explicit. There is no raw transmit API.
use super::*;
use crate::capture::{Filter, Protocol};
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
#[cfg(windows)]
mod npcap;
const PREFIX: &str = "builtin:";
struct Interface {
    id: String,
    label: String,
    index: u32,
    addresses: Vec<IpAddr>,
    layer: DataLink,
}
fn interfaces(include_driver: bool) -> Result<(Vec<Interface>, Option<String>)> {
    let mut all = Vec::<Interface>::new();
    let adapters = if_addrs::get_if_addrs().map_err(err)?;
    #[cfg(windows)]
    let issue = if include_driver {
        npcap::installed().and_then(|path| match npcap::interfaces(&path, &adapters) {
            Ok(list) => {
                all.extend(list);
                None
            }
            Err(reason) => Some(reason),
        })
    } else {
        None
    };
    #[cfg(not(windows))]
    let issue = {
        let _ = include_driver;
        None
    };
    for item in adapters {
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
            layer: if cfg!(windows) {
                DataLink::IPV4
            } else {
                DataLink::ETHERNET
            },
        });
    }
    // A dedicated FPGA Ethernet port may not have any IP configuration.
    // Expose only kernel Ethernet interfaces and re-check them on open.
    #[cfg(target_os = "linux")]
    if let Ok(entries) = std::fs::read_dir("/sys/class/net") {
        for nic in entries.flatten() {
            let Ok(name) = nic.file_name().into_string() else {
                continue;
            };
            let attr = |key: &str| {
                std::fs::read_to_string(nic.path().join(key))
                    .ok()
                    .and_then(|s| s.trim().parse::<u32>().ok())
            };
            if attr("type") != Some(1) {
                continue;
            }
            let Some(index) = attr("ifindex").filter(|n| *n > 0) else {
                continue;
            };
            if all.iter().any(|other| other.index == index) {
                continue;
            }
            all.push(Interface {
                id: format!("{PREFIX}{index}:{name}"),
                label: format!("{name} · 未配置 IP"),
                index,
                addresses: Vec::new(),
                layer: DataLink::ETHERNET,
            });
        }
    }
    all.sort_by_key(|x| {
        (
            x.addresses.first().is_some_and(IpAddr::is_loopback),
            x.index,
        )
    });
    Ok((all, issue))
}
type CaptureCatalog = (Vec<(String, String)>, Option<String>);
pub(super) fn catalog() -> Result<CaptureCatalog> {
    let (all, issue) = interfaces(true)?;
    Ok((all.into_iter().map(|v| (v.id, v.label)).collect(), issue))
}
pub(super) fn internal(name: &str) -> bool {
    name.starts_with(PREFIX) || cfg!(windows) && name.starts_with("npcap:")
}
#[cfg(target_os = "linux")]
pub(super) fn access_error() -> Option<String> {
    // Protocol 0 is inert. The selected interface is bound only on open.
    Socket::new(Domain::PACKET, Type::RAW, None).err().map(|e| {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            "当前服务没有 CAP_NET_RAW 权限。请使用已获授权的接口或配置好的 dumpcap。".into()
        } else {
            format!("Linux 内置采集不可用：{e}")
        }
    })
}
#[cfg(windows)]
pub(super) fn access_error() -> Option<String> {
    // Checking socket creation does not bind an interface or enable capture.
    Socket::new(Domain::IPV4, Type::RAW, None)
        .err()
        .map(|e| match e.raw_os_error() {
            Some(10013 | 5) => {
                "当前进程无网卡采集权限。请关闭应用后以管理员身份启动，或选择可用的外部采集接口。"
                    .into()
            }
            _ => format!("内置 IPv4 采集不可用：{e}"),
        })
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
// Testable without installing a driver. Unfiltered capture also retains
// incomplete frames, non-IP EtherTypes and fragments for inspection.
fn matched(data: &[u8], ethernet: bool, ips: &[IpAddr], filter: Filter) -> Option<u32> {
    let unfiltered = filter.protocol == Protocol::Any && filter.port.is_none();
    let mut packet = data;
    if ethernet {
        let mut kind = be(data, 12).unwrap_or(0);
        let mut offset = 14;
        while matches!(kind, 0x8100 | 0x88a8 | 0x9100) {
            kind = be(data, offset + 2).unwrap_or(0);
            offset += 4;
        }
        if filter.protocol == Protocol::Arp {
            return (kind == 0x0806).then_some(0);
        }
        if !matches!(kind, 0x0800 | 0x86dd) {
            return unfiltered.then_some(0);
        }
        packet = data.get(offset..).unwrap_or_default();
    }
    let Some((src, dst, proto, ports)) = ip_fields(packet) else {
        return unfiltered.then_some(0);
    };
    let pass = match filter.protocol {
        Protocol::Any => true,
        Protocol::Tcp => proto == 6,
        Protocol::Udp => proto == 17,
        Protocol::Icmp => {
            if src.is_ipv6() {
                proto == 58
            } else {
                proto == 1
            }
        }
        Protocol::Arp => false,
    };
    if !pass {
        return None;
    }
    if let Some(port) = filter.port {
        if !matches!(proto, 6 | 17) {
            return None;
        }
        let (from, to) = ports?;
        if from != port && to != port {
            return None;
        }
    }
    Some(match (ips.contains(&src), ips.contains(&dst)) {
        (true, false) => 2,
        (false, true) => 1,
        _ => 0,
    })
}

type IpFields = (IpAddr, IpAddr, u8, Option<(u16, u16)>);
fn ip_fields(packet: &[u8]) -> Option<IpFields> {
    let (src, dst, proto, pos, end, first) = match packet.first()? >> 4 {
        4 => {
            let pos = usize::from(packet[0] & 15) * 4;
            let end = usize::from(be(packet, 2)?);
            if pos < 20 || pos > end {
                return None;
            }
            (
                IpAddr::from(<[u8; 4]>::try_from(packet.get(12..16)?).ok()?),
                IpAddr::from(<[u8; 4]>::try_from(packet.get(16..20)?).ok()?),
                packet[9],
                pos,
                end,
                be(packet, 6)? & 0x1fff == 0,
            )
        }
        6 => {
            let mut next = *packet.get(6)?;
            let mut pos = 40;
            let end = 40 + usize::from(be(packet, 4)?);
            let mut first = true;
            while matches!(next, 0 | 43 | 44 | 51 | 60) && first {
                let n = match next {
                    44 => {
                        first = be(packet, pos + 2)? & 0xfff8 == 0;
                        8
                    }
                    51 => (usize::from(*packet.get(pos + 1)?) + 2) * 4,
                    _ => (usize::from(*packet.get(pos + 1)?) + 1) * 8,
                };
                next = *packet.get(pos)?;
                pos += n;
                if pos > end {
                    return None;
                }
            }
            (
                IpAddr::from(<[u8; 16]>::try_from(packet.get(8..24)?).ok()?),
                IpAddr::from(<[u8; 16]>::try_from(packet.get(24..40)?).ok()?),
                next,
                pos,
                end,
                first,
            )
        }
        _ => return None,
    };
    let ports = if first && matches!(proto, 6 | 17) && end >= pos + 4 && end <= packet.len() {
        Some((be(packet, pos)?, be(packet, pos + 2)?))
    } else {
        None
    };
    Some((src, dst, proto, ports))
}
type Encoder = PcapNgWriter<Vec<u8>>;
fn encoder(interfaces: &[Interface]) -> Result<Encoder> {
    let mut out = PcapNgWriter::new(Vec::new()).map_err(err)?;
    for iface in interfaces {
        let mut entry = InterfaceDescriptionBlock::new(iface.layer, SNAPLEN);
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
    original_len: u32,
    direction: u32,
    time: Duration,
) -> Result<Vec<u8>> {
    out.write_pcapng_block(EnhancedPacketBlock {
        interface_id,
        timestamp: time,
        original_len,
        data: Cow::Borrowed(data),
        options: vec![EnhancedPacketOption::Flags(direction)],
    })
    .map_err(err)?;
    Ok(std::mem::take(out.get_mut()))
}
const SNAPLEN: u32 = 262144;
struct Packet<'a> {
    bytes: &'a [u8],
    original: u32,
    time: Duration,
    direction: Option<u32>,
}
#[cfg(windows)]
fn receive(sock: &mut Socket, storage: &mut [u8]) -> std::io::Result<(usize, Option<u32>)> {
    sock.read(storage).map(|n| (n, None))
}

#[cfg(target_os = "linux")]
fn receive(sock: &mut Socket, storage: &mut [u8]) -> std::io::Result<(usize, Option<u32>)> {
    use std::os::fd::AsRawFd;
    // AF_PACKET identifies the interface direction even for frames without
    // IP addresses, and for the two observations of a loopback packet.
    let mut from = std::mem::MaybeUninit::<libc::sockaddr_ll>::zeroed();
    let mut len = std::mem::size_of::<libc::sockaddr_ll>() as libc::socklen_t;
    // SAFETY: both writable buffers are live and have the supplied sizes.
    // recvfrom cannot return more than storage.len() without MSG_TRUNC.
    let n = unsafe {
        libc::recvfrom(
            sock.as_raw_fd(),
            storage.as_mut_ptr().cast(),
            storage.len(),
            0,
            from.as_mut_ptr().cast(),
            &mut len,
        )
    };
    if n < 0 {
        return Err(std::io::Error::last_os_error());
    }
    // SAFETY: sockaddr_ll contains only integers and the entire struct
    // was zero-initialized, including bytes not filled by the kernel.
    let from = unsafe { from.assume_init() };
    let direction = if len as usize > std::mem::offset_of!(libc::sockaddr_ll, sll_pkttype)
        && from.sll_family as i32 == libc::AF_PACKET
    {
        match from.sll_pkttype {
            libc::PACKET_OUTGOING => Some(2),
            libc::PACKET_HOST | libc::PACKET_BROADCAST | libc::PACKET_MULTICAST => Some(1),
            _ => None,
        }
    } else {
        None
    };
    Ok((n as usize, direction))
}
enum Reader {
    Socket(Socket),
    #[cfg(windows)]
    Npcap(npcap::Reader),
}
impl Reader {
    fn open(nic: &mut Interface) -> Result<Self> {
        #[cfg(windows)]
        if nic.id.starts_with("npcap:") {
            return npcap::Reader::open(nic).map(Self::Npcap);
        }
        let sock = socket(nic)?;
        sock.set_read_timeout(Some(TIMEOUT)).map_err(err)?;
        Ok(Self::Socket(sock))
    }
    fn packet<'a>(&'a mut self, storage: &'a mut [u8]) -> Result<Option<Packet<'a>>> {
        match self {
            #[cfg(windows)]
            Self::Npcap(reader) => reader.packet(),
            Self::Socket(sock) => match receive(sock, storage) {
                Ok((n, direction)) => Ok(Some(Packet {
                    bytes: &storage[..n],
                    original: n as u32,
                    direction,
                    time: SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default(),
                })),
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::Interrupted
                            | std::io::ErrorKind::WouldBlock
                            | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    Ok(None)
                }
                Err(e) => Err(err(e)),
            },
        }
    }
}

// Keep the native pseudo-header in the file. Only the filter skips it.
fn deliver(
    link: &Link,
    writer: &Mutex<Encoder>,
    nic: &Interface,
    index: u32,
    filter: Filter,
    packet: Packet<'_>,
) -> Result<()> {
    let data = if nic.layer == DataLink::NULL {
        packet.bytes.get(4..).unwrap_or_default()
    } else {
        packet.bytes
    };
    link.observed.fetch_add(1, Ordering::Relaxed);
    let direction = match nic.layer {
        DataLink::ETHERNET => matched(data, true, &nic.addresses, filter),
        DataLink::IPV4 | DataLink::IPV6 | DataLink::RAW | DataLink::NULL => {
            matched(data, false, &nic.addresses, filter)
        }
        _ => (filter.protocol == Protocol::Any && filter.port.is_none()).then_some(0),
    };
    let Some(direction) = direction else {
        link.filtered.fetch_add(1, Ordering::Relaxed);
        return Ok(());
    };
    let frame = encode(
        &mut writer.lock().unwrap(),
        index,
        packet.bytes,
        packet.original,
        packet.direction.unwrap_or(direction),
        packet.time,
    )?;
    link.received("capture", &frame);
    Ok(())
}

pub(super) fn start(link: &Arc<Link>, opt: Options, filter: Filter) -> Result<Value> {
    let native = opt.interfaces[0].starts_with(PREFIX);
    let (mut choices, issue) = interfaces(!native)?;
    if let Some(error) = issue {
        return Err(error);
    }
    let mut active = vec![];
    for id in &opt.interfaces {
        if native != id.starts_with(PREFIX) {
            return Err("请为不同采集来源分开建立会话".into());
        }
        let index = choices
            .iter()
            .position(|item| item.id == *id)
            .ok_or("网卡已变化或采集来源不一致，请重新选择")?;
        active.push(choices.swap_remove(index));
    }
    let mut readers = Vec::new();
    for nic in &mut active {
        if cfg!(windows) && native && filter.protocol == Protocol::Arp {
            return Err("Windows 内置采集只能读取 IPv4，ARP 需要支持以太网的采集接口".into());
        }
        let reader = Reader::open(nic).map_err(|e| format!("{} · {e}", nic.label))?;
        if !matches!(
            nic.layer,
            DataLink::ETHERNET | DataLink::IPV4 | DataLink::IPV6 | DataLink::RAW | DataLink::NULL
        ) && (filter.protocol != Protocol::Any || filter.port.is_some())
        {
            return Err("此链路类型支持原始帧采集，请关闭采集过滤，之后在列表中筛选。".into());
        }
        if filter.protocol == Protocol::Arp && nic.layer != DataLink::ETHERNET {
            return Err("ARP 需要支持以太网帧的接口".into());
        }
        readers.push(reader);
    }
    let mut writer = encoder(&active)?;
    link.received("capture", writer.get_ref());
    writer.get_mut().clear();
    let output = Arc::new(Mutex::new(writer));
    let layers = active
        .iter()
        .map(|nic| match nic.layer {
            DataLink::ETHERNET => "ethernet",
            DataLink::NULL => "loopback",
            DataLink::IPV4 => "ipv4",
            DataLink::IPV6 | DataLink::RAW => "ip",
            _ => "raw",
        })
        .collect::<std::collections::BTreeSet<_>>();
    let layer = if layers.len() == 1 {
        *layers.first().unwrap()
    } else {
        "mixed"
    };
    let names = active
        .iter()
        .map(|nic| nic.label.clone())
        .collect::<Vec<_>>();
    for (index, (mut reader, nic)) in readers.into_iter().zip(active).enumerate() {
        let handle = link.clone();
        let writer = output.clone();
        background("pcap", move || {
            let mut storage = vec![0u8; SNAPLEN as usize];
            while !handle.stopped() {
                let result = match reader.packet(&mut storage) {
                    Ok(None) => continue,
                    Ok(Some(packet)) => {
                        deliver(&handle, &writer, &nic, index as u32, filter, packet)
                    }
                    Err(e) => Err(e),
                };
                if let Err(e) = result {
                    handle.end(Some(format!("{} · {e}", nic.label)));
                    break;
                }
            }
        })?;
    }
    Ok(
        json!({"kind":"capture","interfaces":opt.interfaces,"names":names,"filter":filter.expression(),
        "driver":if !native{"Npcap"}else if cfg!(windows){"Winsock"}else{"AF_PACKET"},"layer":layer}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    const ALL: Filter = Filter {
        protocol: Protocol::Any,
        port: None,
    };
    #[test]
    fn capture_without_port_keeps_link_and_ip_packets() {
        let mut frame = vec![0; 12];
        frame.extend([0x88, 0xa8, 0, 1, 0x81, 0, 0, 2, 0x08, 0x06]);
        frame.extend([0u8; 28]);
        assert_eq!(matched(&frame, true, &[], ALL), Some(0));
        assert_eq!(
            matched(
                &frame,
                true,
                &[],
                Filter {
                    protocol: Protocol::Arp,
                    ..ALL
                }
            ),
            Some(0)
        );
        assert_eq!(
            matched(
                &frame,
                true,
                &[],
                Filter {
                    protocol: Protocol::Tcp,
                    ..ALL
                }
            ),
            None
        );
        frame[20..22].copy_from_slice(&[0x86, 0xdd]);
        let mut ip = vec![0u8; 56];
        ip[0] = 0x60;
        ip[5] = 16;
        ip[6] = 0;
        ip[23] = 1;
        ip[39] = 2;
        ip[40] = 6;
        ip[48..52].copy_from_slice(&[0x12, 0x34, 0xab, 0xcd]);
        frame.truncate(22);
        frame.extend(&ip);
        let ips = ["::1".parse().unwrap()];
        assert_eq!(matched(&frame, true, &ips, ALL), Some(2));
        assert_eq!(
            matched(
                &ip,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Any,
                    port: Some(0xabcd)
                }
            ),
            Some(2)
        );
        assert_eq!(
            matched(
                &ip,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Tcp,
                    port: Some(0x1234)
                }
            ),
            Some(2)
        );
        ip[40] = 58;
        assert_eq!(
            matched(
                &ip,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Icmp,
                    ..ALL
                }
            ),
            Some(2)
        );
        assert_eq!(
            matched(
                &ip,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Any,
                    port: Some(0xabcd)
                }
            ),
            None
        );
        ip[6] = 44;
        ip[40] = 17;
        ip[43] = 8;
        assert_eq!(
            matched(
                &ip,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Udp,
                    ..ALL
                }
            ),
            Some(2)
        );
        assert_eq!(
            matched(
                &ip,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Udp,
                    port: Some(0x1234)
                }
            ),
            None
        );
        for n in 0..ip.len() {
            assert!(matched(&ip[..n], false, &ips, ALL).is_some());
        }
    }
    #[test]
    fn two_interfaces_keep_correct_flags_lengths_and_filter_counters() {
        let nic = |label: &str, layer| Interface {
            id: label.into(),
            label: label.into(),
            index: 1,
            addresses: vec!["127.0.0.1".parse().unwrap()],
            layer,
        };
        let interfaces = [
            nic("loop", DataLink::NULL),
            nic("ethernet", DataLink::ETHERNET),
        ];
        let link = Link::new("fixture", false);
        let mut w = encoder(&interfaces).unwrap();
        link.received("capture", w.get_ref());
        w.get_mut().clear();
        let w = Mutex::new(w);
        let mut packet = vec![
            2, 0, 0, 0, 0x45, 0, 0, 30, 0, 0, 0, 0, 64, 17, 0, 0, 127, 0, 0, 1, 127, 0, 0, 1, 0x17,
            0x70, 0x23, 0x29, 0, 10, 0, 0, 0xa5, 0x5a,
        ];
        for rule in [
            Filter {
                protocol: Protocol::Udp,
                port: Some(9000),
            },
            ALL,
        ] {
            deliver(
                &link,
                &w,
                &interfaces[0],
                0,
                rule,
                Packet {
                    bytes: &packet,
                    original: 34,
                    direction: None,
                    time: Duration::from_nanos(777),
                },
            )
            .unwrap();
        }
        packet.splice(..4, [0u8; 12].into_iter().chain([8, 0]));
        deliver(
            &link,
            &w,
            &interfaces[1],
            1,
            ALL,
            Packet {
                bytes: &packet,
                original: 48,
                direction: Some(2),
                time: Duration::from_nanos(888),
            },
        )
        .unwrap();
        let got = link.read();
        assert_eq!(got["captureStats"], json!({"observed":3,"filtered":1}));
        let bytes = got["items"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|item| STANDARD.decode(item["data"].as_str().unwrap()).unwrap())
            .collect::<Vec<_>>();
        let mut reader = pcap_file::pcapng::PcapNgReader::new(&bytes[..]).unwrap();
        for iface in &interfaces {
            let pcap_file::pcapng::Block::InterfaceDescription(idb) =
                reader.next_block().unwrap().unwrap()
            else {
                panic!("missing interface")
            };
            assert_eq!(idb.linktype, iface.layer);
        }
        for (index, time, len) in [(0, 777, 34), (1, 888, 48)] {
            let pcap_file::pcapng::Block::EnhancedPacket(block) =
                reader.next_block().unwrap().unwrap()
            else {
                panic!("missing packet")
            };
            assert_eq!(block.interface_id, index);
            assert_eq!(block.timestamp.as_nanos(), time);
            assert_eq!(block.original_len, len);
            let expected = if index == 0 { 0 } else { 2 };
            assert!(
                matches!(block.options.first(),Some(EnhancedPacketOption::Flags(d)) if *d==expected)
            );
            assert!(block.data.ends_with(&[0xa5, 0x5a]));
        }
        assert!(reader.next_block().is_none());
    }
    #[test]
    fn native_filter_and_pcapng_stream() {
        let mut packet = vec![
            0x45, 0, 0, 30, 0, 0, 0, 0, 64, 17, 0, 0, 192, 0, 2, 1, 192, 0, 2, 2, 0x17, 0x70, 0x23,
            0x28, 0, 10, 0, 0, 0xa5, 0x5a,
        ];
        let ips = [IpAddr::from([192, 0, 2, 2])];
        assert_eq!(
            matched(
                &packet,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Udp,
                    port: Some(9000)
                }
            ),
            Some(1)
        );
        assert_eq!(
            matched(
                &packet,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Udp,
                    port: Some(6000)
                }
            ),
            Some(1)
        );
        assert_eq!(
            matched(
                &packet,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Udp,
                    port: Some(8999)
                }
            ),
            None
        );
        assert_eq!(
            matched(
                &packet,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Tcp,
                    port: Some(9000)
                }
            ),
            None
        );
        for n in 0..packet.len() {
            assert_eq!(
                matched(
                    &packet[..n],
                    false,
                    &ips,
                    Filter {
                        protocol: Protocol::Udp,
                        port: Some(9000)
                    }
                ),
                None
            );
        }
        let mut vlan = vec![0u8; 12];
        vlan.extend([0x81, 0, 0, 2, 8, 0]);
        vlan.extend(&packet);
        assert_eq!(
            matched(
                &vlan,
                true,
                &ips,
                Filter {
                    protocol: Protocol::Udp,
                    port: Some(9000)
                }
            ),
            Some(1)
        );
        packet[7] = 1;
        assert_eq!(
            matched(
                &packet,
                false,
                &ips,
                Filter {
                    protocol: Protocol::Udp,
                    port: Some(9000)
                }
            ),
            None
        );
        packet[7] = 0;
        let iface = Interface {
            id: "builtin:1".into(),
            index: 1,
            addresses: ips.to_vec(),
            label: "Atlas".into(),
            layer: DataLink::IPV4,
        };
        let mut output = encoder(&[iface]).unwrap();
        let stamp = Duration::new(1789557198, 123456789);
        let bytes = encode(&mut output, 0, &packet, packet.len() as u32, 1, stamp).unwrap();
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
        let filter = Filter::from_options(&options).unwrap();
        assert!(start(&Link::new("qa", false), options, filter).is_err());
    }
}
