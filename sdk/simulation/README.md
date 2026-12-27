# DigWriter 仿真适配器

[返回 HDL IDE](../../docs/guide/hdl.md) · [模型入口](model.cpp) · [构建示例](Makefile) · [会话服务](session.py) · [验证设计](debug_dut.sv)

DigWriter 可以启动本地模型，也可以附加到主动开放调试接口的任务。示例用 Verilator VPI 读写二态数字信号，Python 标准库负责会话、确认和流量控制。仅在受信任的本地工程中构建和运行模型。

## 构建与调试

1. 安装带 GNU Make、Verilator、C++ 编译器和 Python 3 的工具链。在 Windows 下可在仓库根目录使用 `tools/setup-hdl.ps1` 安装用户级工具，或通过 `DIGWRITER_HDL_ROOT` 指定已有 MSYS2 绝对路径。
2. 在 HDL IDE 选择“创建 Verilator 调试示例”。核对新目录 `DigWriter-Sim` 里的文件，在工程页构建 `dw-model`。也可以在 UCRT64 终端中进入示例目录，执行 `make dw-model`。
3. 在“仿真会话”中启动 `obj_dw/Vdw.exe`。未使用打包的 Python 时，可选“自定义适配器”，程序使用可信的 Python 解释器，参数为 `["-I","-B","DigWriter-Sim/session.py","DigWriter-Sim/obj_dw/Vdw.exe"]`，参数中的相对路径以当前工程根目录为准。Linux 使用 `obj_dw/Vdw`。
4. 选择 `TOP.clk`，半周期填 5。先单步两次，再把 `TOP.rst_n`、`TOP.enable` 设为 1，`TOP.stimulus` 设为 `0x34`。订阅 `debug_dut.state` 并设值为 1 的断点，运行到 100。示例在 15 ns 命中 CAPTURE。
5. 暂停时将 `debug_dut.held` 强制为 `0x42`，输出随之改变。解除后输出回到 `0x6E`。把地址设为 4，再从数组工具读写 `debug_dut.ram[4]`。模型后续的写入仍然生效。

接入自有工程时，把 `model.cpp` 和 `dw-model` 目标并入受信任的构建规则，按工程修改 `TOP`、`SOURCES`、时间单位与可见信号。使用内含延时的测试平台时关闭外部时钟。示例的 `--public-flat-rw` 便于探索小设计，大工程应优先标记所需变量并验证生成时钟行为。只有显式标记为可强制的对象才提供 Force 和 Release。数值存入后会调用模型求值。参考 [Verilator VPI](https://verilator.org/guide/latest/connecting.html)、[forceable](https://verilator.org/guide/latest/extensions.html) 和 [编译选项](https://verilator.org/guide/latest/exe_verilator.html)。

## 附加和重连

在模型目录自行运行 `python -I -B session.py --listen obj_dw/Vdw.exe`。终端首行给出一次会话的端口和密钥。只监听本机回环地址，一次接受一个控制端。选择“附加”，输入这两项。密钥不要写入 Makefile、截图、提交或日志。适配器不会安装系统服务。

在 Linux 远端运行时，先连接 SSH 工作区，在其终端里进入已授权的调试工程，用 `make dw-model` 构建，再使用 `python3 -I -B session.py --listen obj_dw/Vdw` 启动。打开 **仿真 → 附加到已有仿真**，在 **仿真所在位置** 选择已验证的工作区，填写该机的回环端口和密钥。工作台只为该次连接创建临时 SSH 转发，断开时移除。工作区连接改变后，只尝试重新附加到身份一致的单一连接。需要 SSH 服务端允许本地端口转发。

断开时适配器暂停模型，保留模型、强制值和未确认事件。原窗口重新连接会校验任务标识与信号目录，并接续最后确认的序号。若重新启动桌面应用，只能从尚未确认的数据和当前快照开始，旧的完整记录需事先导出。选择“结束”会结束目标进程。普通 Launch 的子进程随宿主关闭。不要对未提供接口的仿真器进程使用附加功能。

## 自定义协议 digwriter.sim/1

使用 UTF-8 JSON-RPC 2.0，帧头为 `Content-Length` 字节数，空行分隔头和正文。标准输出仅写协议，日志写标准错误。时间用十进制整数字符串，`precision` 是秒单位的十进制指数。每个信号具有稳定编号、完整实例名和位宽。目录还描述是否可写、可强制及数组范围。

|方法|目的|
|---|---|
|`session.hello`|声明 `protocol`，附加时带 `key`，返回会话标识、能力、时间、目录与确认位置。|
|`session.clock`、`session.watch`|配置外部半周期，按编号更新采样集合。新订阅会发送快照。|
|`session.resume`、`session.step`、`session.pause`|继续、运行至可选的 `until` 刻度、推进一次、暂停。|
|`session.breakpoints`|按 `pin`、`bits` 配置进入条件，每个信号保留一个值条件。|
|`session.poll`|传入已确认的 `after`，返回 `[序号,时间,[[编号,位串]]]` 的批次。位串高位在前。未确认数据可再次请求。|
|`session.read`、`session.write`|读取或存入暂停模型的值。|
|`session.force`、`session.release`|在支持的对象上强制及释放。|
|`session.memory`|为指定一维数组下标返回一个可订阅信号。|
|`session.detach`、`session.close`|断开保留任务，或明确结束任务。|

采样积压超过高水位时生产端等待读取。桌面采样段达到内存预算时会请求暂停。导出 VCD 保留同一时刻的顺序，停止订阅造成的空缺用未知值表示。所附模型和桥接代码为 MIT 许可。Verilator、GNU Make、Python 等外部工具遵循各自的许可证。
