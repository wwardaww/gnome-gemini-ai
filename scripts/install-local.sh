#!/usr/bin/env bash
# Install the chat app (for this user, ~/.local) and the right extension zip
# for this machine's GNOME Shell, for testing from a checkout.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
"$ROOT/scripts/install-app.sh"
major="$(gnome-shell --version | grep -oE '[0-9]+' | head -1)"
target=modern
if (( major < 46 )); then echo "GNOME $major is not supported (46 or newer)" >&2; exit 1; fi
"$ROOT/scripts/build.sh" "$target"
gnome-extensions install --force "$ROOT/dist/ai-assistant-$target.zip"
echo "Installed for GNOME $major ($target). Log out and back in (Wayland) or press Alt+F2, r (X11), then:"
echo "  gnome-extensions enable geminiaiubuntu@arda.com"
