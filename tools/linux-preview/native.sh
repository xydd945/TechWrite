#!/usr/bin/env bash
# Run from the repository root in a Linux build workspace.
set -euo pipefail
version=$(python3 -c 'import json; print(json.load(open("src-tauri/tauri.conf.json"))["version"])')
out="$PWD/dist/linux"
pkg=$(mktemp -d)
mkdir -p "$out" "$pkg/DEBIAN" "$pkg/usr/bin" "$pkg/usr/lib/dig-writer" "$pkg/usr/share/applications" "$pkg/usr/share/icons/hicolor/256x256/apps"
install -m755 src-tauri/target/release/dig-writer "$pkg/usr/bin/dig-writer"
install -m644 src-tauri/icons/icon.png "$pkg/usr/share/icons/hicolor/256x256/apps/dig-writer.png"
for name in digwriter-server ai-tools billion-context; do
  cp -R "src-tauri/resources/$name" "$pkg/usr/lib/dig-writer/"
done
cp -R licenses LICENSE THIRD_PARTY_NOTICES.md "$pkg/usr/lib/dig-writer/"
ln -s dig-writer "$pkg/usr/lib/DigWriter"
fc-match -f '%{family}\n' 'sans-serif:lang=zh-cn' | tee "$out/font.txt"
test -n "$(fc-list :lang=zh-cn family)"
cat > "$pkg/usr/share/applications/dig-writer.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=DigWriter
Comment=HDL, documentation and hardware analysis
Exec=dig-writer
Terminal=false
Icon=dig-writer
Categories=Development;Electronics;
DESKTOP
cat > "$pkg/DEBIAN/control" <<CONTROL
Package: dig-writer
Version: $version
Priority: optional
Section: devel
Architecture: amd64
Maintainer: DigWriter
Depends: libwebkit2gtk-4.1-0, libgtk-3-0, libssl3, libayatana-appindicator3-1, libxdo3, librsvg2-2, libglib2.0-0, libdbus-1-3, libgcc-s1, libc6, fonts-noto-cjk | fonts-wqy-zenhei
Description: DigWriter hardware development workbench (Linux preview)
CONTROL
ldd "$pkg/usr/bin/dig-writer" > "$out/runtime.txt"
if grep -q 'not found' "$out/runtime.txt"; then exit 1; fi
dpkg-deb --root-owner-group -Zgzip -z5 --build "$pkg" "$out/DigWriter_${version}_linux-amd64.deb"
tar -C "$pkg" -czf "$out/DigWriter_${version}_linux-x64.tar.gz" usr
(cd "$out" && sha256sum DigWriter_* > SHA256SUMS-linux.txt)
export HOME="$(mktemp -d)"
export DW_TEST_PATH="$pkg/usr/bin/dig-writer" DW_SCREEN="$out/smoke.png" LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
mkdir -p "$HOME/Documents/DigWriter"
cd "$HOME/Documents/DigWriter"
xvfb-run -a -s "-screen 0 1440x940x24" dbus-run-session -- bash -euc '
  "$DW_TEST_PATH" &
  pid=$!
  trap "kill $pid 2>/dev/null || true" EXIT
  for n in $(seq 1 35); do
    kill -0 "$pid"
    if xdotool search --onlyvisible --name DigWriter >/dev/null; then break; fi
    sleep 1
  done
  xdotool search --onlyvisible --name DigWriter >/dev/null
  sleep 6
  import -window root "$DW_SCREEN"
  test "$(identify -format "%k" "$DW_SCREEN")" -gt 100
  xdotool mousemove 318 20 click 1
  sleep 1
  import -window root "$(dirname "$DW_SCREEN")/menu.png"
  xdotool key Escape
  kill -0 "$pid"
'
