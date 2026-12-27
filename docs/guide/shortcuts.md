[DigWriter](../../README.md) / [使用手册](README.md) / 快捷键

# 按当前焦点查快捷键

找不到命令时，点击编辑区，按 **Ctrl+Shift+P** 搜索菜单。也可以在 **帮助 → 帮助与关于** 搜索操作名称。

## 文件和导航

|按键|操作|
|---|---|
|`Ctrl+P`|打开已打开的标签、最近文件和工作区列表|
|`Ctrl+Tab` / `Ctrl+Shift+Tab`|下一个 / 上一个标签|
|`Ctrl+W` / `Ctrl+Shift+T`|关闭当前标签 / 恢复最近关闭的本地标签|
|`Ctrl+S`|保存当前文档。远程文件会写回远端|
|`Alt+←`|返回上一次跳转的位置|
|`Ctrl+Shift+F`|工作区检索。在终端里查找终端输出|
|`Ctrl+Shift+P`|打开命令面板。输入文字过滤，方向键选择，Enter 执行，`Ctrl+Enter` 固定|
|`Page Up` / `Page Down`|快速打开列表翻页，`Ctrl+Home` / `Ctrl+End` 到首尾|
|`Esc`|关闭当前浮层或对话框，在最大化组中还原布局|

## 编辑与查找

|按键|操作|
|---|---|
|`Ctrl+E`|在 Markdown 渲染与源码之间切换，从并排视图回到渲染|
|`Ctrl+B` / `Ctrl+I` / `Ctrl+U`|加粗、斜体、下划线|
|`/`|正文新行打开插入菜单|
|`Ctrl+V`|粘贴文本或截图。截图会保存在文档旁的 assets 目录|
|`Alt+Shift+F`|对齐 Markdown 表格|
|`Ctrl+Z`|撤销编辑。在图谱面板，可撤销图谱删除操作|
|`Ctrl+Y`|源码编辑器重做|
|`Ctrl+F` / `Ctrl+H`|当前视图查找 / 替换。可带入选区，替换支持正则捕获组|
|`F3` / `Shift+F3`|下一个 / 上一个匹配|
|`Alt+C` / `Alt+W` / `Alt+R`|在查找框中切换区分大小写、全字匹配和正则|
|`Ctrl+Alt+Enter`|在替换框中全部替换|
|`Ctrl+=` / `Ctrl+-` / `Ctrl+0`|放大、缩小或还原编辑区|
|`Ctrl+滚轮`|调整当前区域缩放，在终端内调终端字号|

## 停靠与分组

|按键|操作|
|---|---|
|`Ctrl+Alt+1…6`|按导航、数据、编辑区、终端、工具、资源的顺序聚焦分组|
|`Ctrl+Alt+←` / `Ctrl+Alt+→`|组内切换面板|
|`Ctrl+Alt+M`|最大化或还原当前组|
|`Ctrl+Alt+F`|浮动或收回当前面板|
|`Ctrl+Alt+R`|重置为写作布局|

## 图纸和长列表

|焦点|按键|操作|
|---|---|---|
|PDF 电路标签|单击 / `Shift+单击`|查看邻近线路 / 放大到标签细节|
|寄存器地址映射|方向键、`Home`、`End`、`Page Up`、`Page Down`|选择、展开和收起、跳到首尾、翻页。回车定位正文|
|图表面板|上下方向键、`Home`、`End`、`Page Up`、`Page Down`|浏览当前筛选结果。回车跳转，Tab 进入题注按钮|

## 终端、HDL 与 AI

|焦点|按键|操作|
|---|---|---|
|终端或工作台|<kbd>Ctrl</kbd> + <kbd>&#96;</kbd>|新建本地终端|
|终端或工作台|<kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>&#96;</kbd>|显示或隐藏终端面板|
|终端|`Ctrl+Shift+\`|分屏或合并。按住 Shift 点击另一个标签可选定配对|
|终端|`Ctrl+Shift+F`|查找回滚内容，`Ctrl+F` 仍由 Shell 处理|
|HDL 源码或结构树|`F12`|跳到定义|
|HDL 源码|`Ctrl+空格`|请求补全。上下移动，Enter 或 Tab 接受，Esc 取消。系统输入法可能占用此组合|
|HDL 源码|`Ctrl+悬停` / `Alt+点击`|显示定义信息 / 跳到定义|
|HDL IDE 面板|`Ctrl+Enter`|综合并仿真|
|波形图|`Ctrl+滚轮` / `Alt+滚轮`|时间缩放 / 水平平移|
|波形图|`Shift+滚轮` / `Alt+点击`|按信号调整高度 / 放置游标|
|较长的右键菜单|`/` / `Alt+点击`|查找命令 / 固定可置顶的面板命令|
|设置|`Ctrl+F` / `↑ ↓`|搜索设置 / 在匹配页间切换|
|AI 输入框|`Enter` / `Shift+Enter`|发送 / 换行|

[工作区](workspace.md) · [Markdown](writing.md) · [终端](terminals.md) · [HDL](hdl.md)
