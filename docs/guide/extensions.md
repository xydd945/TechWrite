[DigWriter](../../README.md) / [使用手册](README.md) / 扩展和诊断

# 让工程检查结果可以复用

需要把一次评审带到另一场会议时，先选对数据。下面的格式分别用于复核文档内容、验证结果、应用性能和本地功能。它们的字段用途不同。

|用途|操作|格式|
|---|---|---|
|核对标题、图和验证记录出现在哪里|**编辑 → 复制文档结构 JSON**|`sf-doc-structure/1`|
|保留一次执行的条件和结果|**终端 → 插入验证记录**，填写退出码和工具信息|`sf-validation/1`|
|比较卡顿发生在哪类操作中|**设置 → 性能**，打开 HUD，复制会话基线|`sf-perf-session/1`|
|核对两台机器启用了哪些扩展|**设置 → 能力清单**，复制插件清单|`sf-plugins/1`|

## 检查文档结构

打开 [Figures.md](../example/Atlas/Figures.md)，复制结构数据。查看 `stats` 下的标题、代码围栏、验证记录和图片数量，沿 `headings` 和 `codeBlocks` 回到原文。图表清单中的表格、WaveDrom 和 Mermaid 有各自的表示，不能用图片数量推断整个图表目录的长度。

在同一工作区的开发环境中，以下代码读取当前文档，不会写入文件。使用它之前应确认当前活动项是 Markdown。

```js
const snapshot = SF.doc.structure()
const { headings, codeBlocks, records } = snapshot.stats
console.table({ headings, codeBlocks, records })
```

[终端记录](terminals.md)里的退出码由记录者填写，`SF.validation.parse(markdown)` 的判断依据是有效整数退出码。旧式记录可能没有这项证据。手写的成功标志不能替代实际执行结果。对外分享前检查文件路径、日志、引用和个人信息。

## 本地命令与插件

按 `Ctrl+Shift+P` 打开命令面板。用 `Ctrl+Enter` 固定高频命令，为常用布局或插件命令设置别名。启停和快捷偏好保存在本机。

### 安装独立面板

1. 保存 [Atlas 采样监视器](../../sdk/atlas-monitor/atlas-monitor.dwpanel)，打开 **面板 → 辅助与扩展 → 面板插件**，选择 **安装或更新**。核对来源和权限后再使用。
2. 打开面板并点击 **生成采样**，拖动面板标签调整位置。关闭后重开，样本计数应保留。用 **开发监看** 可在不重新编译应用的情况下更新面板。管理页可停用、回退和卸载。
3. 在面板标题栏点 **更多 → 自定义常用操作** 调整按钮与顺序。用 `Ctrl+Shift+P` 搜索已注册的插件命令。可以打开属性面板查看选中对象，按需锁定视图。工作台助手只通过已公开的面板操作访问插件，不向插件转交助手授权凭据。

![独立加载的 Atlas 采样监视器显示示例数据和当前信号](../images/guide/sdk-panel.webp)

开发者可查阅 [SDK 指南](../../sdk/README.md)、[TypeScript 接口](../../sdk/digwriter.d.ts) 和 [采样与解码源码](../../sdk/atlas-monitor/main.ts)。包脚本在独立 Worker 里运行，使用声明的接口。关闭前请保存需要保留的设置。

### 内置命令扩展

本地代码也可注册命令，能力清单可列出来源、命令和声明的面板。将下面的例子用于开发副本，可以在命令面板里查找「统计当前文档标题」。该命令只读当前 Markdown 结构。请让团队先审阅扩展，再把可信代码接入本地构建。

```js
SF.plugins.register({
  id: 'atlas.review',
  title: 'Atlas 评审',
  version: '1.0.0',
  apiVersion: '1',
  contributes: {
    commands: [{
      id: 'headings',
      title: '统计当前文档标题',
      run() {
        const count = SF.doc.structure().stats.headings
        SF.toast('当前文档含 ' + count + ' 个标题')
      }
    }]
  }
})
```

开发时可用 `SF.plugins.list()` 查看注册结果，`SF.plugins.manifest()` 查看可共享的元数据，`SF.plugins.setEnabled('atlas.review', false)` 关闭示例。重复 ID 或不支持的版本会被拒绝。注册接口没有远程下载功能。清单中声明的贡献也需要应用端实际接入才能执行。

## 解释性能基线

1. 先记下应用版本、打开的标签、分辨率和系统缩放。打开性能 HUD，在相同文档上连续执行一组动作。
2. 点 **基线** 复制 JSON。查看帧率、P95 和最差帧间隔，再看 `longTop`、`tasks` 与 `unattributed`。记录包括当前文档信息，共享前应脱敏。
3. 超过 50 ms 的帧会参与长帧统计。当帧最慢的已记录任务只能提供排查线索。字体加载、系统调度、GPU 绘制等也会影响结果。单次交互请结合实际操作计时。
4. 需要独立对照时，在开发副本用 `SF.perfHud.reset()` 重置采样，或按[桌面验收指南](../../tools/workbench/README.md)使用新的隔离配置。区别空配置启动、恢复工作区和已经加载引擎后的缓存命中。

[开发与测试](development.md) · [性能实测](../engineering/工作台升级.md) · [故障处理](troubleshooting.md)

## 插件访问设备数据

在设备面板选择一条报文。已声明 `service:instruments` 的插件可以请求这条记录或提出一份发送草稿，需要在每次请求时核对并确认。插件没有设备句柄，也不会得到主机凭据。详见[调用例子和 PCIe 适配器协议](../../sdk/devices/README.md)。
