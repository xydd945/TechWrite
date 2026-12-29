# HDL View 离线依赖

| 路径 | 发行物 | 用途 |
| --- | --- | --- |
| `yosys/` | [@yowasp/yosys 0.71.1284](https://www.npmjs.com/package/@yowasp/yosys/v/0.71.1284) | Worker 中的本地综合和 Slang 设计展开。保留 `bundle.js` 及同目录全部 WASM、资源包。 |
| `digitaljs/` | [digitaljs 0.14.2](https://www.npmjs.com/package/digitaljs/v/0.14.2) | 电路图和逻辑仿真，`main.js` 包含 ELK。保留随附的 `285.main.js` 和两份 `*.LICENSE.txt`。 |
| `yosys2digitaljs.js` | [yosys2digitaljs 0.10.3](https://www.npmjs.com/package/yosys2digitaljs/v/0.10.3) | 把 `write_json` 转为 DigitalJS 网表。保留文件中的 `__sfXilinxCells` 和本地导出。 |

许可、源码与本地改动请查阅[第三方声明](../../../THIRD_PARTY_NOTICES.md#hdl-view)。集成方案与限制见 [HDL 工具链](../../../docs/engineering/HDL工具链.md)。

## 核对发行物

在临时目录执行以下命令。每个压缩包都以 `package/` 为根，分目录解压，避免覆盖同名文件。运行时无需 npm 或网络。

```sh
npm pack --ignore-scripts @yowasp/yosys@0.71.1284 digitaljs@0.14.2 yosys2digitaljs@0.10.3 elkjs@0.11.0
mkdir digital elk
tar -xf digitaljs-0.14.2.tgz -C digital
tar -xf elkjs-0.11.0.tgz -C elk
node -e "const f=require('node:fs'),m=JSON.parse(f.readFileSync('digital/package/dist/main.js.map','utf8')),i=m.sources.findIndex(x=>x.endsWith('elk.bundled.js'));require('node:assert/strict').equal(m.sourcesContent[i],f.readFileSync('elk/package/lib/elk.bundled.js','utf8'))"
```

本轮已逐字验证内嵌 ELK 输入和 0.11.0 一致。DigitalJS 上游 `dist/main.js` 的 SHA-256 是 `abca664efa46e96e92227806665cdb878d06a4720520c115c8fd37f35f3c2a28`。对仓库中的该文件执行 `node tools/patch-digitaljs.cjs` 可重复应用本地补丁。脚本会先反向恢复三处入口、核验上游文件，再生成带 Worker 支持的版本。上游升级需要逐个核对这三处和 Worker 消息协议。

- 内置 schematic 使用 DigitalJS 同版本的 `821.main.js` 和 `285.main.js`，在原理图 Worker 内按需加载事件仿真器。通过 `node tools/patch-digital-worker.cjs --check` 验证。首次从固定的 npm 源包提取时，把 `--check` 换成 `digitaljs-0.14.2.tgz` 路径，脚本验证原版、依赖块和 Worker 的哈希后才会写入尚不存在的目标。桥接只改变本地依赖路径和消息入口，并关闭不再需要的自动推送计时器。
- 兼容的小图 SVG 路径使用 DigitalJS 的 BrowserSynchEngine，布局通过 `hdl-layout.js` 交给同一构件内的 ELK。布局线程失败时报告错误，禁止同步重试。
- 转换器原先用 esbuild 生成 ESM 包。上游打包结果无法替代本地 Xilinx 原语适配层。升级时保留适配层及跳过项目子模块的行为。综合命令由 `ui/js/hdl-synth.script.js` 生成。应继续使用虚拟文件系统路径，避免 Node 命令行的转义方式改变文件名。
- 依赖的 `package.json` 声明模块类型，供 Node 回归用。浏览器按模块 Worker 和经典脚本分别加载。

## 回归

回到仓库根目录执行。

```sh
node tools/patch-digitaljs.cjs --check
node tools/test-hdl-pipeline.js
node tools/test-hdl-elaboration.js
node tools/test-hdl-panel.js
node tools/test-slang-defs.js
```

另在[真实 WebView2 基准](../../../tools/workbench/README.md)运行 `hdllayout`。它比较原始布局、后台布局和复用结果的元件位置、端点与全部折点。Node 测试只验证综合、分析、调度与面板协议，无法覆盖真实的 SVG 渲染。
