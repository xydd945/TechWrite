#!/usr/bin/env bash
# 构建 ZiroEDA（浏览器版 KiCad 10）到 ui/vendor/ziroeda/
#
# 产物约 150MB（assets 83M / symbols 50M / fonts 12M），不进版本库：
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
# dist 里自带的只有 48 个精简库，这里补齐到官方全量 221 库 / 两万多个符号。
# 可选：KiCad 官方全量符号库（221 库 / 20723 符号 / 172 MB）。
# 默认关闭——ZiroEDA 打开工程时会把符号库整批读进内存，全量库实测首屏会卡在
# 「正在打开文档…」很久，48 个精简库才是能用的规模。要试就 ZIRO_EDA_FULL_SYMBOLS=1。
KICAD_SYM_SRC="${KICAD_SYMBOLS_SRC:-$(dirname "$ROOT")/_kicad_sym}"
if [ "${ZIRO_EDA_FULL_SYMBOLS:-0}" = "1" ]; then
  echo "==> 拉取 KiCad 官方 v7 符号库"
  if [ ! -d "$KICAD_SYM_SRC" ]; then
    git clone --depth 1 --branch v7 https://gitlab.com/kicad/libraries/kicad-symbols.git "$KICAD_SYM_SRC"
  fi
  echo "==> 安装全量符号库到 ui/symbols"
  rm -rf "$ROOT/ui/symbols"
  mkdir -p "$ROOT/ui/symbols"
  cp "$KICAD_SYM_SRC"/*.kicad_sym "$ROOT/ui/symbols/"
  python "$ROOT/tools/kicad_symbols_index.py" "$ROOT/ui/symbols"
else
  echo "==> 符号库保持 dist 自带的精简集（要用官方全量见脚本注释）"
fi

echo "==> 完成：$(du -sh "$ROOT/ui/vendor/ziroeda" | cut -f1)"
echo "    重新构建桌面端后即可离线使用（cargo build --release 会把它嵌进包里）。"
