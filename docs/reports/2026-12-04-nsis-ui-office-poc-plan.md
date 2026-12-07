# NSIS-UI-Plugin Office 风格安装器 POC —— 交接计划（2026-12-04）

> 状态：**未开工**。本文件只记录已确认的方案与落点，供下一次会话直接接着做。
> 背景：用户要求安装器参考 Office 的观感；给出的插件是 <https://github.com/winsoft666/NSIS-UI-Plugin>（自绘 NSIS UI，QQ 安装器风格）。当前安装器是 Tauri 默认 MUI + 自定义头图/侧栏图。

## 目标（POC 范围）

只换外观、不动安装逻辑：保留 Tauri 模板的全部 Section（WebView2 引导、文件拷贝、注册表、卸载），把窗口与四个页面换成 Office 风格自绘：

1. 欢迎页：白底、Office 蓝 `#0078D4` 主按钮、产品名 + 版本；
2. 路径页：默认路径 + 「高级」折叠；
3. 进度页：细进度条 + 当前步骤文案；
4. 完成页：勾选「打开 TechWriter」。

## 落点与步骤

1. 拉插件 release，落 `tools/nsis-ui/`（`nsis_ui.dll` 需 x86-unicode、匹配 NSIS 3；附其 `.nsh` 与图片资源）。
2. 从 Tauri 内置 `installer.nsi` 拷一份到 `src-tauri/nsis/installer.nsi`，`tauri.conf.json` 加 `bundle.windows.nsis.template`。
3. 模板里 `!addplugindir` 指向 `tools/nsis-ui/`，按插件 README 的 API 替换页面绘制；**保留** `Section`、静默参数 `/S`、卸载与升级路径。
4. `tauri build --bundles nsis`，真机装一遍并截图；另测 `/S` 静默安装与卸载。

## 风险与验收

- Tauri 升级会改模板 → 需固定 Tauri CLI 版本并在升级时回归；
- 静默/覆盖升级不能坏（`/S`、升级安装、卸载残留）；
- 未签名 + 自绘 DLL 的杀软误报风险高于默认 MUI；
- 验收：能装、能卸、能静默装、截图与 Office 观感一致。

## 待核实

- 插件 API 与资源目录结构（需读 README_ch.md 与 release 包）；
- Tauri 当前版本 NSIS 模板的必需变量与 Section 列表；
- makensis 3.x 对 `!addplugindir` 与 unicode DLL 的加载约束。
