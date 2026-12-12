#!/usr/bin/env bash
# 构建 ZiroEDA（浏览器版 KiCad 10）到 ui/vendor/ziroeda/
#
# 产物约 280MB（assets 83M / symbols 187M / fonts 12M），不进版本库：
# .gitignore 已忽略 ui/vendor/ziroeda/，首次克隆后跑一次本脚本即可。
#
# 依赖：git、node、pnpm。离线可用：不配任何 VITE_SUPABASE_* 时账号与云同步
# 自动关闭，打开/编辑 .kicad_pro、.kicad_sch、.kicad_pcb 全部在本地完成。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${ZIROEDA_SRC:-$(dirname "$ROOT")/_eda_src}"

if [ ! -d "$SRC/.git" ]; then
  echo "==> 克隆 ziro-designer 到 $SRC"
  git clone --depth 1 https://github.com/ZiroEDA/ziro-designer.git "$SRC"
fi

cd "$SRC"
echo "==> 安装依赖"
pnpm install

echo "==> 构建（base=./ 以便从子目录加载）"
cd designer
VITE_BASE=./ npx vite build

echo "==> 复制到 ui/vendor/ziroeda"
rm -rf "$ROOT/ui/vendor/ziroeda"
mkdir -p "$ROOT/ui/vendor"
cp -r dist "$ROOT/ui/vendor/ziroeda"

# ZiroEDA 运行时用根绝对路径取数据：/templates/index.json、/symbols/index.json、
# /demos/index.json、/footprints/index.json，index.json 里的 icon 也是 /templates/...
# 只放在 vendor/ziroeda/ 下会被 SPA fallback 回一张 HTML（HTTP 200），
# 表现为「选择工程模板」列表空白、原理图「选择符号（0 items loaded）」。
# 所以这几个目录必须同时出现在 web 根（= 本目录 ui/）。
echo "==> 同步数据目录到站点根"
# 只在目标缺失时复制：ui/symbols 已经换成 KiCad 官方 v7 全量库（221 个库 / 20723 个符号），
# 不能被 dist 里那 48 个精简库覆盖回去。
for d in templates demos symbols footprints; do
  if [ -d "$ROOT/ui/vendor/ziroeda/$d" ] && [ ! -d "$ROOT/ui/$d" ]; then
    cp -r "$ROOT/ui/vendor/ziroeda/$d" "$ROOT/ui/$d"
  fi
done

# KiCad 官方 v7 单文件符号库（v8 起改成 .kicad_symdir 一符号一文件，ZiroEDA 不认）。
# ZiroEDA 的离线回退库是 public/symbols（dist 里只有 48 个精简库），默认在这里
# 补齐到官方全量：221 库 / 21553 符号 / 187 MB。
#
# 补法＝**保留 dist 那 48 个转换过的库**（version 20241209 / 制表符缩进，已是
# ZiroEDA 原生格式，老工程引用的符号名以它为准），再把官方 v7 库里缺的 173 个
# 拷进来（`cp -n`，不覆盖）。两种排版 ZiroEDA 都能读，已用它自己的
# readSymbolLib 全扫验证：221 库 21553 符号逐个解析、数量与 index.json 一致。
#
# 代价：ZiroEDA 打开工程时会把符号库整批读进内存，全量库首屏明显变慢（单线程
# 解析实测 6.2 s，浏览器里走 worker 池但仍比 48 库慢；装机包也会因此大 ~137 MB）。
# 想要回精简版就 ZIRO_EDA_SLIM_SYMBOLS=1。
KICAD_SYM_SRC="${KICAD_SYMBOLS_SRC:-$(dirname "$ROOT")/_kicad_sym}"
if [ "${ZIRO_EDA_SLIM_SYMBOLS:-0}" = "1" ]; then
  echo "==> 符号库保持 dist 自带的精简集（48 个库）"
else
  echo "==> 拉取 KiCad 官方 v7 符号库"
  if [ ! -d "$KICAD_SYM_SRC" ]; then
    git clone --depth 1 --branch v7 https://gitlab.com/kicad/libraries/kicad-symbols.git "$KICAD_SYM_SRC"
  fi
  echo "==> 补齐 ui/symbols（保留 dist 的 48 库，缺的从官方 v7 拷入）"
  mkdir -p "$ROOT/ui/symbols"
  cp -n "$KICAD_SYM_SRC"/*.kicad_sym "$ROOT/ui/symbols/"
  python "$ROOT/tools/kicad_symbols_index.py" "$ROOT/ui/symbols"
fi

echo "==> 完成：$(du -sh "$ROOT/ui/vendor/ziroeda" | cut -f1)"
echo "    重新构建桌面端后即可离线使用（cargo build --release 会把它嵌进包里）。"
