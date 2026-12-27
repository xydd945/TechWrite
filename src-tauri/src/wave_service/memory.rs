//! Memory snapshots remain tied to the owning file and edit version.
//! Only cells requested by the momentary viewport cross the UI boundary.
use super::{owner, Waves, Work, MIB};
use dw_wave::{
    memory::{address, MemoryImage, WritePort},
    Tick, CANCELLED,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    sync::{atomic::Ordering, Arc},
    time::Instant,
};
use tauri::{ipc::JavaScriptChannelId, State, WebviewWindow};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    task: String,
    version: String,
    revision: u64,
    operation: String,
    memory_mib: Option<u32>,
    port: Option<WritePort>,
    id: Option<String>,
    keys: Option<Vec<String>>,
    time: Option<String>,
    previous: Option<String>,
    value: Option<String>,
    from: Option<String>,
    to: Option<String>,
    events: Option<JavaScriptChannelId>,
}
fn tick(raw: &str) -> Result<Tick, String> {
    Ok(Tick(raw.parse().map_err(|_| "时刻无效")?))
}
#[tauri::command]
pub async fn trace_memory(
    window: WebviewWindow,
    waves: State<'_, Waves>,
    session: String,
    query: Query,
) -> Result<Value, String> {
    owner(&window)?;
    let slot = waves.get(&session)?;
    let key = query
        .id
        .as_ref()
        .map(|s| Uuid::parse_str(s))
        .transpose()
        .map_err(|_| "存储器标识无效")?;
    if query.operation == "drop" {
        let removed = slot
            .images
            .lock()
            .map_err(|e| e.to_string())?
            .remove(&key.ok_or("未选择存储器")?);
        if let Some(image) = removed {
            tauri::async_runtime::spawn_blocking(move || drop(image));
        }
        return Ok(Value::Null);
    }
    let trace = slot.source(&query.version)?.clone();
    let work = Work::register(slot.clone(), &query.task)?;
    let channel: Option<tauri::ipc::Channel<String>> = query
        .events
        .map(|ch| ch.channel_on(window.as_ref().clone()));
    let permit = waves
        .background
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move||{
        let _permit=permit;
        let stop=||work.interrupted()||trace.revision()!=query.revision;
        if stop(){return Err(CANCELLED.to_owned());}
        let answer=match query.operation.as_str(){
            "build"=>{
                let mut last=Instant::now();
                let budget=query.memory_mib.unwrap_or(128).min(1024) as usize*MIB as usize;
                let port=query.port.ok_or("缺少写端口绑定")?;
                let started=Instant::now();
                let image=MemoryImage::build(&trace,port,budget,&stop,|at|{
                    if last.elapsed().as_millis()>=105{
                        last=Instant::now();
                        if let Some(ch)=&channel{if ch.send(at.0.to_string()).is_err(){work.cancel.store(true,Ordering::Release);}}
                    }
                })?;
                if stop(){return Err(CANCELLED.to_owned());}
                let result=json!({"id":work.key.to_string(),"info":image.info,"elapsed":started.elapsed().as_millis()});
                let mut map=slot.images.lock().map_err(|e|e.to_string())?;
                // A newly opened view may replace an existing image. Limit
                // this overlap even if a client fails to release old views.
                if map.len()>=3{return Err("请先释放未使用的内存视图".to_owned());}
                map.insert(work.key,Arc::new(image));
                return Ok(result);
            }
            "find"=>{
                let image=slot.images.lock().map_err(|e|e.to_string())?.get(&key.ok_or("未选择存储器")?).cloned().ok_or("内存视图已关闭")?;
                let found=image.find(&trace,address(&query.from.ok_or("缺少起点")?)?,address(&query.to.ok_or("缺少终点")?)?,
                    tick(&query.time.ok_or("缺少时刻")?)?,&query.value.ok_or("缺少数据值")?,&stop)?;
                json!(found.map(|a|a.to_string()))
            }
            "read"=>{
                let image=slot.images.lock().map_err(|e|e.to_string())?.get(&key.ok_or("未选择存储器")?).cloned().ok_or("内存视图已关闭")?;
                let keys=query.keys.ok_or("未指定地址")?;
                if keys.len()>4096||keys.len()*image.info.width as usize>4<<20{return Err("请分批读取内存".to_owned());}
                let values=keys.iter().map(|s|address(s)).collect::<Result<Vec<_>,_>>()?;
                let at=tick(&query.time.ok_or("未提供时间刻度")?)?;
                let current=image.read(&trace,&values,at,&stop)?;
                let prior=query.previous.map(|v|image.read(&trace,&values,tick(&v)?,&stop)).transpose()?;
                json!({"current":current,"prior":prior})
            },
            _=>return Err("未知内存操作".to_owned()),
        };
        if stop(){return Err(CANCELLED.to_owned());}
        Ok(answer)
    }).await.map_err(|e|format!("内存分析中断 {e}"))?
}
