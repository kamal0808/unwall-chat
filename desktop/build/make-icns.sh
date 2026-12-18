#!/bin/sh
# macOS only: icon.svg -> icon.icns via qlmanage, sips, iconutil
set -e; cd "$(dirname "$0")"; rm -rf t icon.iconset; mkdir t icon.iconset
qlmanage -t -s 1024 -o t icon.svg >/dev/null 2>&1
for s in 16 32 128 256 512; do
  sips -z $s $s t/icon.svg.png --out icon.iconset/icon_${s}x${s}.png >/dev/null
  sips -z $((s*2)) $((s*2)) t/icon.svg.png --out icon.iconset/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns icon.iconset -o icon.icns; rm -rf t icon.iconset
