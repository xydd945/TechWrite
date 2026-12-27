use super::*;
use serialport::{DataBits, FlowControl, Parity, SerialPortType, StopBits};
pub(super) fn ports() -> Result<Value> {
    Ok(Value::Array(serialport::available_ports().map_err(err)?.into_iter().map(|port|{
        let mut item=json!({"port":port.port_name});
        if let SerialPortType::UsbPort(u)=port.port_type{
            item["usb"]=json!({"vendor":u.vid,"product":u.pid,"name":u.product,"manufacturer":u.manufacturer});
        }
        item
    }).collect()))
}
pub(super) fn open(link: &Arc<Link>, opt: Options) -> Result<Value> {
    if opt.kind == "loop" {
        *link.output.lock().unwrap() = Output::Simulated(Emulator::default());
        return Ok(json!({"kind":"loop","virtual":true,"port":"Loopback"}));
    }
    if opt.baud == 0 {
        return Err("请输入实际波特率".into());
    }
    let found = serialport::available_ports()
        .map_err(err)?
        .into_iter()
        .find(|p| p.port_name == opt.port)
        .ok_or("串口已离线，请刷新设备")?;
    let bits = match opt.data_bits {
        5 => DataBits::Five,
        6 => DataBits::Six,
        7 => DataBits::Seven,
        8 => DataBits::Eight,
        _ => return Err("数据位应为 5 至 8".into()),
    };
    let stop = match opt.stop_bits {
        1 => StopBits::One,
        2 => StopBits::Two,
        _ => return Err("停止位应为 1 或 2".into()),
    };
    let parity = match opt.parity.as_str() {
        "none" => Parity::None,
        "even" => Parity::Even,
        "odd" => Parity::Odd,
        _ => return Err("校验位无效".into()),
    };
    let flow = match opt.flow.as_str() {
        "none" => FlowControl::None,
        "hardware" => FlowControl::Hardware,
        "software" => FlowControl::Software,
        _ => return Err("流控类型无效".into()),
    };
    let port = serialport::new(found.port_name.clone(), opt.baud)
        .data_bits(bits)
        .stop_bits(stop)
        .parity(parity)
        .flow_control(flow)
        .timeout(TIMEOUT)
        .preserve_dtr_on_open()
        .open()
        .map_err(err)?;
    let worker = link.clone();
    let write = port.try_clone().map_err(err)?;
    *link.output.lock().unwrap() = Output::Serial(write);
    background("serial", move || {
        let error = worker.read_stream(port, &opt.port, true);
        worker.end(error);
    })?;
    Ok(json!({"kind":"serial","port":found.port_name,"baud":opt.baud}))
}

fn crc(bytes: &[u8]) -> u16 {
    let mut value = 0xffffu16;
    for b in bytes {
        value ^= *b as u16;
        for _ in 0..8 {
            value = if value & 1 != 0 {
                (value >> 1) ^ 0xa001
            } else {
                value >> 1
            };
        }
    }
    value
}
#[derive(Default)]
pub(super) struct Emulator {
    words: BTreeMap<u16, u16>,
}
impl Emulator {
    // A deterministic two-function Modbus RTU fixture. Other bytes loop
    // back unchanged, preserving arbitrary binary input.
    pub(super) fn respond(&mut self, data: &[u8], fault: &str) -> Result<Option<Vec<u8>>> {
        if fault == "timeout" {
            return Ok(None);
        }
        if !matches!(fault, "" | "ok" | "crc") {
            return Err("未知的模拟响应".into());
        }
        let mut response = data.to_vec();
        if data.len() == 8 && crc(data) == 0 {
            let address = u16::from_be_bytes([data[2], data[3]]);
            let n = u16::from_be_bytes([data[4], data[5]]);
            match data[1] {
                3 => {
                    response = if !(1..=125).contains(&n) {
                        vec![data[0], 0x83, 3]
                    } else if address.checked_add(n - 1).is_none() {
                        vec![data[0], 0x83, 2]
                    } else {
                        let mut result = vec![data[0], 3, (2 * n) as u8];
                        for i in 0..n {
                            result.extend(
                                self.words
                                    .get(&(address + i))
                                    .copied()
                                    .unwrap_or(address + i)
                                    .to_be_bytes(),
                            );
                        }
                        result
                    };
                    response.extend(crc(&response).to_le_bytes());
                }
                6 => {
                    self.words.insert(address, n);
                }
                _ => {}
            }
        }
        if fault == "crc" {
            if let Some(last) = response.last_mut() {
                *last ^= 1;
            }
        }
        Ok(Some(response))
    }
}
