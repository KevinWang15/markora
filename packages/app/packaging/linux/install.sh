#!/usr/bin/env sh
set -eu

set_default=0
for arg in "$@"; do
  case "$arg" in
    --set-default) set_default=1 ;;
    -h|--help)
      printf 'Usage: ./install.sh [--set-default]\n'
      printf '  --set-default  Register Markora as the default handler for Markdown files (.md).\n'
      exit 0
      ;;
  esac
done

source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
data_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}
install_dir="$data_dir/markora"
applications_dir="$data_dir/applications"
icon_dir="$data_dir/icons/hicolor/scalable/apps"

mkdir -p "$install_dir" "$applications_dir" "$icon_dir"

if [ "$source_dir" != "$install_dir" ]; then
  cp -R "$source_dir/." "$install_dir/"
fi

cp "$source_dir/icon.svg" "$icon_dir/markora.svg"
escaped_exec=$(printf '%s' "$install_dir/Markora" | sed 's/[&|\\]/\\&/g')

sed \
  -e "s|@EXEC@|$escaped_exec|g" \
  "$source_dir/markora.desktop.template" \
  > "$applications_dir/markora.desktop"
chmod +x "$applications_dir/markora.desktop" "$install_dir/Markora"
if [ -f "$install_dir/uninstall.sh" ]; then
  chmod +x "$install_dir/uninstall.sh"
fi

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$applications_dir" >/dev/null 2>&1 || true
fi

if [ "$set_default" = "1" ] && command -v xdg-mime >/dev/null 2>&1; then
  xdg-mime default markora.desktop text/markdown text/x-markdown >/dev/null 2>&1 || true
  printf 'Registered Markora as default handler for Markdown files.\n'
fi

printf 'Markora was installed at %s\n' "$install_dir"
if [ "$set_default" = "0" ]; then
  printf 'Tip: re-run with --set-default to make Markora your default .md editor.\n'
fi
