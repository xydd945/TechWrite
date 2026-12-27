//! Read-only capture from local, explicitly selected lab interfaces. Never
//! launch a shell, elevate a process or request promiscuous mode.
use super::*;
use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
pub(super) fn driver() -> Option<PathBuf> {
    #[cfg(windows)]
    let choices = std::env::var_os("ProgramFiles")
        .into_iter()
        .map(|p| PathBuf::from(p).join("Wireshark").join("dumpcap.exe"));
    #[cfg(not(windows))]
    let choices = [
        "/usr/bin/dumpcap",
        "/usr/sbin/dumpcap",
        "/usr/bin/tcpdump",
        "/usr/sbin/tcpdump",
    ]
    .into_iter()
    .map(PathBuf::from);
    choices.into_iter().find(|p| p.is_absolute() && p.is_file())
}
fn command(path: &Path) -> Command {
    let mut c = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000);
    }
    c.stdin(Stdio::null());
    c
}
fn parse(line: &str) -> Option<(&str, &str)> {
    let (idx, label) = line.trim().split_once('.')?;
    idx.trim().parse::<u32>().ok()?;
    let name = label.split_whitespace().next()?;
    // Exclude pseudo devices, plug-in capture commands and remote URIs.
    if name == "any" || name.starts_with('-') || name.contains("://") || name.len() > 260 {
        return None;
    }
    #[cfg(windows)]
    if !name.to_ascii_lowercase().starts_with(r"\device\npf_") {
        return None;
    }
    #[cfg(not(windows))]
    if !name
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || b".-_".contains(&c))
    {
        return None;
    }
    Some((name, label.trim()))
}
fn list(bin: &Path) -> Result<Vec<(String, String)>> {
    let result = command(bin).arg("-D").output().map_err(err)?;
    if !result.status.success() {
        return Err("无法列出采集接口，请检查驱动和用户权限".into());
    }
    #[cfg(not(windows))]
    let real = if_addrs::get_if_addrs().map_err(err)?;
    let mut out = vec![];
    for (id, label) in String::from_utf8_lossy(&result.stdout)
        .lines()
        .filter_map(parse)
    {
        #[cfg(not(windows))]
        if !real.iter().any(|x| x.name == id) {
            continue;
        }
        out.push((id.into(), label.into()));
    }
    Ok(out)
}
pub(super) fn interfaces() -> Result<Value> {
    #[cfg(any(windows, target_os = "linux"))]
    let mut all = crate::pcap::catalog()?
        .into_iter()
        .map(|(id, name)| (id, format!("内置 · {name}")))
        .collect::<Vec<_>>();
    #[cfg(not(any(windows, target_os = "linux")))]
    let mut all: Vec<(String, String)> = vec![];
    if let Some(bin) = driver() {
        if let Ok(extra) = list(&bin) {
            all.extend(
                extra
                    .into_iter()
                    .map(|(id, name)| (id, format!("外部 · {name}"))),
            );
        }
    }
    let native = if cfg!(windows) {
        "内置 PCAP · IPv4 · 需要管理员权限"
    } else {
        "内置 PCAP · Ethernet · 需要 CAP_NET_RAW"
    };
    Ok(json!({"driver":native,"interfaces":all}))
}
pub(super) fn open(link: &Arc<Link>, options: Options) -> Result<Value> {
    if !options.consent || options.interfaces.is_empty() || options.capture_port == 0 {
        return Err("请确认授权并选择测试接口、协议和端口".into());
    }
    if !matches!(options.capture_protocol.as_str(), "udp" | "tcp") {
        return Err("请指定测试协议".into());
    }
    #[cfg(any(windows, target_os = "linux"))]
    if options.interfaces.iter().any(|v| crate::pcap::internal(v)) {
        return crate::pcap::start(link, options);
    }
    let bin = driver().ok_or("当前系统未配置外部采集工具，请选择内置接口")?;
    let choices = list(&bin)?;
    let ids = &options.interfaces;
    for name in ids {
        if !choices.iter().any(|(id, _)| name == id) {
            return Err("接口已变化，请重新选择".into());
        }
    }
    let filter = format!("{} port {}", options.capture_protocol, options.capture_port);
    let is_dumpcap = bin.file_stem().is_some_and(|s| s == "dumpcap");
    let mut cmd = command(&bin);
    if is_dumpcap {
        cmd.args(["-q", "-p", "-f", &filter]);
        for id in ids {
            cmd.args(["-i", id]);
        }
        cmd.args(["-w", "-"]);
    } else {
        if ids.len() != 1 {
            return Err("tcpdump 每个会话可选择一个接口，请为其他接口新建会话".into());
        }
        cmd.args([
            "-U", "-nn", "-p", "-i", &ids[0], "-s", "0", "-w", "-", &filter,
        ]);
    }
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(err)?;
    let out = child.stdout.take().ok_or("无法打开采集输出")?;
    *link.capture.lock().unwrap() = Some(child);
    let worker = link.clone();
    background("capture", move || {
        let e = worker.read_stream(out, "capture", false);
        worker.end(e.or_else(|| Some("采集工具已退出，请确认权限、接口和过滤端口".into())));
    })?;
    Ok(
        json!({"kind":"capture","interfaces":ids,"filter":filter,"driver":bin.file_name().unwrap().to_string_lossy()}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_only() {
        assert!(parse("2. rpcap://somewhere").is_none());
        assert!(parse("3. any").is_none());
        assert!(parse("4. -i").is_none());
        #[cfg(windows)]
        assert_eq!(
            parse(r"1. \Device\NPF_Loopback (Loopback)").unwrap().0,
            r"\Device\NPF_Loopback"
        );
        #[cfg(not(windows))]
        assert_eq!(parse("2.eth0 [Up]").unwrap().0, "eth0");
    }
}
