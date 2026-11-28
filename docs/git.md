# Git 侧栏与协作作者

TechWriter 1.15.0-beta.10 增加了基于系统 `git` 命令的版本管理侧栏，以及基于本地用户资料的作者标签。

## 1. 打开 Git 面板

左侧活动栏点击 Git 图标。工作区可以是仓库根目录，也可以是仓库中的子目录；TechWriter 会向上查找最近的 `.git`，并在面板顶部同时显示仓库根和工作区相对位置。

当前不做 `git init` / `git clone`。请先用系统 Git 准备好仓库。

## 2. 变更与提交

- 「变更」列出 `git status` 的已暂存、未暂存和未跟踪文件，默认首次加载全选。
- 勾选要提交的文件，填写提交说明，点击「提交所选」。
- 提交使用本地用户资料中的姓名和邮箱，通过 `git -c user.name=... -c user.email=... commit` 完成，不修改系统 Git 配置。
- 只提交勾选文件；删除文件同样支持。
- 「暂存全部」对应 `git stash push -u`，不是 `git add`。

## 3. 历史、切换与分支

- 「历史」显示当前分支的提交轨迹；勾选「所有分支与标签」可查看全部引用。
- 点击提交先查看 diff；弹窗中的「切换到此提交」执行 detached checkout。
- 切换分支/提交前，如果工作区有未提交修改，会提示「去提交 / 暂存并切换 / 取消」。
- 切换完成后重新加载已打开文档，已删除的文件会关闭对应标签。
- 只支持切换已有本地/远程跟踪分支，不在面板中新建或删除分支。

## 4. 同步

- 「获取」执行 `git fetch --prune`；打开工作区时也会自动 fetch。
- 远程有新提交时显示提示和 Git 角标。
- 「拉取」执行 `git pull --ff-only`；设置中可开启「打开工作区自动拉取」，默认关闭。
- 自动拉取只在工作区干净、仅落后、没有本地领先提交时执行；分叉或冲突会停止并显示原因，不自动合并。
- 「推送」推送当前分支；没有 upstream 时自动设置默认 remote（优先 `origin`）。

## 5. 用户资料与作者标签

设置 → 「用户与 Git」：

- 名字（必填）、邮箱、首字母、头像颜色。
- 头像只使用首字母 + 颜色，不支持上传图片。
- 提交作者使用本地资料；共享文件 `.techwriter/users.json` 只保存 id、姓名、首字母、颜色，不保存邮箱。

作者标签：

- 高亮/笔记、锚点、显式图谱节点/链接会记录创建者和创建时间。
- 编辑他人的内容会保留原作者，并记录最近编辑者。
- 旧数据没有作者时显示「未标注」。
- 文档标题/根节点显示 `.techwriter/docs/<doc>.json` 中的创建者和最后修改者；旧文档首次打开时用最近一次 Git 提交作者作为创建者。

## 6. 共享文件

会进入 Git 的文件：

```text
.techwriter/annotations/<doc>.json
.techwriter/docs/<doc>.json
.techwriter/users.json
.techwriter/graph.json
```

`library.db`、缓存和其他本机文件继续被 `.gitignore` 忽略。

注意：`graph.json` 是单一文件，多人同时修改同一条图谱时可能产生 Git 冲突；按文档拆分的标注和文档元数据冲突面更小。

## 7. 标注合并

保存标注时先读远端 `.techwriter/annotations/<doc>.json`：若远端 `updatedAt` 晚于本机上次读到的版本，则按 `id` 合并——本地删除优先、双方新增取并集、同 `id` 取 `updatedAt` 较新者——合并后提示一次「已合并其他协作者新增的标注」。实现见 `ui/js/collab.js`，测试见 `tools/test-collab-merge.js`。

文档元数据 `.techwriter/docs/<doc>.json` 同样按文件 updatedAt 判断是否需要先合并再写。

## 8. 当前限制

- 没有 clone / init / 图形化合并冲突解决。
- 没有 amend、GPG 签名、force push。
- Git 面板和作者 UI 已通过 headless DOM 验证，但本机 WebView2 无法建窗，未做真实窗口点击验证。
- 自动拉取开启后仍只做 `--ff-only`，不会自动 rebase/merge。
