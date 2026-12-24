#!/bin/sh
# Official distribution URLs from citrolabs/ego-lite, skills/ego-browser/scripts/install.sh.
set -eu
[ "$(uname -s)" = Darwin ] || exit 1
for app in "/Applications/ego lite.app" "$HOME/Applications/ego lite.app"; do
  if [ -d "$app" ]; then exec /usr/bin/open "$app"; fi
done
case "$(uname -m)" in
  arm64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) echo '暂不支持此处理器。' >&2; exit 1 ;;
esac
temp=$(mktemp -d "${TMPDIR:-/tmp}/jobtrail-ego.XXXXXXXX")
mount="$temp/disk"
cleanup() {
  if [ -d "$mount" ]; then
    /usr/bin/hdiutil detach "$mount" -quiet || return
  fi
  rm -rf "$temp"
}
trap cleanup EXIT
/usr/bin/curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 360 \
  "https://cdn.ego.app/setup/macos/$arch/egolite-fHoqgZ74bOEM.dmg" -o "$temp/ego.dmg"
/usr/bin/hdiutil attach "$temp/ego.dmg" -mountpoint "$mount" -nobrowse -readonly -quiet
source="$mount/ego lite.app"
[ -d "$source" ] && [ ! -L "$source" ] || { echo '未找到 ego lite 应用。' >&2; exit 1; }
/usr/bin/codesign --verify --deep --strict "$source"
/usr/sbin/spctl --assess --type execute "$source"
mkdir -p "$HOME/Applications"
target="$HOME/Applications/ego lite.app"
[ ! -e "$target" ] || exit 1
/usr/bin/ditto "$source" "$target"
/usr/bin/open "$target"
