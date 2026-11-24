# TechWriter 授权发证台（Python / Tkinter）

厂商侧的离线发证工具。输入用户的机器码，选择授权等级与时长，生成 Ed25519 签名的
TechWriter 许可证 `.json`，并在同一窗口内校验签名与有效期。

- **不依赖 WebView、Tauri 或任何第三方 Python 包**，只用标准库 `tkinter` 和 `hashlib`
- 私钥只在本机读取，不会写入许可证，也不会离开本目录
- 签名格式与 `tools/license-issuer`（Rust CLI）、App 的 `src-tauri/src/license.rs` 完全一致
- 可打包成单个 exe，目标机器不需要安装 Python

## 运行

### 方式一：打包好的 exe（推荐）

在 `dist` 目录中双击：

```text
tools\license-issuer-py\dist\TechWriter-License-Issuer.exe
```

首次启动会在 exe 同目录创建 `runtime\` 解包目录，因此请把 exe 放在**可写目录**
（例如工具自己的 `dist` 目录），不要把 exe 单独复制到 `Program Files` 等只读位置。

本机已用本地自签名证书签名；如果在另一台机器首次运行出现“未知发布者/SmartScreen”，
点“更多信息 → 仍要运行”即可。不要为此关闭系统安全策略。

### 方式二：从源码运行

要求 Windows 上可用的 Python 3.10+（含 Tkinter）。在仓库根目录执行：

```bat
python tools\license-issuer-py\license_issuer_gui.pyw
```

或直接双击 `license_issuer_gui.pyw`。无控制台窗口的启动方式：

```bat
pythonw tools\license-issuer-py\license_issuer_gui.pyw
```

如果 `python` / `pythonw` 不在 `PATH`，使用安装目录里的完整路径，例如：

```bat
C:\Python315\pythonw.exe tools\license-issuer-py\license_issuer_gui.pyw
```

### 桌面快捷方式

目标填 `dist\TechWriter-License-Issuer.exe`，起始位置填 `dist` 目录；图标直接用 exe。
这样双击即可启动，不会出现命令行窗口。如果仍用源码调试，可把目标改为 `pythonw.exe`、
参数填 `"<仓库>\tools\license-issuer-py\license_issuer_gui.pyw"`。

## 打包成 exe

在仓库根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\license-issuer-py\build.ps1
```

脚本用 PyInstaller 生成单文件窗口程序：

```text
tools\license-issuer-py\dist\TechWriter-License-Issuer.exe
```

构建参数包含 `--onefile --windowed --runtime-tmpdir "runtime"`。指定相对运行时目录是为了
避开部分 Windows 环境对 `%TEMP%` 解包的限制；exe 会在当前工作目录下创建 `runtime\_MEI...`，
退出后自动清理解包内容。也可用 `sign-local.ps1` 对 exe 做本地签名：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File sign-local.ps1 -Targets "tools\license-issuer-py\dist\TechWriter-License-Issuer.exe"
```

把 `dist` 目录整体压缩分发即可；`runtime` 是运行期临时目录，不需要预先放入压缩包。
如果 exe 所在目录不可写，会弹出 “Could not create temporary directory!”，把 exe 放到
可写目录再运行。

## 发证流程

1. 输入目标电脑的机器码；在发证机上给本机授权或测试时，点「填入本机」自动读取当前电脑的机器码（算法与 App `machine_fingerprint()` 一致）。工具会去掉空格/连字符并转小写。
2. 填写授权对象（公司或个人），许可证编号可留空，留空时自动生成。
3. 选择授权等级：个人版 / 团队版 / 企业版；选择时长（30 / 90 / 180 / 365 / 自定义 / 永久）。
4. 需要时修改功能位；默认值随等级自动带出。
5. 选择输出目录，点击「签发许可证」。
6. 把生成的 `.json` 发给用户，在 App 的「设置 → 授权」中导入。

签发结果卡显示许可证编号、对象、等级、到期日、机器码和文件路径；「复制 JSON」
可直接复制完整许可证文本，「打开目录」打开输出目录。

校验区可以粘贴许可证 JSON，或点「选择文件…」读取文件，然后点
「校验签名与有效期」。校验结果会显示签名是否有效、公钥来源、到期日、剩余天数、
机器是否匹配本机。

## 私钥查找顺序

1. 环境变量 `TECHWRITER_ISSUER_KEY`
2. `tools/license-issuer/keys/issuer-key.json`（仓库标准位置）
3. 从 exe/脚本目录向上查找 `keys/issuer-key.json`
4. 当前目录下的 `issuer-key.json`

也点「选择…」手动指定。工具只读私钥，不会修改、复制或上传它；公钥/私钥同时
显示在右侧密钥卡中，并会与 App 源码 `src-tauri/src/license.rs` 的
`LICENSE_PUBLIC_KEY` 比对，不匹配时禁止签发。打包后的 exe 找不到 App 源码时，
会使用内置的 App 公钥副本做匹配检查；这仅用于提示，不改变验签信任根。

## 输出

默认目录：`%USERPROFILE%\Documents\TechWriter-Licenses`；若环境变量被污染，
回退到 `HOMEDRIVE` + `HOMEPATH`。文件名：

```text
license-<机器码前 8 位>-<等级>-<YYYYMMDD>.json
```

已存在时自动追加 `-2`、`-3`。勾选「写发证记录」会在私钥同目录追加
`issuance-log.csv`（时间、编号、对象、等级、机器码、到期日、文件）。

## 许可证格式

```json
{
  "payload": "<base64(payload JSON UTF-8)>",
  "signature": "<base64(Ed25519 signature)>"
}
```

签名对象是 **payload 字段里的 base64 字符串本身**，不是解码后的 JSON。
payload 字段顺序固定为：

```text
id, holder, tier, machine, issued_at, expires_at, features, note
```

`issued_at` / `expires_at` 是 Unix 秒；`expires_at = 0` 表示永久。App 校验时使用
其内置公钥，所以发证私钥必须与 App 公钥配对。

## 常见问题

- **Could not create temporary directory!**：exe 所在目录不可写，或 `runtime` 被占用；
  把 exe 放到可写目录，退出后删除 `runtime` 再启动。
- **找不到私钥**：确认 `tools/license-issuer/keys/issuer-key.json` 存在，或点「选择…」
  手动指定；不要把私钥发给用户或提交到 Git。
- **App 提示机器码不匹配**：许可证里的机器码必须与目标电脑 App「设置 → 授权」显示的机器码完全一致；给用户发证时不要使用发证机自己的机器码，除非确实要给本机授权或测试。
