//! Serializable local / remote device sessions. No shell and no network
//! activity at startup. Each connection is explicitly opened and owned by the
//! caller, and readers survive view changes and UI pauses.
mod capture;
#[cfg(any(windows, target_os = "linux"))]
mod pcap;
mod pcie;
mod serial;
mod sockets;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    io::{Read, Write},
    net::{SocketAddr, TcpStream, UdpSocket},
    process::Child,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

type Result<T> = std::result::Result<T, String>;
const QUEUE: usize = 8 * 1024 * 1024;
const POLL: usize = 384 * 1024;
const TIMEOUT: Duration = Duration::from_millis(100);
const WRITE_TIMEOUT: Duration = Duration::from_secs(3);

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn now() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
        .to_string()
}
fn background(name: &str, run: impl FnOnce() + Send + 'static) -> Result<()> {
    thread::Builder::new()
        .name(format!("dw-{name}"))
        .spawn(run)
        .map(|_| ())
        .map_err(err)
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Options {
    kind: String,
    bind: String,
    target: String,
    port: String,
    baud: u32,
    data_bits: u8,
    stop_bits: u8,
    parity: String,
    flow: String,
    interfaces: Vec<String>,
    capture_port: u16,
    capture_protocol: String,
    capture_all_ports: bool,
    consent: bool,
    device: String,
    block_bytes: usize,
}

enum Output {
    Unsupported,
    Serial(Box<dyn serialport::SerialPort>),
    Tcp(TcpStream),
    Udp(UdpSocket, Option<SocketAddr>),
    Simulated(serial::Emulator),
}
#[derive(Default)]
struct Queue {
    bytes: usize,
    pending: VecDeque<(Value, usize)>,
    error: Option<String>,
    closed: bool,
}

struct Link {
    owner: String,
    stop: AtomicBool,
    queue: Mutex<Queue>,
    space: Condvar,
    output: Mutex<Output>,
    clients: Mutex<BTreeMap<String, TcpStream>>,
    capture: Mutex<Option<Child>>,
    // Native capture only. Do not report external BPF rejects as zero.
    observed: AtomicU64,
    filtered: AtomicU64,
    server: bool,
}
impl Link {
    fn new(owner: &str, server: bool) -> Arc<Self> {
        Arc::new(Link {
            owner: owner.into(),
            stop: false.into(),
            queue: Mutex::default(),
            space: Condvar::new(),
            output: Mutex::new(Output::Unsupported),
            clients: Mutex::default(),
            capture: Mutex::default(),
            observed: AtomicU64::new(0),
            filtered: AtomicU64::new(0),
            server,
        })
    }
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }
    fn end(&self, message: Option<String>) {
        let mut queue = self.queue.lock().unwrap();
        queue.closed = true;
        if !self.stopped() {
            queue.error = message;
        }
    }
    // Backpressure is applied to the transport, never to the UI. No ring
    // overwrite of unconsumed bytes. Closing a session wakes blocked readers.
    fn push(&self, item: Value, size: usize) {
        let mut q = self.queue.lock().unwrap();
        while q.bytes >= QUEUE && !self.stopped() {
            q = self.space.wait(q).unwrap();
        }
        if self.stopped() {
            return;
        }
        let n = size + 128;
        q.bytes += n;
        q.pending.push_back((item, n));
    }
    fn received(&self, peer: &str, data: &[u8]) {
        self.push(
            json!({"time":now(),"kind":"rx","peer":peer,"data":STANDARD.encode(data)}),
            data.len(),
        );
    }
    fn status(&self, peer: &str, kind: &str, message: &str) {
        self.push(
            json!({"time":now(),"kind":kind,"peer":peer,"message":message}),
            message.len(),
        );
    }
    fn close(&self) {
        self.stop.store(true, Ordering::Release);
        self.end(None);
        self.space.notify_all();
        if let Some(mut child) = self.capture.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *self.output.lock().unwrap() = Output::Unsupported;
        self.clients.lock().unwrap().clear();
    }
    fn read(&self) -> Value {
        let mut q = self.queue.lock().unwrap();
        let mut items = Vec::new();
        let mut n = 0;
        while n < POLL && items.len() < 512 {
            let Some((item, size)) = q.pending.pop_front() else {
                break;
            };
            items.push(item);
            q.bytes -= size;
            n += size;
        }
        let mut reply = json!({"items":items,"closed":q.closed&&q.pending.is_empty(),"error":q.error,"pending":q.bytes});
        drop(q);
        self.space.notify_all();
        let filtered = self.filtered.load(Ordering::Relaxed);
        let observed = self.observed.load(Ordering::Relaxed);
        if observed != 0 {
            reply["captureStats"] = json!({"observed":observed,"filtered":filtered});
        }
        if self.server {
            let clients = self.clients.lock().unwrap();
            reply["peers"] = json!(clients.keys().collect::<Vec<_>>());
        }
        reply
    }
    fn send(&self, request: &Value) -> Result<Value> {
        if self.stopped() || self.queue.lock().unwrap().closed {
            return Err("会话已断开".into());
        }
        let data = request["data"].as_str().ok_or("缺少待发送数据")?;
        if data.len() > 2 * 1024 * 1024 {
            return Err("请将字节流分块发送".into());
        }
        let bytes = STANDARD.decode(data).map_err(err)?;
        let mut peer = request["peer"].as_str().unwrap_or_default().to_owned();
        let stamp = now();
        if self.server {
            let mut clients = self.clients.lock().unwrap();
            if peer.is_empty() && clients.len() == 1 {
                peer = clients.keys().next().unwrap().clone();
            }
            clients
                .get_mut(&peer)
                .ok_or("请选择已连接的 TCP 客户端")?
                .write_all(&bytes)
                .map_err(err)?;
        } else {
            let mut output = self.output.lock().unwrap();
            match &mut *output {
                Output::Serial(port) => port.write_all(&bytes).map_err(err)?,
                Output::Tcp(socket) => socket.write_all(&bytes).map_err(err)?,
                Output::Udp(socket, default) => {
                    let target = if peer.is_empty() {
                        default.ok_or("请指定 UDP 目标 IP 和端口")?
                    } else {
                        sockets::address(&peer, true)?
                    };
                    let n = sockets::send_udp(socket, &bytes, target).map_err(err)?;
                    if n != bytes.len() {
                        return Err("未发送整个 UDP 数据报".into());
                    }
                    peer = target.to_string();
                }
                Output::Simulated(state) => {
                    if let Some(reply) =
                        state.respond(&bytes, request["fault"].as_str().unwrap_or(""))?
                    {
                        self.received(&self.owner, &reply);
                    }
                }
                Output::Unsupported => return Err("当前设备不提供发送能力".into()),
            }
        }
        Ok(json!({"kind":"tx","data":data,"time":stamp,"peer":peer}))
    }
    fn read_stream(&self, mut reader: impl Read, peer: &str, serial: bool) -> Option<String> {
        let mut buffer = [0u8; 32768];
        while !self.stopped() {
            match reader.read(&mut buffer) {
                Ok(0) if serial => {
                    thread::sleep(Duration::from_millis(2));
                }
                Ok(0) => break,
                Ok(n) => self.received(peer, &buffer[..n]),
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
                Err(e) => return Some(e.to_string()),
            }
        }
        None
    }
}

#[derive(Default)]
pub struct Devices {
    sessions: Mutex<HashMap<String, Arc<Link>>>,
}
impl Devices {
    fn session(&self, key: &str) -> Result<Arc<Link>> {
        self.sessions
            .lock()
            .unwrap()
            .get(key)
            .cloned()
            .ok_or_else(|| "设备会话已释放".to_owned())
    }
    pub fn clear(&self) {
        for link in std::mem::take(&mut *self.sessions.lock().unwrap()).into_values() {
            link.close();
        }
    }
    fn open(&self, key: &str, options: Options) -> Result<Value> {
        if key.is_empty()
            || key.len() > 100
            || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err("无效的设备会话".into());
        }
        let link = Link::new(key, options.kind == "server");
        {
            let mut sessions = self.sessions.lock().unwrap();
            if sessions.contains_key(key) {
                return Err("设备会话已经存在".into());
            }
            sessions.insert(key.into(), link.clone());
        }
        let opened = match options.kind.as_str() {
            "client" | "server" | "udp" => sockets::open(&link, options),
            "serial" | "loop" => serial::open(&link, options),
            "capture" => capture::open(&link, options),
            "pcie" => pcie::open(&link, options),
            _ => Err("未知设备类型".into()),
        };
        if opened.is_err() || link.stopped() {
            let mut all = self.sessions.lock().unwrap();
            if all.get(key).is_some_and(|s| Arc::ptr_eq(s, &link)) {
                all.remove(key);
            }
            drop(all);
            link.close();
            if let Err(e) = opened {
                return Err(e);
            }
            return Err("设备连接已取消".into());
        }
        opened
    }
    pub fn request(&self, data: Value) -> Result<Value> {
        let key = data["session"].as_str().unwrap_or_default().to_owned();
        match data["op"].as_str().unwrap_or_default() {
            "features" => Ok(
                json!({"version":1,"kinds":["client","server","udp","serial","loop","pcie"],"capture":cfg!(any(windows,target_os="linux"))||capture::driver().is_some()}),
            ),
            "ports" => serial::ports(),
            "pcieDevices" => pcie::catalog(),
            "interfaces" => sockets::interfaces(),
            "captureInterfaces" => capture::interfaces(),
            "open" => self.open(
                &key,
                serde_json::from_value(data["options"].clone()).map_err(err)?,
            ),
            "read" => Ok(self.session(&key)?.read()),
            "send" => self.session(&key)?.send(&data),
            "close" => {
                if let Some(link) = self.sessions.lock().unwrap().remove(&key) {
                    link.close();
                }
                Ok(Value::Null)
            }
            _ => Err("不支持的设备操作".into()),
        }
    }
}
impl Drop for Devices {
    fn drop(&mut self) {
        self.clear();
    }
}
#[cfg(test)]
mod tests;
