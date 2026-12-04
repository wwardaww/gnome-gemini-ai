#!/usr/bin/env bash
# Build and install the right zip for this machine's GNOME Shell, for testing.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
major="$(gnome-shell --version | grep -oE '[0-9]+' | head -1)"
target=modern
if (( major < 45 )); then target=legacy; fi
"$ROOT/scripts/build.sh" "$target"
gnome-extensions install --force "$ROOT/dist/ai-assistant-$target.zip"
echo "Installed for GNOME $major ($target). Log out and back in (Wayland) or press Alt+F2, r (X11), then:"
echo "  gnome-extensions enable geminiaiubuntu@arda.com"
