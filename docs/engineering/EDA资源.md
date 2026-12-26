# ZiroEDA 本地资源与 KiCad 示例

**使用者** 可以从 ZiroEDA 面板的示例列表打开 ECC83。它是一份现成的放大器设计，适合练习从工程管理器切换到原理图和 PCB。操作见[工程工具](../guide/tools.md)。随包示例和 Atlas 互相独立。在线库、远程工程和其他示例可能仍需要网络。使用内部工程前先核对目标路径、服务配置和组织要求。

## 资源和来源

|内容|本轮可核对的来源|本地位置|
|---|---|---|
|ZiroEDA 设计器|[源码](https://github.com/ZiroEDA/ziro-designer) 与本机构建所用的 [`344cabed`](https://github.com/ZiroEDA/ziro-designer/tree/344cabed4c85382e3cec20ea81d1e7b79b4ff39d)|`ui/vendor/ziroeda/`|
|ECC83 工程|The KiCad Developers 的 [KiCad 演示目录](https://gitlab.com/kicad/code/kicad/-/tree/master/demos)，随设计器的 [示例说明](https://github.com/ZiroEDA/ziro-designer/tree/344cabed4c85382e3cec20ea81d1e7b79b4ff39d/designer/public/demos) 标明 GPL-3.0-or-later|`ui/demos/`|
|符号、封装和模板|设计器自带内容与 [KiCad v7 符号库](https://gitlab.com/kicad/libraries/kicad-symbols/-/tree/1d1398a66747f3594b8ad1d1872ef5b91d565bee) 补充内容|`ui/symbols/`、`ui/footprints/` 与 `ui/templates/`|

设计器保留 [GPL 正文](../../licenses/ziroeda/LICENSE) 和 [上游第三方说明](../../licenses/ziroeda/NOTICE.md)。KiCad 资源库有独立的 [CC BY-SA 4.0 与例外说明](../../licenses/ziroeda/kicad-libraries.md)。该例外区分工程设计和库集合的再分发，参见 [KiCad 官方许可页](https://www.kicad.org/libraries/license/)。本仓库的截图来自本地应用，未使用在线账号。

## 从干净的源码副本准备

仓库忽略上述大型构建目录。仅编译主程序不能自动补齐这些资源。已有完整资源的开发目录无需重复构建。以下命令在全新的仓库根目录用 Bash 执行，需要 Git、Node、pnpm、Python 和预先准备好的依赖或网络。准备这份工作版时采用上表两个检出版本，其他分支的资源和许可可能不同。

```bash
git clone https://github.com/ZiroEDA/ziro-designer.git ../_eda_src
git -C ../_eda_src checkout --detach 344cabed4c85382e3cec20ea81d1e7b79b4ff39d
git clone --branch v7 --single-branch https://gitlab.com/kicad/libraries/kicad-symbols.git ../_kicad_sym
git -C ../_kicad_sym checkout --detach 1d1398a66747f3594b8ad1d1872ef5b91d565bee
bash tools/build-ziroeda.sh
```

若已有两个检出目录，先核对本地修改和提交，再设置 `ZIROEDA_SRC` 与 `KICAD_SYMBOLS_SRC` 指向相应目录。脚本重新生成设计器目录，并在站点根目录补齐缺失的资源。不要把自己的设计保存在这些目录。不要给离线发行构建注入云账号或服务配置。

1. 检查 `ui/vendor/ziroeda/index.html` 以及上述四个站点根目录的 `index.json`，确认索引指向的文件也一起复制。
2. 执行[编译命令](../guide/development.md)。打开 **硬件开发 → ZiroEDA**，从启动器选择 ECC83，再打开 `ecc83-pp.kicad_sch`。确认工程树、图纸和元件文字正确显示。
3. 修改库或设计器后重建桌面程序。使用隔离版 `guideziro` 场景复核。保留对应源码、构建选项与第三方声明，以便重新构建和检查交付材料。

本次检查使用已有的本地构建，核对过设计器入口和示例说明的 SHA-256，并在桌面版打开过 ECC83。没有从网络重新克隆和编译上游项目，也没有用该示例验证制板输出。
