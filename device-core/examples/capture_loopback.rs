//! PID 1 test fixture for an isolated Linux initramfs. No NIC, host mount,
//! external connection, port-forwarding or persistent device is required.
#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("This fixture runs in a dedicated Linux guest.");
}

#[cfg(target_os = "linux")]
fn main() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use dw_devices::Devices;
    use serde_json::json;
    use std::{
        io::{Read, Write},
        net::{TcpListener, TcpStream, UdpSocket},
        thread,
        time::{Duration, Instant},
    };

    if std::process::id() != 1 || std::env::var("DW_PACKET_LAB").as_deref() != Ok("isolated") {
        eprintln!("Only run in a disposable, offline initramfs as PID 1.");
        return;
    }
    let setup = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::DGRAM, None).unwrap();
    let mut req: libc::ifreq = unsafe { std::mem::zeroed() };
    use std::os::fd::AsRawFd;
    req.ifr_name[0] = b'l' as _;
    req.ifr_name[1] = b'o' as _;
    // SAFETY: enumerate the guest's interfaces through the sentinel. Abort
    // before changing any flags unless there is exactly one loopback device.
    unsafe {
        let devices = libc::if_nameindex();
        assert!(!devices.is_null());
        let isolated = (*devices).if_index != 0
            && std::ffi::CStr::from_ptr((*devices).if_name).to_bytes() == b"lo"
            && (*devices.add(1)).if_index == 0;
        libc::if_freenameindex(devices);
        assert!(isolated);
        assert_eq!(
            libc::ioctl(setup.as_raw_fd(), libc::SIOCGIFFLAGS as _, &mut req),
            0
        );
        req.ifr_ifru.ifru_flags |= libc::IFF_UP as i16;
        assert_eq!(
            libc::ioctl(setup.as_raw_fd(), libc::SIOCSIFFLAGS as _, &req),
            0
        );
    }

    drop(setup);
    let nic = UdpSocket::bind("127.0.0.1:0").unwrap();
    let hub = Devices::default();
    let catalog = hub.request(json!({"op":"captureInterfaces"})).unwrap();
    let id = catalog["interfaces"][0][0].as_str().unwrap();
    assert!(id.starts_with("builtin:") && id.ends_with(":lo"));
    let udp = UdpSocket::bind("127.0.0.1:0").unwrap();
    let udp_addr = udp.local_addr().unwrap();
    let tcp = TcpListener::bind("127.0.0.1:0").unwrap();
    let tcp_addr = tcp.local_addr().unwrap();
    for (key, proto, port) in [
        ("all", "all", 0),
        ("target", "udp", udp_addr.port()),
        ("http", "tcp", tcp_addr.port()),
        ("miss", "udp", 9000),
    ] {
        hub.request(json!({"op":"open","session":key,"options":{"kind":"capture","captureProtocol":proto,"capturePort":port,"captureAllPorts":port==0,"interfaces":[id],"consent":true}})).unwrap();
    }
    let nonce = b"DW-TEST-PACKET";
    assert_ne!(udp_addr.port(), 9000);
    nic.send_to(nonce, udp_addr).unwrap();
    let mut bytes = [0u8; 14];
    udp.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
    assert_eq!(udp.recv(&mut bytes).unwrap(), nonce.len());
    assert_eq!(&bytes, nonce);
    let mut tx = TcpStream::connect(tcp_addr).unwrap();
    let mut rx = tcp.accept().unwrap().0;
    tx.write_all(b"DW-TCP-PAYLOAD").unwrap();
    rx.read_exact(&mut bytes).unwrap();
    assert_eq!(&bytes, b"DW-TCP-PAYLOAD");
    drop(tx);
    drop(rx);
    for (key, want_udp, want_tcp) in [
        ("all", true, true),
        ("target", true, false),
        ("http", false, true),
        ("miss", false, false),
    ] {
        let deadline = Instant::now() + Duration::from_secs(3);
        let mut stream = vec![];
        let (observed, filtered) = loop {
            let response = hub.request(json!({"op":"read","session":key})).unwrap();
            assert_eq!(response["closed"], false);
            for row in response["items"].as_array().unwrap() {
                stream.extend(STANDARD.decode(row["data"].as_str().unwrap()).unwrap());
            }
            let stats = &response["captureStats"];
            let observed = stats["observed"].as_u64().unwrap_or(0);
            if observed > 0
                && response["pending"] == 0
                && response["items"].as_array().unwrap().is_empty()
            {
                break (observed, stats["filtered"].as_u64().unwrap());
            }
            assert!(Instant::now() < deadline, "no {key} frames");
            thread::sleep(Duration::from_millis(30));
        };
        hub.request(json!({"op":"close","session":key})).unwrap();
        let mut reader = pcap_file::pcapng::PcapNgReader::new(&stream[..]).unwrap();
        let (mut udp_seen, mut tcp_seen, mut packets) = (false, false, 0);
        let (mut rx, mut tx) = (0, 0);
        while let Some(block) = reader.next_block() {
            if let pcap_file::pcapng::Block::EnhancedPacket(p) = block.unwrap() {
                packets += 1;
                for opt in p.options {
                    if let pcap_file::pcapng::blocks::enhanced_packet::EnhancedPacketOption::Flags(
                        d,
                    ) = opt
                    {
                        match d & 3 {
                            1 => rx += 1,
                            2 => tx += 1,
                            _ => panic!("missing loopback direction"),
                        }
                    }
                }
                udp_seen |= p.data.ends_with(nonce);
                tcp_seen |= p.data.ends_with(b"DW-TCP-PAYLOAD");
            }
        }
        assert_eq!((udp_seen, tcp_seen), (want_udp, want_tcp));
        assert_eq!(packets + filtered, observed);
        assert_eq!(rx + tx, packets);
        assert_eq!(rx, tx);
        println!("DW_RESULT {key} observed={observed} filtered={filtered} packets={packets} rx={rx} tx={tx}");
        if key == "all" {
            println!("DW_PACKETS {}", STANDARD.encode(stream));
        }
    }
    println!(
        "DW_CAPTURE_PASS udp={} tcp={}",
        udp_addr.port(),
        tcp_addr.port()
    );
}
