#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Install the AI Assistant chat app (the part outside GNOME Shell).
#
#   scripts/install-app.sh                    for this user, into ~/.local
#   sudo scripts/install-app.sh --prefix /usr system wide
#   scripts/install-app.sh --uninstall        remove the user install
#   --destdir DIR                             stage into DIR (packaging)
#
# Layout under PREFIX:
#   share/ai-assistant/        the app (GJS sources, icons, schema, translations)
#   bin/ai-assistant           launcher
#   share/applications/        .desktop entry (D-Bus activatable)
#   share/dbus-1/services/     D-Bus service, so the extension can start it
#   share/icons/hicolor/       app icon
set -euo pipefail
for tool in gjs glib-compile-schemas; do
    command -v "$tool" >/dev/null || { echo "AI Assistant needs \"$tool\" (packages gjs and libglib2.0-bin on Ubuntu)." >&2; exit 1; }
done
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_ID=io.github.wwardaww.AIAssistant
DOMAIN=geminiaiubuntu
PREFIX="$HOME/.local"
DESTDIR=""
UNINSTALL=0
while (( $# )); do
    case "$1" in
        --prefix) PREFIX="$2"; shift 2 ;;
        --destdir) DESTDIR="$2"; shift 2 ;;
        --uninstall) UNINSTALL=1; shift ;;
        *) echo "unknown option: $1" >&2; exit 1 ;;
    esac
done

BASE="$DESTDIR$PREFIX"
SHARE="$BASE/share/ai-assistant"
FILES=(
    "$BASE/bin/ai-assistant"
    "$BASE/share/applications/$APP_ID.desktop"
    "$BASE/share/dbus-1/services/$APP_ID.service"
    "$BASE/share/icons/hicolor/scalable/apps/$APP_ID.svg"
)

if (( UNINSTALL )); then
    rm -rf "$SHARE"
    rm -f "${FILES[@]}"
    echo "Removed AI Assistant from $PREFIX"
    exit 0
fi

rm -rf "$SHARE"
mkdir -p "$SHARE/app/backends" "$SHARE/core" "$SHARE/prefs" "$SHARE/schemas" "$SHARE/data" \
    "$BASE/bin" "$BASE/share/applications" "$BASE/share/dbus-1/services" \
    "$BASE/share/icons/hicolor/scalable/apps"

cp "$ROOT"/app/*.js "$ROOT"/app/*.css "$SHARE/app/"
cp "$ROOT"/app/backends/*.js "$SHARE/app/backends/"
rm -f "$SHARE/app/backends/fake.js"   # development only
# Shared with the extension: providers, keys, Markdown.
cp -r "$ROOT"/core/. "$SHARE/core/"
cp -r "$ROOT"/prefs/. "$SHARE/prefs/"
cp -r "$ROOT/data/icons" "$SHARE/data/"
cp "$ROOT/LICENSE" "$SHARE/"
# The app reads the same settings as the extension, from its own copy.
cp "$ROOT"/schemas/*.gschema.xml "$SHARE/schemas/"
glib-compile-schemas "$SHARE/schemas"
# Release tarballs ship compiled translations; a checkout compiles them.
if [[ -d "$ROOT/locale" ]]; then
    cp -r "$ROOT/locale" "$SHARE/"
elif command -v msgfmt >/dev/null; then
    for po in "$ROOT"/po/*.po; do
        [[ -e "$po" ]] || continue
        lang="$(basename "$po" .po)"
        mkdir -p "$SHARE/locale/$lang/LC_MESSAGES"
        msgfmt -o "$SHARE/locale/$lang/LC_MESSAGES/$DOMAIN.mo" "$po"
    done
fi

cat > "$BASE/bin/ai-assistant" <<SH
#!/bin/sh
exec gjs -m "$PREFIX/share/ai-assistant/app/main.js" "\$@"
SH
chmod 755 "$BASE/bin/ai-assistant"

cat > "$BASE/share/dbus-1/services/$APP_ID.service" <<SVC
[D-BUS Service]
Name=$APP_ID
Exec=$PREFIX/bin/ai-assistant --gapplication-service
SVC

cat > "$BASE/share/applications/$APP_ID.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=AI Assistant
Comment=Chat with an AI assistant
Exec=$PREFIX/bin/ai-assistant
Icon=$APP_ID
Terminal=false
Categories=Utility;
Keywords=AI;chat;assistant;gemini;claude;llm;
StartupNotify=true
DBusActivatable=true
StartupWMClass=$APP_ID
DESKTOP

cp "$ROOT/data/icons/hicolor/scalable/apps/$APP_ID.svg" "$BASE/share/icons/hicolor/scalable/apps/"

if [[ -z "$DESTDIR" ]]; then
    update-desktop-database -q "$BASE/share/applications" 2>/dev/null || true
    gtk-update-icon-cache -q -t "$BASE/share/icons/hicolor" 2>/dev/null || true
fi
echo "Installed AI Assistant into $PREFIX"
