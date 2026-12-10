#!/usr/bin/env sh
set -eu

data_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}
install_dir="$data_dir/markora"
applications_dir="$data_dir/applications"
icon_path="$data_dir/icons/hicolor/scalable/apps/markora.svg"

rm -f "$applications_dir/markora.desktop" "$icon_path"
rm -rf "$install_dir"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$applications_dir" >/dev/null 2>&1 || true
fi

printf 'Markora was removed from %s\n' "$install_dir"
