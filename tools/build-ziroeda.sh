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
for d in templates demos symbols footprints; do
  if [ -d "$ROOT/ui/vendor/ziroeda/$d" ]; then
    rm -rf "$ROOT/ui/$d"
    cp -r "$ROOT/ui/vendor/ziroeda/$d" "$ROOT/ui/$d"
  fi
done

echo "==> 完成：$(du -sh "$ROOT/ui/vendor/ziroeda" | cut -f1)"
echo "    重新构建桌面端后即可离线使用（cargo build --release 会把它嵌进包里）。"
