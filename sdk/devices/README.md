# PCIe 适配器和面板数据接口

## 先验证适配器

1. 在桌面版工作区中准备 Python 3.9 或更高版本，把 `pcie_adapter.py` 放在工作区根目录。
2. 从 **工程 → PCIe 调试** 新建连接，类型选 **本地适配器**。选择设备系列，将 Python 可执行文件的绝对路径填入程序框，参数填 `["-I","-B","pcie_adapter.py"]`。检查程序和参数后再确认。
3. 选择 XDMA、QDMA、Intel 或自研端点，会得到只提供 DMA 回环的虚拟设备。发送 `00 FF 17 03` 应收到相同字节。链路采集和生成菜单应禁用。
4. 选择分析仪，第一条是对地址 `0x40000008` 的事务，第二条是序号 2748 的 ACK。可在 **生成测试报文** 中用 `00 00 0A BC` 验证虚拟发送端和接收端两条记录。真实设备不能据此判定已完成联合调试。

示例使用 Python 标准库，所有数据在进程内生成。程序不包含厂商驱动。生产环境适配器应根据具体板卡、驱动、软件授权和当前连接逐项声明能力。不要启动来源未知的适配器。独立程序运行在当前用户权限下。

## 传输协议

`digwriter.pcie/1` 使用 JSON-RPC 2.0、UTF-8、Content-Length 消息头和标准输入输出。接口返回错误时使用 JSON-RPC error，日志写标准错误。桌面端拒绝未知能力和与已选设备系列不一致的响应。

| 方法 | 约定 |
| --- | --- |
| `pcie.hello` | 输入 protocol、family 和 device 选择器。返回 protocol、family、device 唯一标识、driver、virtual 布尔值和 capabilities 数组 |
| `pcie.open` | 输入 id 和 inputOnly，为接收分配资源。禁止自动发送测试包 |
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
