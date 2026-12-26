//! `digwriter-server` 可执行入口。
//!
//! 由本地 `remote_connect` 通过 SSH exec 通道启动：
//! `"<path>/digwriter-server" --stdio`。
//!
//! * stdout 只写协议行（NDJSON），日志一律走 stderr；
//! * 无参数时默认也进入 stdio 模式（方便手工调试）；
//! * `--version` / `--help` 不进入服务模式。

mod display;
use std::process::ExitCode;

fn print_help() {
    println!("digwriter-server — DigWriter Remote-SSH 远端 server");
    println!();
    println!("用法：");
    println!("  digwriter-server --stdio     以 NDJSON over stdio 提供服务（SSH exec 通道使用）");
    println!("  digwriter-server --version   打印版本与协议版本");
    println!("  digwriter-server --help      显示本帮助");
    println!();
    println!("协议：JSON-RPC 2.0 子集 + NDJSON，首行输出 server/hello（protocol=1）。");
}

fn main() -> ExitCode {
    let mut stdio = false;
    let mut session_auth = false;
    for arg in std::env::args().skip(1) {
        match arg.as_str() {
            "--stdio" => stdio = true,
            "--x11-session" => session_auth = true,
            "--version" | "-V" => {
                println!(
                    "digwriter-server {} (protocol {})",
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
        eprintln!("[digwriter-server] 未指定 --stdio，按 stdio 模式启动（等价于 --stdio）");
    }
    // The optional, fixed-length preamble is read on the SSH stdio stream
    // before any RPC or worker threads start. Never print it or put it in argv.
    let _display = if session_auth {
        let display = std::env::var("DISPLAY").unwrap_or_default();
        match display::Session::receive(
            &display,
            &mut std::io::stdin().lock(),
            &std::env::temp_dir(),
        ) {
            Ok(authority) => {
                std::env::set_var("XAUTHORITY", authority.path());
                Some(authority)
            }
            Err(_) => {
                eprintln!("X11 session authorization could not be initialized");
                return ExitCode::FAILURE;
            }
        }
    } else {
        None
    };
    let code = remote_server::run_stdio();
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}
