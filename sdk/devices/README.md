# PCIe 适配器和面板数据接口

## 抓取 PCIe 报文

工程预览版 R3 的 **PCIe → 抓取 PCIe 报文** 只列出声明 `tlp` 或 `dllp` 的适配器设备。所选本机程序需要实现下述 `digwriter.pcie/1` 接口。首次刷新由用户触发，默认随后每 2.2 秒查询一次。连接时再次校验标识和能力，只消费 `link` 记录。适配器若兼有 DMA 和发包能力，请从 **其他适配器** 单独使用。

普通系统 PCI 枚举、配置空间和 DMA 流都不提供通用的 PCIe 链路观察点。硬件若只暴露事务层，只能记录对应的 TLP。DLLP 需要设备另行提供链路层跟踪。[AMD 数据链路层说明](https://docs.amd.com/r/en-US/pg054-7series-pcie/Data-Link-Layer)

## 接收已有跟踪源

选择 **接收报文流**，选择已获授权的本地或远端接收接口和端口。默认地址仅供同一主机的工具测试。收到内容有以下三种约定。

| 格式 | 一个 UDP 数据报的内容 | 时间和方向 |
| --- | --- | --- |
| 单个 TLP | 传统 3DW / 4DW TLP，从 DW0 起，每个 DW 的高字节在前。不含链路序号和 LCRC | UDP 到达时间，方向未知 |
| 单个 DLLP | 从类型字节起的单个 DLLP | UDP 到达时间，方向未知 |
| JSON 记录 | UTF-8 编码，每包一条。字段见 [pcie-link.jsonl](pcie-link.jsonl) | `time` 为源端十进制纳秒字符串，`direction` 为 `rx` 或 `tx`。缺失时保持未知 |

JSON 中的 `protocol` 取 `tlp` 或 `dllp`，`hex` 为按字节表示的十六进制数据。可选的 `channel` 默认为 `link`，端点侧的 TLP 也可填 `transaction`。请勿将普通 DMA 数据标记成链路报文。接收器不会向设备回写。UDP 传输本身无法保证完整性或顺序，捕获完整性需要用源端记录核对。

**离线核对**　直接选择 **打开记录** 导入 [两条示例记录](pcie-link.jsonl)。时间差应为 20 ns。也支持每行一个 HEX 报文的 `.tlp` / `.dllp`，或以下列顺序的 UTF-8 CSV。纯 HEX 文件没有方向和时间。导出为 PCAPNG 可保留缺失时间的记录及其方向。TLP / DLLP 使用私有链路号 148 / 149 加 DigWriter 元数据，不能只凭链路号推断任意抓包文件的协议。

```csv
time_ns,direction,protocol,hex
120,rx,tlp,400000011234560F40000008DEADBEEF
140,tx,dllp,00000ABC
```

## 选择 DMA 数据通道

在 **面板 → 连接与设备 → PCIe** 中选择 **DMA 数据接收**。设备清单在弹窗打开时刷新，拔出原设备会清除选择，连接前重新核对标识。打开列表只枚举内核已发布的接口。没有开放本机接收通道的 PCI 设备可按需显示。

| 主机 | 接收入口 | 边界 |
| --- | --- | --- |
| Windows | 已安装 [XDMA 驱动公开接口](https://github.com/yiyaowen/xdma_driver_win/blob/master/inc/xdma_public.h) 的设备，按总线、设备和功能号显示 | C2H 0–3 是驱动候选名。通道存在性、独占状态、权限和流配置由实际连接确认 |
| Linux | 系统登记的 `xdmaN_c2h_M` 和 `qdmaBBBBB-ST-Q` 字符设备 | 需匹配 sysfs、已配置流式接收队列和读取权限。远端工作区需使用带此接口的服务端 |
| 厂商适配器 | 按下 **刷新设备** 后，由指定程序返回可用端点 | 适配器运行在本机。旧版程序选择 **手动输入设备标识**。厂商方向和驱动许可须另行核对 |

仅在确认 C2H 流模式和读取权限后连接。内置读取按驱动返回的字节块保存，块边界不一定是协议帧边界。请根据协议设置分帧。DMA 原始数据不包含链路层 TLP 或 DLLP 记录。内置通道不写 DMA，不访问 BAR 和配置空间。

## 先验证适配器

1. 在桌面版工作区中准备 Python 3.9 或更高版本，把 `pcie_adapter.py` 放在工作区根目录。
2. 在 PCIe 调试中选 **抓取 PCIe 报文**，设备系列选协议分析仪。用 **选择程序** 选择 Python，参数填 `["-I","-B","pcie_adapter.py"]`。检查程序和参数后点击 **刷新设备**，选择模拟通道并连接。若要验证 DMA 或测试发送，请用 **其他适配器**。
3. 选择 XDMA、QDMA、Intel 或自研端点，会得到只提供 DMA 回环的虚拟设备。发送 `00 FF 17 03` 应收到相同字节。链路采集和生成菜单应禁用。
4. 选择分析仪，第一条是对地址 `0x40000008` 的事务，第二条是序号 2748 的 ACK。可在 **生成测试报文** 中用 `00 00 0A BC` 验证虚拟发送端和接收端两条记录。真实设备不能据此判定已完成联合调试。

示例使用 Python 标准库，所有数据在进程内生成。程序不包含厂商驱动。生产环境适配器应根据具体板卡、驱动、软件授权和当前连接逐项声明能力。不要启动来源未知的适配器。独立程序运行在当前用户权限下。

## 传输协议

`digwriter.pcie/1` 使用 JSON-RPC 2.0、UTF-8、Content-Length 消息头和标准输入输出。接口返回错误时使用 JSON-RPC error，日志写标准错误。桌面端拒绝未知能力和与已选设备系列不一致的响应。

| 方法 | 约定 |
| --- | --- |
| `pcie.list` | 可选。输入 protocol 和 family。返回 `{protocol, devices: [...]}`，每项包含与 hello 相同的声明及可选 label。device 必须唯一且稳定。允许周期查询，不占用通道，不开始采集。确认连接时用新的适配器进程执行 hello，标识必须一致 |
| `pcie.hello` | 输入 protocol、family 和 device 选择器。返回 protocol、family、device 唯一标识、driver、virtual 布尔值和 capabilities 数组 |
| `pcie.open` | 输入 id 和 inputOnly，为接收分配资源。专用抓包入口还发送 channels 数组（仅 link）和用户所选设备支持的 protocols 数组。禁止自动发送测试包 |
| `pcie.read` | 输入 id、maxBytes。返回 records、pending 和 closed，空闲时尽快返回空数组 |
| `pcie.write` | 仅 dmaWrite 可用。输入 id、Base64 数据 data。返回 written 和实际 time |
| `pcie.generate` | 仅 generate 可用。输入 id、protocol 和 data，返回 accepted。需用独立记录校对对端结果 |
| `pcie.close` | 释放订阅、句柄和采集资源。收到 EOF 或程序异常终止时也要释放 |

family 可取 `xdma`、`qdma`、`intel`、`endpoint` 或 `analyzer`。设备能力相互独立，`dmaRead`、`dmaWrite` 表示主机数据，`transactions` 表示设备事务，`tlp` 和 `dllp` 表示链路记录，`generate` 表示报文生成。每条记录使用 channel 区分 dma、transaction、link、generator。direction 为 rx 或 tx，protocol 为 raw、tlp 或 dllp，data 为 Base64 字节，time 为十进制纳秒字符串。无时间来源时返回 null。DMA 负载必须使用 raw。不得给普通 DMA 数据伪造链路时间和协议类型。

## 独立面板

插件清单中声明 `service:instruments`，用户安装后仍需对每次请求单独确认。服务提供两个方法。第一个只取得当前选中的一条记录，第二个将数据写入本机面板的发送草稿。插件不能借此创建连接、读取连接凭据或自动发包。

```js
DW.onCommand('read', async () => {
  const packet = await DW.service('instruments', 'selected', {panel: 'lab-network'})
  DW.status(packet.protocol + ' · ' + packet.bytes.length + ' B')
})
DW.onCommand('prepare', async () => {
  await DW.service('instruments', 'draft', {panel: 'lab-serial', bytes: [0x41, 0x42]})
})
```

可选面板为 `lab-network`、`lab-serial` 和 `lab-pcie`。单次插件共享限制为 1 MiB。大文件直接使用抓包文件导出。
