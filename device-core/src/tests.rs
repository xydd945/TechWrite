use super::*;
fn open(h: &Devices, name: &str, options: Value) -> Value {
    h.request(json!({"session":name,"op":"open","options":options}))
        .unwrap()
}
fn send(h: &Devices, name: &str, bytes: &[u8], peer: &str) -> Value {
    let answer = h
        .request(json!({"op":"send","session":name,"data":STANDARD.encode(bytes),"peer":peer}))
        .unwrap();
    assert_eq!(answer["kind"], "tx");
    answer
}
fn receive(h: &Devices, name: &str, bytes: &[u8]) -> String {
    let mut got = vec![];
    let mut peer = None;
    let now = std::time::Instant::now();
    while now.elapsed() < Duration::from_secs(3) {
        let value = h.request(json!({"op":"read","session":name})).unwrap();
        assert!(value["error"].is_null());
        for r in value["items"].as_array().unwrap() {
            if r["kind"] != "rx" {
                continue;
            }
            let stamp = r["time"].as_str().unwrap().parse::<u64>().unwrap();
            assert!(stamp > 0);
            got.extend(STANDARD.decode(r["data"].as_str().unwrap()).unwrap());
            peer = Some(r["peer"].as_str().unwrap().to_string());
        }
        if peer.is_some() && got.len() >= bytes.len() {
            break;
        }
        thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(got, bytes);
    peer.unwrap()
}
#[test]
fn udp() {
    let h = Devices::default();
    let a = open(&h, "a", json!({"kind":"udp","bind":"127.0.0.1:0"}));
    let b = open(
        &h,
        "b",
        json!({"kind":"udp","bind":"127.0.0.1:0","target":a["local"]}),
    );
    send(&h, "b", &[0, 5, 0, 255], "");
    let reply = receive(&h, "a", &[0, 5, 0, 255]);
    assert_eq!(b["local"], reply);
    send(&h, "a", &[], &reply);
    receive(&h, "b", &[]);
    h.clear();
    assert!(h.request(json!({"op":"read","session":"a"})).is_err());
}
#[test]
fn tcp_pair() {
    let h = Devices::default();
    let srv = open(&h, "service", json!({"kind":"server","bind":"127.0.0.1:0"}));
    let first = open(&h, "send1", json!({"kind":"client","target":srv["local"]}));
    let second = open(&h, "send2", json!({"kind":"client","target":srv["local"]}));
    let data = vec![239u8; 131072];
    send(&h, "send1", &data, "");
    assert_eq!(first["local"], receive(&h, "service", &data));
    send(&h, "send2", &[1, 2, 3], "");
    let peer = receive(&h, "service", &[1, 2, 3]);
    assert_eq!(second["local"], peer);
    assert!(h
        .request(json!({"op":"send","session":"service","data":"AQI="}))
        .is_err());
    send(&h, "service", &[9], &peer);
    receive(&h, "send2", &[9]);
    h.clear();
}
#[test]
fn independent_devices() {
    let h = Devices::default();
    open(&h, "A", json!({"kind":"loop"}));
    open(&h, "B", json!({"kind":"loop"}));
    send(&h, "A", &[0, 255, 254], "");
    send(&h, "B", &[19], "");
    receive(&h, "B", &[19]);
    receive(&h, "A", &[0, 255, 254]);
    // Request reads register 0.
    let data = STANDARD.encode([1, 3, 0, 0, 0, 1, 0x84, 0x0a]);
    let push = |f| {
        h.request(json!({"op":"send","session":"B","data":data,"fault":f}))
            .unwrap()
    };
    push("ok");
    receive(&h, "B", &[1, 3, 2, 0, 0, 0xb8, 0x44]);
    push("crc");
    receive(&h, "B", &[1, 3, 2, 0, 0, 0xb8, 0x45]);
    push("timeout");
    assert_eq!(
        h.request(json!({"op":"read","session":"B"})).unwrap()["items"],
        json!([])
    );
}
#[test]
fn no_device_fallback() {
    let h = Devices::default();
    let options = [
        json!({"kind":"serial","port":"not-a-device","baud":115200}),
        json!({"kind":"capture","interfaces":["lo"],"capturePort":7000}),
        json!({"kind":"client","target":"0.0.0.0:0"}),
        json!({"kind":"other"}),
    ];
    for spec in options {
        assert!(h
            .request(json!({"op":"open","session":"invalid","options":spec}))
            .is_err());
    }
    assert!(h.sessions.lock().unwrap().is_empty());
}
#[test]
fn close_unblocks_pressure() {
    let link = Link::new("test", false);
    let sender = link.clone();
    let handle = thread::spawn(move || {
        sender.push(Value::Null, QUEUE);
        sender.push(Value::Null, 1);
    });
    link.close();
    handle.join().unwrap();
}
