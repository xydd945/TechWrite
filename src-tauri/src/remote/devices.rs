//! Local connections and already-authenticated workspace connections share
//! the same device protocol. No arbitrary commands, port paths or shell input.
use super::{session_for, RemoteState};
use serde_json::Value;
use std::{sync::Arc, time::Duration};
use tauri::{State, WebviewWindow};

#[tauri::command]
pub async fn device_request(
    window: WebviewWindow,
    devices: State<'_, Arc<dw_devices::Devices>>,
    remote: State<'_, RemoteState>,
    session_id: Option<String>,
    payload: Value,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("设备操作只能从工作台发起".to_string());
    }
    if let Some(id) = session_id {
        let session = session_for(&remote, &id).await?;
        session
            .rpc()
            .request(
                remote_proto::METHOD_DEVICE,
                payload,
                Duration::from_secs(12),
            )
            .await
    } else {
        let local = devices.inner().clone();
        tauri::async_runtime::spawn_blocking(move || local.request(payload))
            .await
            .map_err(|e| e.to_string())?
    }
}
