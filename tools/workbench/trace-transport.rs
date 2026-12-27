// Linked only by the isolated WebView benchmark mirror. Runs the same
// compiled agent and NDJSON reader but replaces SSH with a private pipe.
async fn trace_transport_fixture(id:&str)->Result<Transport,String>{
    use super::{Outgoing,LineFramer};
    use tokio::io::{AsyncReadExt,AsyncWriteExt};
    use std::process::Stdio;
    static LAB:tokio::sync::OnceCell<Arc<RpcClient>>=tokio::sync::OnceCell::const_new();
    let root=crate::bench::data().join("AtlasProject");
    if id=="bench-wave"&&root.join("offline.marker").exists(){return Err("isolated link closed".to_string());}
    let rpc=LAB.get_or_try_init(||async{
        let server=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/digwriter-server/digwriter-server-windows-x64.exe");
        let mut child=tokio::process::Command::new(server)
            .arg("--stdio").current_dir(&root)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .creation_flags(0x08000000).kill_on_drop(true).spawn().map_err(|e|e.to_string())?;
        let mut input=child.stdin.take().unwrap();let mut output=child.stdout.take().unwrap();
        let (client,mut send)=RpcClient::new();
        let hello=client.arm_hello();
        let recv=client.clone();
        tokio::spawn(async move{
            while let Some(Outgoing::Line(bytes))=send.recv().await{
                if input.write_all(&bytes).await.is_err(){break;}
                let _=input.flush().await;
            }
        });
        tokio::spawn(async move{
            let mut lines=LineFramer::default();let mut buf=vec![0;16384];
            while let Ok(n)=output.read(&mut buf).await{
                if n==0{break;}
                let Ok(rows)=lines.push(&buf[..n])else{break;};
                for row in rows{recv.dispatch_line(&row);}
            }
            let _=child.kill().await;recv.fail_all("local harness closed");
        });
        let meta=client.wait_hello(hello).await?;
        if meta.version!=super::SERVER_VERSION{return Err("bad agent version".to_string());}
        Ok::<_,String>(client)
    }).await?;
    Ok(Transport{rpc:rpc.clone(),peer:"Atlas loopback".into(),home:crate::display_path(&root)})
}

pub(super) async fn device_transport_fixture(payload:Value)->Result<Value,String>{
    let t=trace_transport_fixture("bench-device").await?;
    t.rpc.request(remote_proto::METHOD_DEVICE,payload,Duration::from_secs(12)).await
}
