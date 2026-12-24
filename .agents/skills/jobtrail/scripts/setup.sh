#!/bin/sh
set -eu
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
inspect=false check=false scope=full
for flag in "$@"; do
  case "$flag" in
    --inspect) inspect=true ;;
    --check-only) check=true ;;
    --dashboard-only) scope=dashboard ;;
    --core-only) scope=core ;;
    --no-open) ;;
    *) echo "未知参数 $flag" >&2; exit 1 ;;
  esac
done

has_node() {
  command -v node >/dev/null && command -v npm >/dev/null &&
    node --no-warnings -e 'const [m,n]=process.versions.node.split(".").map(Number); if(m<22 || (m===22 && n<13)) process.exit(1); require("node:sqlite")' 2>/dev/null && npm --version >/dev/null 2>&1
}

if ! has_node; then
  version=24.24.0
  case "$(uname -m)" in
    arm64) arch=arm64; digest=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    x86_64) arch=x64; digest=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
    *) echo '暂不支持此处理器。' >&2; exit 1 ;;
  esac
  root="$HOME/.jobtrail/runtime"
  name="node-v$version-darwin-$arch"
  export PATH="$root/$name/bin:$PATH"
  if ! has_node; then
    if "$inspect"; then
      missing='"runtime"'
      pending=''
      if [ "$scope" != core ]; then pending='"dashboard"'; fi
      if [ "$scope" = full ]; then
        if command -v ego-browser >/dev/null || [ -x "$HOME/.local/share/ego/active_version_dir/ego-browser" ] || [ -d "/Applications/ego lite.app" ] || [ -d "$HOME/Applications/ego lite.app" ]; then
          pending="$pending,"'"egoBrowser"'
        else
          missing="$missing,"'"egoBrowser"'
        fi
      fi
      printf '{"status":"needs_install","missing":[%s],"pending":[%s]}\n' "$missing" "$pending"
      exit 0
    fi
    if "$check"; then echo '缺少可用的 Node.js 22.13+、npm 或 SQLite。' >&2; exit 1; fi
    [ "$(uname -s)" = Darwin ] || { echo '仅 macOS 支持自动安装此运行时。' >&2; exit 1; }
    echo '正在为 JobTrail 安装 Node.js 和 npm …'
    mkdir -p "$root"
    temp=$(mktemp -d "$root/.install.XXXXXXXX")
    trap 'rm -rf "$temp"' EXIT
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 180 \
      "https://nodejs.org/dist/v$version/$name.tar.gz" -o "$temp/node.tar.gz"
    (cd "$temp" && printf '%s  node.tar.gz\n' "$digest" | shasum -a 256 -c -)
    tar -xzf "$temp/node.tar.gz" -C "$temp"
    [ ! -e "$root/$name" ] || { echo '已有的专用 Node.js 环境不可用。' >&2; exit 1; }
    mv "$temp/$name" "$root/$name"
    rm -rf "$temp"
    trap - EXIT
    has_node || { echo 'Node.js 运行环境未通过复查。' >&2; exit 1; }
  fi
fi
exec node --disable-warning=ExperimentalWarning "$(dirname "$0")/setup.mjs" "$@"
