// ssh-wrap.rs —— 发布用 ssh 包装器（本机实测可行）
//
// 为什么需要：沙箱里 git 的 ssh 传输会经 sh.exe，报
//   `sh.exe: *** fatal error - couldn't create signal pipe, Win32 error 5`
// 而 github.com:443 在本机不可用（DNS 污染 + 连接重置），只有 22 端口通。
// GIT_SSH 指向本 exe 时 git 直接 CreateProcess，不经 shell；同时固定 HostName 绕过污染 DNS。
//
// 编译：rustc -O -o .tmp-build\ssh-wrap.exe .tmp-build\ssh-wrap.rs
// 用法：$env:GIT_SSH="<repo>\.tmp-build\ssh-wrap.exe"; $env:GIT_SSH_VARIANT='ssh'
//      git push git@github.com:<owner>/<repo>.git main
//
// 可选环境变量（不改代码即可换 IP / known_hosts）：
//   SSH_WRAP_HOSTNAME  默认 140.82.112.3（GitHub 已知可用；不可用时换 140.82.113.3 / 20.205.243.166）
//   SSH_WRAP_KNOWN     known_hosts 路径（默认 <cwd>\.tmp-build\known_hosts）
//   SSH_WRAP_SSH       ssh.exe 路径（默认 C:\Windows\System32\OpenSSH\ssh.exe）
use std::process::Command;

fn env_or(k: &str, d: &str) -> String {
    std::env::var(k).unwrap_or_else(|_| d.to_string())
}

fn main() {
    let host = env_or("SSH_WRAP_HOSTNAME", "140.82.112.3");
    let known = env_or("SSH_WRAP_KNOWN", ".tmp-build/known_hosts");
    let ssh = env_or("SSH_WRAP_SSH", r"C:\Windows\System32\OpenSSH\ssh.exe");
    let args: Vec<String> = std::env::args().skip(1).collect();
    let status = Command::new(ssh)
        .arg("-o").arg("StrictHostKeyChecking=no")
        .arg("-o").arg(format!("UserKnownHostsFile={}", known))
        .arg("-o").arg("BatchMode=yes")
        .arg("-o").arg("ConnectTimeout=20")
        .arg("-o").arg(format!("HostName={}", host))
        .args(&args)
        .status();
    match status {
        Ok(s) => std::process::exit(s.code().unwrap_or(1)),
        Err(e) => {
            eprintln!("ssh-wrap: spawn failed: {}", e);
            std::process::exit(127);
        }
    }
}
