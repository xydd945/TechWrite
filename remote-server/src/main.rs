//! `techwriter-server` 可执行入口。
//!
//! 由本地 `remote_connect` 通过 SSH exec 通道启动：
//! `"<path>/techwriter-server" --stdio`。
//!
//! * stdout 只写协议行（NDJSON），日志一律走 stderr；
//! * 无参数时默认也进入 stdio 模式（方便手工调试）；
//! * `--version` / `--help` 不进入服务模式。

use std::process::ExitCode;

fn print_help() {
    println!("techwriter-server — TechWriter Remote-SSH 远端 server");
    println!();
    println!("用法：");
    println!("  techwriter-server --stdio     以 NDJSON over stdio 提供服务（SSH exec 通道使用）");
    println!("  techwriter-server --version   打印版本与协议版本");
    println!("  techwriter-server --help      显示本帮助");
    println!();
    println!("协议：JSON-RPC 2.0 子集 + NDJSON，首行输出 server/hello（protocol=1）。");
}

fn main() -> ExitCode {
    let mut stdio = false;
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--stdio" => stdio = true,
            "--version" | "-V" => {
                println!(
                    "techwriter-server {} (protocol {})",
                    env!("CARGO_PKG_VERSION"),
                    remote_proto::PROTOCOL_VERSION
                );
                return ExitCode::SUCCESS;
            }
            "--help" | "-h" => {
                print_help();
                return ExitCode::SUCCESS;
            }
            other => {
                eprintln!("未知参数：{other}");
                print_help();
                return ExitCode::from(2);
            }
        }
    }

    if !stdio {
        eprintln!("[techwriter-server] 未指定 --stdio，按 stdio 模式启动（等价于 --stdio）");
    }
    let code = remote_server::run_stdio();
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}
