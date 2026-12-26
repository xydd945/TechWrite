[DigWriter](../../README.md) / [使用手册](README.md) / 安装和首次使用

# 第一次从图纸走到 RTL

完成这次练习后，你能从图纸定位采样时钟，找到处理这个输入的逻辑，算出控制字，最后在本机复核寄存器地址。练习只使用仓库中的教学工程，问答服务、远程主机和开发工具均可留到需要时再配置。

## 选择版本

Windows 10 / 11 x64 需要 Microsoft Edge WebView2 运行时。离线部署可在联网机器上提前取得 **Evergreen Standalone Installer x64**，带到目标机先安装运行时。[微软下载页](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/) · [离线部署说明](https://learn.microsoft.com/zh-cn/microsoft-edge/webview2/concepts/distribution)

从 [GitHub Releases](https://github.com/xydd945/TechWrite/releases) 或 [Gitee Releases](https://gitee.com/wymvelyaten/tech-writer/releases) 选择同一发布页的程序和校验清单。在本地编译时使用该次构建的清单。分支可能沿用已发布的版本号，附件和功能会有差异。版本号相同也要核对来源。

|场景|选择与操作|
|---|---|
|长期使用、从已有安装升级或需要随附 X Server|下载以 `_x64-setup.exe` 结尾的安装版。关闭正在保存的编辑器后再运行|
|免安装使用，开发机已有自己的环境|解压以 `_x64-portable.zip` 结尾的完整目录，保留 `resources` 并运行 `dig-writer.exe`。本次便携包不带 X11 服务资源|
|要使用本分支的面板、标签和工程工具更新|使用本次构建或按[开发指南](development.md)从相同提交编译|

在下载目录打开 PowerShell。以下命令读取安装包的 SHA-256，不会运行安装程序。把结果与**同一次构建**的 `SHA256SUMS-v版本号.txt` 对应行逐字比对。校验值不同请停止，重新确认下载源和文件版本。

```powershell
Get-ChildItem -File -Filter 'DigWriter_*_x64-setup.exe' | Get-FileHash -Algorithm SHA256
Get-ChildItem -File -Filter 'DigWriter_*_x64-portable.zip' | Get-FileHash -Algorithm SHA256
```

## 核对 Windows 发布者

Windows 可能在应用启动前显示“打开文件 - 安全警告”。请核对来源、文件名和数字签名。**当前本机工作版没有数字签名**，Windows 不能通过证书确认其发布者。散列只能用来和可信清单比对文件内容。对来源不明、签名无效或校验不符的程序，请取消并联系提供者。不要降低系统保护设置。

```powershell
Get-ChildItem -File -Filter 'DigWriter_*_x64-setup.exe' |
  Get-AuthenticodeSignature | Select-Object Path, Status, SignerCertificate
```

发布者确认与安装向导自身的翻卡动画分属不同阶段。签名与构建顺序见[开发指南](development.md)。

## 运行安装向导

|选择目录|写入文件|完成安装|
|---|---|---|
|![确认路径和快捷方式](../images/guide/setup-location.png)|![查看写入进度](../images/guide/setup-progress.png)|![完成后可启动应用](../images/guide/setup-done.png)|

图中使用本版安装向导的交互预览。路径为演示目录，进度按模拟时间推进。实际安装由引擎报告进度，完成卡片会显示本次安装的目标位置。

1. **安装位置**　确认目录和桌面快捷方式。默认位置在当前账户的 `%LOCALAPPDATA%\DigWriter`。检测到旧版后优先沿用已有路径，第一张卡片可以更新、重装或进入卸载。
2. **安装进度**　卡片切到后方，下一张显示文件写入进度。接近完成时向导会等待引擎退出并检查程序。失败提示会带回第一步，检查目录、可用空间和文件占用后再试。
3. **安装完成**　核对路径后选 **启动 DigWriter** 或 **完成**。拖动卡片顶部可以移动窗口，最小化和关闭也在卡片内。

波纹只绘制在卡面内。点击下一步时使用同一个无标题栏窗口。文件夹选择器和卸载确认是单独的系统对话框。[安装向导实现与测试](../reports/2026-12-26-安装向导.md)

便携版解压后可直接打开。同一 Windows 用户仍会使用本机的界面偏好、缓存等数据。需要在另一台机器继续工作时，另行备份工程和元数据，不要把便携程序目录当作工程备份。

## 使用离线手册

本次安装版在开始菜单的 DigWriter 程序组提供 **DigWriter 使用手册**，安装目录及便携版根目录也能直接打开 `DigWriter-Guide.html`。用新版 Edge 打开单个 HTML 即可阅读，访问外部链接时才需要网络。

- 按 `Ctrl+K` 输入信号名、命令或快捷键，按上下键选择，按 Enter 打开对应章节。Esc 关闭弹窗。
- 点插图放大，再点切换实际尺寸。跨页 GIF 在点击后播放，退出预览即可停止。打印按钮只打印当前章节。
- 点右上角 **Atlas 示例** 保存 `Atlas.zip`。解压后复制整个 `Atlas` 目录。可单独下载 PDF、查看 HDL 源码和汇总数据。
- 移交给同事时可以复制这份手册。浏览器禁用了本地脚本时，可改用便携版的 `docs/guide/README.md` 和同级图文目录。

## 打开随附练习

先把 [Atlas](../example/Atlas/) **整个目录**复制到可写的工作位置。例如在仓库或包含手册的便携版根目录执行以下命令。若目标已经存在，请另选空目录，保留上次的练习。

```powershell
$project = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'DigWriter-Atlas'
if (Test-Path -LiteralPath $project) { throw '目标已存在，请另选目录' }
Copy-Item -LiteralPath '.\docs\example\Atlas' -Destination $project -Recurse
```

1. 选 **文件 → 打开文件夹…**，指定刚复制的 Atlas 根目录。文件树里应同时有 `Board.pdf`、`Registers.md` 和 `rtl`。打开 [Atlas.md](../example/Atlas/Atlas.md) 看接口表。
2. 点 [Board.pdf](../example/Atlas/Board.pdf)。在 **大纲 → 电路标签** 点 **识别标签**。输入 `=ADC_CLK`，类别选 **信号**，切到 **跨页**。预期看到第 1、2、4 页。单击第 4 页查看测试点，按住 Shift 单击放大。
3. 回到编辑区，按 `Ctrl+Shift+F`，用符号名 `adc_clk` 在 HDL 分类中查看 [顶层连接](../example/Atlas/rtl/atlas_top.sv)。沿着 `u_lane` 打开 [采样逻辑](../example/Atlas/rtl/capture_lane.sv)，查看 `enable && adc_valid`。用 [Figures.md](../example/Atlas/Figures.md) 里的时序图检查第 5 拍和第 7 拍为什么都不增加计数。
4. 打开 [Registers.md](../example/Atlas/Registers.md)，选 **寄存器 → 地址映射**，搜索 `0x40000000`。在 `CAP_CTRL` 中将 `SOURCE[2:1]` 设为固定码 1，`EN[0]` 设为 1，得出写入值 `0x03`。这些是示例设计的值，不会和硬件通信。
5. 按 [HDL 练习](hdl.md) 进行仿真，核对 `0x55AA` 的采样结果。也可以用下面的本地命令独立检查声明的端口和 9 个寄存器偏移。它需要 Node.js，只检查工程中明确列出的约定。

```powershell
# 在复制的 Atlas 目录中
node .\check.cjs
```

## 建立自己的工作区

打开工程根目录，先选择 **视图 → 预设**，把常用面板拖到希望的位置，从 **布局 → 保存当前布局…** 保存。按 `Ctrl+P` 找到标签和最近文件。编辑后按 `Ctrl+S` 并确认状态栏显示保存完成。默认工作区在从安装目录启动时通常是 `%USERPROFILE%\Documents\DigWriter`，恢复的工作区或从其他工作目录启动时可能不同。

把安装程序、项目数据和备份放在不同目录。换机器、升级或整理旧工程前，先备份原文、图像、图纸、RTL 文件、`.digwriter` 和仍有使用的旧元数据。校对和恢复草稿属于当前本机，离开前把重要判断写进工程。

下一步可以查阅 [布局与检索](workspace.md)、[快捷键](shortcuts.md)、[协作与恢复](collaboration.md) 或 [故障排查](troubleshooting.md)。
