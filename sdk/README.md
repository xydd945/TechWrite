# DigWriter 面板 SDK 1

从 **工程 → 面板插件 → 安装或更新** 打开 `atlas-monitor/atlas-monitor.dwpanel`。安装前核对名称、版本、来源和权限。示例只生成本地测试信号，文件中的采样数据不来自硬件。安装后在工程菜单或命令搜索中打开「Atlas 采样监视器」。可拖动标签、关闭重开，停用会释放脚本及解码入口。

## 独立开发

开发环境使用 Node.js。复制 `atlas-monitor` 作为起点，保留上级目录的 `digwriter.d.ts`。目录包含 `panel.json`、`panel.html`、`panel.css` 和 `main.ts` 或 `main.js`。一个包贡献一个独立面板，可同时提供多个命令和解码器。打包器只用于开发机。

```powershell
npm.cmd ci --prefix tools/studio --ignore-scripts
npm.cmd run --prefix tools/studio check
node tools/studio/pack.mjs sdk/atlas-monitor
node tools/studio/pack.mjs sdk/atlas-monitor --watch
```

在应用中选择 **开发监看** 并选择输出的 `.dwpanel`。若 WebView2 不提供文件句柄，使用当前工作区内的包。保存源码后，打包器原子替换输出，应用在前台定时检查。变更插件 ID 或扩大权限会中止监看，须重新审阅。开发监看不跨应用重启。管理页可回退到上个成功安装的版本。请勿同时运行多个打包器写入同一路径。

## 接口

- 清单 `id` 采用 2 至 38 个小写字母、数字和连字符，以字母开头。版本由三个十进制段组成。只注册声明过的命令和解码器，重复标识或缺失实现会拒绝更新。
- 脚本运行在独立 Worker 中。通过 `DW.ready` 进行本地初始化，`DW.text` 修改文本，`DW.plot` 绘制采样，`DW.view` 替换经筛选的 HTML。没有宿主 DOM、Tauri 文件或命令执行接口。界面位于独立沙箱中，使用 `--bg`、`--panel`、`--fg`、`--line`、`--muted`、`--accent` 跟随主题。
- 为控件设置 `data-action`，通过 `DW.onAction` 处理点击或值变化。`data-field` 将输入纳入回调的 `fields`。命令用 `DW.onCommand` 登记。样例的工具栏按钮和包内按钮调用同一函数。
- `storage` 允许通过 `DW.storage` 保存小型 JSON 偏好。每个键最多 65,536 个字符，以插件 ID 区分。只保存展示状态，勿写入密码或完整工程内容。
- `selection` 允许通过 `DW.onSelection` 接收选择摘要，包括对象描述和定位意图。锁定插件面板会阻止联动。
- `protocol.decode` 允许处理用户提交的数据。解码器输入为 `bytes`、`signals` 或 `transactions`。信号角色使用 `id`、`width` 和 `optional`，宽度 0 代表可变。输出为记录数组，缺失的时间不要人为补零。示例帧 `A5 11 FF 80 CB` 的序号为 17，样本为 -128，末字节为前四字节异或。
- `service:<服务名>` 允许通过 `DW.service` 调用宿主为该服务开放的具名方法。方法的可用性还取决于设备能力与授权。更新初始化阶段不开放外部服务，IO 应放到用户触发的操作中。

## 分发边界

包是可审阅的 JSON，格式为 `digwriter.panel/1`，包含清单、脚本、HTML、CSS。查看 `digwriter.d.ts` 和示例源码了解调用约定。该格式没有内置签名，请通过受信任渠道发布和安装。工作进程和消息网关用于隔离界面、管理权限及处置超时，无法保证恶意包完全不消耗本机资源。热更新、停用或卸载时应保存需要保留的状态。卸载移除包和回退版本，保留按 ID 隔离的偏好。
