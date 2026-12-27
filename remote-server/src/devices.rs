//! A slow port or connect must not delay terminal, file or trace traffic.
use crate::wire::Output;
use remote_proto::{Request, RpcError};
use std::sync::{
    mpsc::{sync_channel, SyncSender},
    Arc,
};
type Task = (Request, Output);
pub struct Service {
    devices: Arc<dw_devices::Devices>,
    control: SyncSender<Task>,
    transfer: SyncSender<Task>,
}
fn queue(devices: Arc<dw_devices::Devices>, name: &str) -> Result<SyncSender<Task>, String> {
    let (tx, rx) = sync_channel::<Task>(32);
    std::thread::Builder::new()
        .name(name.to_string())
        .spawn(move || {
            while let Ok((r, out)) = rx.recv() {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    devices.request(r.params)
                }))
                .unwrap_or_else(|_| Err("设备服务错误".into()));
                match result {
                    Ok(data) => out.respond(&r.id, &data),
                    Err(e) => out.error(&r.id, RpcError::internal(e)),
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(tx)
}
impl Service {
    pub fn start() -> Result<Self, String> {
        let devices = Arc::new(dw_devices::Devices::default());
        let control = queue(devices.clone(), "device-control")?;
        let transfer = queue(devices.clone(), "device-read")?;
        Ok(Self {
            devices,
            control,
            transfer,
        })
    }
    pub fn submit(&self, r: Request, output: Output) {
        let q = if r.params["op"] == "read" {
            &self.transfer
        } else {
            &self.control
        };
        if let Err(e) = q.try_send((r, output)) {
            use std::sync::mpsc::TrySendError::{Disconnected, Full};
            let (req, out) = match e {
                Full(task) | Disconnected(task) => task,
            };
            out.error(
                &req.id,
                RpcError::internal("设备服务繁忙，请稍后重试".to_string()),
            );
        }
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        self.devices.clear();
    }
}
