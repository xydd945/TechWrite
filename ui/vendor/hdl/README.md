# `ui/vendor/hdl/` —— HDL View 的本机依赖

HDL View（`ui/js/hdl.js`）不再嵌外部网站：编辑器里的 Verilog 由 **Yosys** 在本机
综合成网表，再由 **DigitalJS** 画成可点开的电路图。三份依赖都在这里，全部离线分发，
运行期没有任何网络请求。

| 目录 / 文件 | 上游 | 版本 | 许可证 | 大小 |
|---|---|---|---|---|
| `yosys/` | [`@yowasp/yosys`](https://www.npmjs.com/package/@yowasp/yosys)（YoWASP 的 Yosys WASM 构建） | 0.71.1284（稳定版 `release` 标签） | ISC | ~83 MB |
| `digitaljs/` | [`digitaljs`](https://github.com/tilk/digitaljs) | 0.14.2 | BSD-2-Clause | ~2.9 MB |
| `yosys2digitaljs.js` | [`yosys2digitaljs`](https://github.com/tilk/yosys2digitaljs) | 0.10.3 | BSD-2-Clause | 133 KB |

许可证全文：`licenses/yosys-ISC.txt`、`digitaljs/LICENSE`、`yosys2digitaljs.LICENSE.txt`；
汇总声明见仓库根的 `THIRD_PARTY_NOTICES.md`。

## 为什么是这几个文件

```
yosys/
  bundle.js               ESM 入口，导出 runYosys / version / commands
  yosys.core.wasm         Yosys 本体（71 MB）—— 必须与 bundle.js 同目录
  yosys.core2/3/4.wasm    小体积附属模块
  yosys-resources.0.tar   虚拟文件系统中的 techlibs（10 MB）
digitaljs/
  main.js                 webpack UMD 包（全局名 digitaljs）
  285.main.js             代码分割出的 chunk（elkjs 布局）—— 必须与 main.js 同目录
yosys2digitaljs.js        用 esbuild 打的 ESM 单文件，只 re-export 转换器
```

两条「必须同目录」都是上游实现决定的，不是我们偷懒：

- `@yowasp/yosys` 用 `new URL('./yosys.core.wasm', import.meta.url)` 找本体，用相对路径
  读 `yosys-resources.0.tar`；
- `digitaljs` 的 webpack 用自动 `publicPath`（取当前 `<script>` 的目录）去取 chunk。

`package.json` 里只有 `{"type": "module"}`：Node 侧的 `tools/test-hdl-pipeline.js` 要用
`import()` 引这两个 ESM bundle。浏览器按 `<script src>` / worker 的 `import` 加载，不读它。

## 怎么重新取

```bash
npm pack @yowasp/yosys@0.71.1284 digitaljs@0.14.2 yosys2digitaljs@0.10.3
tar -xzf yowasp-yosys-0.71.1284.tgz   # gen/ 下就是上面那 6 个文件
tar -xzf digitaljs-0.14.2.tgz         # dist/ 下 4 个文件
tar -xzf yosys2digitaljs-0.10.3.tgz   # 取其 LICENSE
# 转换器单独打包（只导出三个函数，不带 Node 侧的 yosys 调用）：
./node_modules/@esbuild/win32-x64/esbuild.exe conv.entry.mjs \
  --bundle --format=esm --target=es2020 --minify --legal-comments=none \
  --outfile=yosys2digitaljs.js
```

升级后必须跑 `node tools/test-hdl-pipeline.js`：它会真的综合一段 Verilog，并断言
`version` 报得出版本号、`runYosys` 导出还在、转换器还能吃 `write_json` 的输出。
只改版本号不改测试的升级等于没验证。

## 维护者备注

- **不要用 `yosys2digitaljs` 的 `prepare_yosys_script()`**。它在 Node 环境给文件名加 shell
  转义，拼出 `read_verilog "top.v"`，Yosys 会报 `File '"top.v"' not found`。脚本自己写，
  见 `ui/js/hdl-synth.script.js`。
- **不要在 Node 里 `require('digitaljs')`**。包 `exports` 不放行 `dist/main.js`，换相对路径
  也会撞上 webpack 的 `Automatic publicPath is not supported`。它的 API 只能在浏览器里验。
- Yosys 的日志用 `tee -o synth.log` 落到虚拟文件系统（`e.files['synth.log']`）取，别去捕获
  stdout：失败时 stdout 往往只有半行。
