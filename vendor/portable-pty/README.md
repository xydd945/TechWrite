# DigWriter 使用的 portable-pty 0.9.0

来源为 [WezTerm 的 portable-pty](https://github.com/wezterm/wezterm/tree/f8921727a11b9f8b073e8c24821d72fd41283500/pty)。取自 Cargo 注册表的 `portable-pty-0.9.0.crate`，原始包 SHA-256 为 `b4a596a2b3d2752d94f51fac2d4a96737b8705dddd311a32b9af47211f08671e`。保留上游 [MIT 许可](LICENSE.md)。目录含编译所需的 8 个 Rust 源文件、许可和包清单。清单只去掉 `filedescriptor` 的上游工作区相对路径，使用相同版本要求的注册表依赖。

## 本地改动

1. 在 `src/win/psuedocon.rs` 里创建控制台时，不继承父终端光标。每个面板的 xterm 实例都有独立的新网格。等待父光标应答会与标签的立即关闭冲突。[Windows 控制台创建说明](https://learn.microsoft.com/en-us/windows/console/createpseudoconsole)指出，启用此模式时必须异步应答，否则控制台调用可能挂住。保留原有缩放和输入模式。后续应用主动请求的光标报告仍由 xterm 处理。
2. 在 `src/win/mod.rs` 里按 [Windows 返回值定义](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-terminateprocess)处理进程结束结果。原来的两个分支将非零判断为失败，其中一条还会丢掉错误。桌面程序继续通过子进程等待线程确认退出。
3. Unix 后端未作修改。桌面和远端两个 Cargo 清单指向同一份源码。仅使用 Git 跟踪的包，不修改开发者全局 Cargo 缓存。

## 更新方法

更新时先检查上游是否已经提供独立光标选项和正确的退出结果。若有，优先切回上游。同步桌面与远端清单、锁文件和平台二进制。分别复测本地 cmd、PowerShell 中文输入、快速创建关闭、关闭输出中的分屏、远端服务的 PTY 和 Linux 兼容性。

```powershell
cargo test --locked --manifest-path src-tauri/Cargo.toml local_term::tests::pty_ -- --ignored --test-threads=1
cargo test --locked --manifest-path remote-server/Cargo.toml --target-dir src-tauri/target
node tools/test-remote-server.js
```
