//! Opt-in Linux check. The caller creates and verifies a new, private scratch
//! directory and performs cleanup on either success or failure.
use super::*;
use remote_proto::{b64_decode, b64_encode, ServerInfo, METHOD_SERVER_INFO};
use serde_json::json;
use std::time::Instant;
const WAIT: Duration = Duration::from_secs(12);

fn millis(start: Instant) -> f64 {
    (start.elapsed().as_secs_f64() * 10000.).round() / 10.
}

pub(crate) async fn service_check(
    conn: &ssh::SshConn,
    root: &str,
    exe: &str,
) -> Result<Value, String> {
    let display = crate::xserver::TestDisplay::launch()?;
    let (port, grant) = display.binding();
    conn.allow_display(port, grant.clone());
    let bound = conn.forward_x11_tunnel().await?;
    if !(6000..=65535).contains(&bound) {
        return Err("display port".into());
    }
    let screen = format!("localhost:{}.0", bound - 6000);
    let server = server_start_command(exe, Some(&screen))?;
    // No interactive user startup or history. The child's home, working
    // directory, file test and X11 authority all belong to this run.
    let cmd=format!("umask 077; cd '{root}' && echo $$ > run.pid && exec /usr/bin/env -i HOME='{root}' TMPDIR='{root}' PATH=/usr/bin:/bin LANG=C.UTF-8 SHELL=/bin/sh HISTFILE=/dev/null {server}");
    let begin = Instant::now();
    let (channel, _) = conn.open_exec_channel_x11(&cmd, false).await?;
    channel
        .data_bytes(grant.session_key().to_vec())
        .await
        .map_err(|_| "display grant")?;
    let (client, outgoing) = RpcClient::new();
    let (sender, events) = mpsc::unbounded_channel();
    client.set_term_sink(Arc::new(move |event: TermEvent| {
        let _ = sender.send(event);
        None
    }));
    let hello = client.arm_hello();
    let io = spawn_channel_io(
        channel,
        client.clone(),
        outgoing,
        "temporary-check".into(),
        Arc::new(|_| {}),
    );
    let result=async {
        let hello=client.wait_hello(hello).await.map_err(|_|"server hello")?;
        if hello.home!=root||hello.platform!="linux"||hello.version!=SERVER_VERSION{return Err("unexpected home or version".to_string());}
        let ready=millis(begin);
        let info:ServerInfo=client.request(METHOD_SERVER_INFO,json!({}),WAIT).await.map_err(|_|"server/info")?;
        if info.protocol!=1{return Err("unexpected protocol".into());}
        let (write,read)=document(&client,root).await?;
        let traces=wave_check(&client,root).await?;
        let loopback=device_loopback(&client).await?;
        let (open,echo,display)=terminal(&client,events).await?;
        Ok(json!({"serverVersion":SERVER_VERSION,"helloMs":ready,"writeMs":write,"readMs":read,
            "waves":traces,"loopback":loopback,"ptyOpenMs":open,"ptyEchoMs":echo,"displayMs":display,"conflictPreserved":true,"isolatedHome":true}))
    }.await;
    let stopped=Instant::now();
    client.close();
    let done=io.finish(Duration::from_secs(4)).await;
    let mut report=result?;
    done?;
    report["shutdownMs"]=json!(millis(stopped));
    Ok(report)
}

async fn document(client: &RpcClient, root: &str) -> Result<(f64, Vec<f64>), String> {
    let path = format!("{root}/demo.md");
    let body = "# Test\n\n只读回显验证 · ADC_CLK\n";
    let start = Instant::now();
    let saved: FsWriteResult = client
        .request(
            METHOD_FS_WRITE,
            json!({"path":path,"content":b64_encode(body.as_bytes())}),
            WAIT,
        )
        .await
        .map_err(|_| "write")?;
    if saved.conflict || saved.size != body.len() as u64 {
        return Err("initial size".into());
    }
    let write = millis(start);
    let conflict: FsWriteResult = client
        .request(
            METHOD_FS_WRITE,
            json!({"path":path,"content":b64_encode(b"other"),"baseMtime":1,"baseSize":1}),
            WAIT,
        )
        .await
        .map_err(|_| "conflict")?;
    if !conflict.conflict {
        return Err("unexpected replace".into());
    }
    let mut read = Vec::new();
    for _ in 0..12 {
        let start = Instant::now();
        let answer: FsReadResult = client
            .request(METHOD_FS_READ, json!({"path":path}), WAIT)
            .await
            .map_err(|_| "read")?;
        if b64_decode(&answer.content).map_err(|_| "encoding")? != body.as_bytes() {
            return Err("read mismatch".into());
        }
        read.push(millis(start));
    }
    Ok((write, read))
}

async fn terminal(
    client: &RpcClient,
    mut events: mpsc::UnboundedReceiver<TermEvent>,
) -> Result<(f64, Vec<f64>, f64), String> {
    let start = Instant::now();
    let open: TermOpenResult = client
        .request(
            METHOD_TERM_OPEN,
            json!({"cols":120,"rows":32,"shell":"/bin/sh"}),
            WAIT,
        )
        .await
        .map_err(|_| "pty open")?;
    let id = open.term_id;
    let started = millis(start);
    client
        .request::<Empty>(
            METHOD_TERM_RESIZE,
            json!({"termId":id,"cols":140,"rows":40}),
            WAIT,
        )
        .await
        .map_err(|_| "pty resize")?;
    let mut echo = Vec::new();
    let mut query = 0.;
    for n in 0..=12 {
        // Literal replies do not occur contiguously in the input. A terminal
        // echo by itself cannot pass. Do not print or store a shell transcript.
        let cmd = if n == 12 {
            "test \"$PWD\" = \"$HOME\" && test -r \"$XAUTHORITY\" && xdpyinfo >/dev/null 2>&1 && printf '%s%s\\n' 'VERIFIED-' '12' || printf '%s%s\\n' 'FAILED-' '12'\r".to_string()
        } else {
            format!("printf '%s%s\\n' 'VERIFIED-' '{n:02}'\r")
        };
        let expected = format!("VERIFIED-{n:02}");
        let begin = Instant::now();
        client
            .request::<Empty>(
                METHOD_TERM_WRITE,
                json!({"termId":id,"data":b64_encode(cmd.as_bytes())}),
                WAIT,
            )
            .await
            .map_err(|_| "pty input")?;
        let deadline = tokio::time::Instant::now() + WAIT;
        let mut bytes = Vec::new();
        loop {
            let event = tokio::time::timeout_at(deadline, events.recv())
                .await
                .map_err(|_| "pty timeout")?
                .ok_or("pty channel")?;
            if event.term_id != id || event.kind != TermEventKind::Data {
                return Err("unexpected exit".into());
            }
            if let Some(data) = event.data {
                bytes.extend(b64_decode(&data).map_err(|_| "pty output")?);
            }
            if bytes.len() > 65536 {
                return Err("pty size".into());
            }
            let text = String::from_utf8_lossy(&bytes);
            if text.contains("FAILED-12") {
                return Err("pty display query".into());
            }
            if text.contains(&expected) {
                break;
            }
        }
        if n == 12 {
            query = millis(begin);
        } else {
            echo.push(millis(begin));
        }
    }
    client
        .request::<Empty>(
            METHOD_TERM_WRITE,
            json!({"termId":id,"data":b64_encode(b"exit 0\r")}),
            WAIT,
        )
        .await
        .map_err(|_| "pty exit")?;
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let event = tokio::time::timeout_at(deadline, events.recv())
            .await
            .map_err(|_| "pty exit timeout")?
            .ok_or("pty exit missing")?;
        if event.term_id == id && event.kind == TermEventKind::Exit {
            if event.code != Some(0) {
                return Err("pty exit code".into());
            }
            break;
        }
    }
    Ok((started, echo, query))
}

async fn wave_check(client:&RpcClient,root:&str)->Result<Vec<Value>,String>{
    let mut proof=vec![];
    for (name,source) in [("capture.vcd",include_bytes!("../../docs/example/Protocols/capture.vcd").as_slice()),("capture.fst",include_bytes!("../../docs/example/Protocols/capture.fst").as_slice())] {
        let path=format!("{root}/{name}");
        let saved:FsWriteResult=client.request(METHOD_FS_WRITE,json!({"path":path,"content":b64_encode(source)}),WAIT).await.map_err(|_|"wave fixture")?;
        if saved.conflict||saved.size!=source.len()as u64{return Err("fixture length".into());}
        let start=Instant::now();
        let session=uuid::Uuid::new_v4().to_string();
        let wave=|mut params:Value|{params["session"]=json!(session);client.request::<Value>(remote_proto::METHOD_TRACE,params,WAIT)};
        let meta=wave(json!({"op":"open","path":path,"memoryMib":4})).await?;
        let version=&meta["version"];
        let catalog=wave(json!({"op":"catalog","start":0,"version":version})).await?;
        let id=catalog.as_array().and_then(|rows|rows.iter().find(|v|v["name"]=="tb_capture.dut.csr_wdata")).ok_or("wave catalog")?["id"].clone();
        loop{
            let state=wave(json!({"op":"status","version":version})).await?;
            if state["progress"]["stage"]=="complete"{break;}
            if start.elapsed()>WAIT{return Err("wave indexing timeout".into());}
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let query=Instant::now();
        let answer=wave(json!({"op":"query","version":version,"revision":0,"request":9,"mode":"raw","pixels":0,
            "from":"115","to":"135","signals":[id]})).await?;
        let bytes=b64_decode(answer["bytes"].as_str().ok_or("missing block")?).map_err(|_|"remote block")?;
        if bytes.len()>8192||bytes.len()<4||u32::from_le_bytes(bytes[..4].try_into().unwrap())>65536{return Err("remote block size".into());}
        let raw=lz4_flex::block::decompress_size_prepended(&bytes).map_err(|_|"remote compressed block")?;
        let decoded=dw_wave::Batch::decode(&raw)?;
        let selected=decoded.signals.first().and_then(|s|s.at_time(120)).ok_or("event not found")?.text(32);
        if u32::from_str_radix(&selected,2)!=Ok(5){return Err("event value".into());}
        proof.push(json!({"format":name,"valueAt120":5,"bytes":bytes.len(),"queryMs":millis(query),"openToReadMs":millis(start)}));
        wave(json!({"op":"close"})).await?;
    }
    Ok(proof)
}

// Exercise only ephemeral sockets inside the isolated workspace server.
// This test never enumerates or captures from a physical interface.
async fn device_loopback(client:&RpcClient)->Result<Value,String>{
    let request=|p:Value|client.request::<Value>(remote_proto::METHOD_DEVICE,p,WAIT);
    let packet=[0,1,2,3,0,5,0,255,13,10];
    let mut proof=Vec::new();
    for kind in ["udp","server","loop"]{
        let a=uuid::Uuid::new_v4().to_string();
        let b=uuid::Uuid::new_v4().to_string();
        let first=request(json!({"op":"open","session":a,"options":{"kind":kind,"bind":"127.0.0.1:0"}})).await?;
        let dest=if kind=="loop"{&a}else{
            let target=first["local"].as_str().filter(|s|s.starts_with("127.0.0.1:")).ok_or("loopback bind")?;
            request(json!({"op":"open","session":b,"options":{"kind":if kind=="server"{"client"}else{"udp"},
                "bind":"127.0.0.1:0","target":target}})).await?;
            &b
        };
        let start=Instant::now();
        request(json!({"op":"send","session":dest,"data":b64_encode(&packet)})).await?;
        let mut received=vec![];
        while received.len()<packet.len()&&start.elapsed()<WAIT{
            let r=request(json!({"op":"read","session":a})).await?;
            for row in r["items"].as_array().ok_or("device items")?{
                if row["kind"]=="rx"{
                    received.extend_from_slice(&b64_decode(row["data"].as_str().ok_or("rx bytes")?).map_err(|_|"device encoding")?);
                }
            }
            if received.len()<packet.len(){tokio::time::sleep(Duration::from_millis(5)).await;}
        }
        if received!=packet{return Err("device transfer".into());}
        proof.push(json!({"kind":kind,"bytes":received.len(),"ms":millis(start)}));
        request(json!({"op":"close","session":a})).await?;
        if dest!=&a{request(json!({"op":"close","session":b})).await?;}
    }
    Ok(json!(proof))
}
