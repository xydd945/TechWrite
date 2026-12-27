# 外部数字波形读取器

通过标准输入输出或本机回环端口实现 `digwriter.trace/1`。程序由用户明确启动，具有当前用户的权限。请只运行经核对的工具。当前接入方式为只读，不会安装程序或保存启动参数。

## 可复现示例

1. 在桌面端打开一个本地工作区，进入 **HDL IDE → 波形图 → 文件 → 外部读取器**。
2. 程序填本机 Python 3.9 或更高版本的绝对路径。将本目录的 `reference.py` 与 `atlas.json` 放入工作区，启动参数填 `["-I", "-B", "reference.py"]`，记录路径填工作区内 `atlas.json` 的完整路径。
3. 确认后，选择 `atlas.ctrl`。119 ns 的值是 `00xz`，120 ns 是 `0101`。对 `atlas.sample` 按 `atlas.clk` 的上升沿采样，设置 32 MHz、32 点、矩形窗并去直流，峰值在第 4 个频率索引。

示例读取 JSON，不解析 FSDB。使用商业格式时，需自行取得兼容的授权读取接口并实现下述协议。DigWriter 不附带厂商库、授权文件或格式转换器。授权范围请按本人或团队的合同确认。对 FSDB 记录，适配器须明确返回格式名 `fsdb`。可参考 [Synopsys Verdi 产品资料](https://www.synopsys.com/verification/debug/verdi.html)。

## 接口

JSON-RPC 2.0 使用 UTF-8 字节数作为 Content-Length，以 CRLF 空行分隔头部与正文。每个客户端对应一个记录。标准输出只传协议帧。请求失败返回 JSON-RPC error。若用户取消任务，适配器应处理 `$/cancelRequest`。丢失连接后不自动重启程序。

| 方法 | 输入 | 响应 |
| --- | --- | --- |
| `trace.hello` | `protocol` | 回送 `digwriter.trace/1` 协议标识 |
| `trace.open` | `path`、`readonly=true` | `protocol, format, version, count, unit, seconds, first, last, ticks` |
| `trace.catalog` | `version, start` | `version, signals`，每次返回 1–2048 个连续信号。每个信号有 `id, name, bits`，可带 `signed` |
| `trace.query` | `version, revision, signals, from, to, pixels, request, mode` | `version, from, to, columns`，分段时附带 `next` |
| `trace.timeline` | `version, operation, at` | `version, value`。time 按序号返回刻度，index 返回不晚于指定刻度的最后一个事件序号 |
| `trace.close` | 空对象 | 释放读取器和文件句柄，返回 true |

- 信号编号从 0 开始，name 为唯一完整层级名，bits 为正整数，count 是信号总数。seconds 为每刻度的秒数。ticks 是全局时间点总数。version 在文件变化后必须改变，读取器应拒绝旧版本查询。
- 时间、序号和续读游标使用无符号十进制字符串。事件范围包含两端。columns 依照请求中信号编号的顺序返回，每项包含 id 和 events，例如 `{"id":2,"events":[["0","00xz"],["120","0101"]]}`。每个事件是刻度和等宽四态字，最高位在左。
- 每列按时间严格递增。若起点前有值，需要带回最接近起点的前驱事件。原始读取 raw 必须无损，允许在任意刻度边界分页。下一页起点 next 必须等于当页 to 加 1。value 返回该刻度的精确值和可用前驱。view 可按照 pixels 汇总绘图，若做了汇总应在每列的 total 写出区间内完整事件数，不含前驱。单帧传输上限 128 MiB，请按需分段。
- 数字波形、精确读值、原始区间、测量与数字 FFT 共享同一记录。写入、在线控制与派生列注册不属于这一只读接口。需要修改记录时，可使用经授权工具导出 VCD 或 FST 后在工作台编辑副本。
