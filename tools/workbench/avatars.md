# 本机精灵资源包

可选的 `DigWriter-Avatars.dwpack` 存放在专用预览版的可执行文件旁。普通发行版、代码仓库和离线手册不携带用户的模型资源。使用前确认来源和授权。以下步骤只处理本地提供的文件，不下载角色或执行来源目录中的网页。

## 文件组织

输入目录包括两个模型目录、Cubism 2 内核及 Cubism 3 内核和动画框架。构建器只接受已核对摘要的运行库，排除页面、音频、网络链接和其他脚本。用户文件夹中的配置按相对路径与 `ui/assets/assistant/imuncle-index.json` 对照。数据包不需要原目录，程序运行时不读取源码或工作区以定位资源。

开头 8 字节为 `DWAV0001`，接着是以小端序编码的两个无符号 32 位整数，分别给出索引偏移和索引长度。索引在数据尾部，配置通过数字编号引用内容块，重复内容只写入一次。主进程只从固定的同目录普通文件分段读取。空范围请求返回索引，没有文件时返回空结果。单次最多读取 2,048 段、64 MiB 数据。前端以 SHA-256 检查运行库和资源块。哈希用于检查一致性，不能替代来源授权。

菜单读取索引，缩略图仅加载视区附近的项目。单击卡片创建独立预览，只有选择「使用此模型」并完成首帧绘制才切换当前精灵。代码在独立的沙箱中运行，只有校验过的代码与该模型的资源通过消息端口进入渲染环境。对话、凭据、路径和后台任务留在主工作台。

## 构建与验证

在 DigWriter 仓库根目录使用已有的 Windows 工具链、Node、Playwright 和 Edge。`DW_AVATAR_INPUT` 指向用户提供的本地合集。每次使用新的输出目录和构建标签。预览包生成器拒绝覆盖已有目录。

```powershell
node tools/test-avatar-pack.js
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml --bin dig-writer assistant_pack
node tools/workbench/build-avatars.cjs $env:DW_AVATAR_INPUT .tmp-build/rig-input
node tools/workbench/avatars-sweep.cjs .tmp-build/rig-input .tmp-build/rig-thumbnails
node tools/workbench/build-avatars.cjs $env:DW_AVATAR_INPUT .tmp-build/rig-final .tmp-build/rig-thumbnails
node tools/workbench/check-avatar-pack.cjs .tmp-build/rig-final
$env:DW_AVATAR_PACK = (Resolve-Path .tmp-build/rig-final/DigWriter-Avatars.dwpack).Path
node tools/workbench/dual-browser.cjs --avatar-pack
$env:CARGO_TARGET_DIR = Join-Path $PWD '.tmp-build/dual-target'
node tools/workbench/dual-build.cjs avatarpacklocal
$env:DW_DUAL_CHECK = 'avatar-pack'
$env:DW_PACK_SWEEP = '1'
./tools/workbench/dual-desktop.ps1 avatarpacklocal
./tools/workbench/dual-package.ps1 avatarpacklocal
```

检查 `pack-report.json` 中无法解析的可选引用。目录中的 `.settings.json` 可能只有窗口配置，不能当作角色载入。保持同目录的素材关系，跨模型引用仅在指定家族目录下解析。只对存在唯一同名文件的动作修正目录。检查缩略图、切换、重开、草稿、当前视图关闭后的资源释放及遮罩。不可用的资源应记录原因。

验证索引时运行 `node tools/workbench/dual-browser.cjs --avatar-index`。它使用合成目录测试无资源包时的查阅、批量导入和取消。桌面测试使用临时工作区，与常用 DigWriter 实例分开。
