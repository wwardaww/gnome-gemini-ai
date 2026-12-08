#!/usr/bin/env bash
# Build the extensions.gnome.org zips.
#   scripts/build.sh            -> dist/ai-assistant-legacy.zip (GNOME 42-44)
#                                  dist/ai-assistant-modern.zip (GNOME 45-50)
#   scripts/build.sh modern     -> only one of them
#   scripts/build.sh ubuntu     -> one zip per Ubuntu release, for uploading
#                                  to extensions.gnome.org one after another:
#        dist/ai-assistant-ubuntu-22.04-gnome-42-44.zip
#        dist/ai-assistant-ubuntu-24.04-gnome-45-49.zip
#        dist/ai-assistant-ubuntu-26.04-gnome-50.zip
#   scripts/build.sh deb        -> dist/ai-assistant_<version>_all.deb, the chat
#                                  app for Ubuntu 22.04, 24.04 and 26.04
#   scripts/build.sh release    -> the GitHub release assets for the app:
#                                  the .deb, dist/ai-assistant-app.tar.gz and
#                                  dist/install.sh (the curl | bash installer)
#
# The zips hold the GNOME Shell extension, which works on its own (compact
# chat and settings). The full window is the separate AI Assistant app
# (scripts/install-app.sh, or the .deb) that the extension starts over D-Bus.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
DOMAIN=geminiaiubuntu
TARGETS=("${@:-legacy modern}")
read -r -a TARGETS <<< "${TARGETS[*]}"

stage() {
    local target="$1" src out versions="" suffix="" name="ai-assistant-$1"
    case "$target" in
        legacy) src="$ROOT/extension/legacy" ;;
        modern) src="$ROOT/extension/esm" ;;
        ubuntu22) src="$ROOT/extension/legacy"; versions='["42", "43", "44"]'; suffix='u22'; name=ai-assistant-ubuntu-22.04-gnome-42-44 ;;
        ubuntu24) src="$ROOT/extension/esm"; versions='["45", "46", "47", "48", "49"]'; suffix='u24'; name=ai-assistant-ubuntu-24.04-gnome-45-49 ;;
        ubuntu26) src="$ROOT/extension/esm"; versions='["50"]'; suffix='u26'; name=ai-assistant-ubuntu-26.04-gnome-50 ;;
        *) echo "unknown target: $target" >&2; exit 1 ;;
    esac
    out="$DIST/stage-$target"
    rm -rf "$out"
    mkdir -p "$out/schemas" "$out/data/icons/hicolor/scalable/apps" "$out/locale"

    cp "$src/extension.js" "$src/prefs.js" "$src/metadata.json" "$out/"
    # The compact chat and the settings (shared with the app). GNOME 42-44
    # gets them converted to legacy imports.
    if [[ "$src" == "$ROOT/extension/legacy" ]]; then
        python3 "$ROOT/scripts/sync-legacy.py" --core "$out"
    else
        cp -r "$ROOT/core" "$out/"
    fi
    if [[ -n "$versions" ]]; then
        # Each upload gets its own version-name, e.g. "3.0.0 u24". EGO only
        # allows letters, digits, dots and spaces there (no "-"), up to 16.
        python3 - "$out/metadata.json" "$versions" "$suffix" <<'PY'
import json, re, sys
path, versions, suffix = sys.argv[1], json.loads(sys.argv[2]), sys.argv[3]
meta = json.load(open(path))
meta['shell-version'] = versions
name = f"{meta['version-name']} {suffix}"
assert re.fullmatch(r'(?!^[. ]+$)[a-zA-Z0-9 .]{1,16}', name), name
meta['version-name'] = name
open(path, 'w').write(json.dumps(meta, indent=2, ensure_ascii=False) + '\n')
PY
    fi
    cp "$ROOT/LICENSE" "$out/"
    # Only the top bar icon; the app has its own icons.
    cp "$ROOT/data/icons/hicolor/scalable/apps/ai-assistant-symbolic.svg" "$out/data/icons/hicolor/scalable/apps/"
    cp "$ROOT"/schemas/*.gschema.xml "$out/schemas/"
    # GNOME 42-44 still needs the compiled schema in the zip; 45+ does not.
    if [[ "$src" == "$ROOT/extension/legacy" ]]; then
        glib-compile-schemas "$out/schemas"
    fi

    for po in "$ROOT"/po/*.po; do
        [[ -e "$po" ]] || continue
        local lang
        lang="$(basename "$po" .po)"
        mkdir -p "$out/locale/$lang/LC_MESSAGES"
        msgfmt --check -o "$out/locale/$lang/LC_MESSAGES/$DOMAIN.mo" "$po"
    done

    mkdir -p "$DIST"
    rm -f "$DIST/$name.zip"
    (cd "$out" && zip -qr "$DIST/$name.zip" .)
    echo "built dist/$name.zip"
}

# The chat app as a Debian package (architecture independent, plain GJS).
build_deb() {
    local version stage deb
    version="$(sed -n "s/^export const VERSION = '\(.*\)';/\1/p" "$ROOT/app/config.js")"
    stage="$DIST/stage-deb"
    deb="$DIST/ai-assistant_${version}_all.deb"
    rm -rf "$stage"
    "$ROOT/scripts/install-app.sh" --prefix /usr --destdir "$stage" >/dev/null
    mkdir -p "$stage/DEBIAN" "$stage/usr/share/doc/ai-assistant"
    cp "$ROOT/LICENSE" "$stage/usr/share/doc/ai-assistant/copyright"
    cat > "$stage/DEBIAN/control" <<CONTROL
Package: ai-assistant
Version: $version
Architecture: all
Maintainer: wwardaww <https://github.com/wwardaww>
Section: gnome
Priority: optional
Homepage: https://github.com/wwardaww/gnome-gemini-ai
Depends: gjs (>= 1.72), gir1.2-gtk-4.0, gir1.2-adw-1, gir1.2-soup-3.0 | gir1.2-soup-2.4
Recommends: gir1.2-secret-1, xdg-desktop-portal-gnome
Suggests: gnome-shell-extension-manager
Installed-Size: $(du -sk "$stage/usr" | cut -f1)
Description: AI assistant for the GNOME desktop
 A native GTK 4 / libadwaita chat app for Gemini, Claude (API or your own
 Claude Code) and local models through LM Studio, Ollama or any OpenAI
 compatible server. Used by the "AI Assistant" GNOME Shell extension for
 its top bar chat, and usable on its own.
CONTROL
    find "$stage" -type d -exec chmod 755 {} +
    find "$stage/usr" -type f -exec chmod 644 {} +
    chmod 755 "$stage/usr/bin/ai-assistant"
    mkdir -p "$DIST"
    dpkg-deb --root-owner-group --build "$stage" "$deb" >/dev/null
    echo "built ${deb#"$ROOT/"}"
}

# The app sources with compiled translations, for scripts/install.sh.
build_tarball() {
    local stage="$DIST/stage-tar/ai-assistant-app" lang po
    rm -rf "$DIST/stage-tar"
    mkdir -p "$stage/scripts"
    cp -r "$ROOT/app" "$ROOT/core" "$ROOT/data" "$ROOT/schemas" "$stage/"
    rm -f "$stage/app/backends/fake.js" "$stage/schemas/gschemas.compiled"
    cp "$ROOT/scripts/install-app.sh" "$stage/scripts/"
    cp "$ROOT/LICENSE" "$ROOT/README.md" "$stage/"
    for po in "$ROOT"/po/*.po; do
        [[ -e "$po" ]] || continue
        lang="$(basename "$po" .po)"
        mkdir -p "$stage/locale/$lang/LC_MESSAGES"
        msgfmt --check -o "$stage/locale/$lang/LC_MESSAGES/$DOMAIN.mo" "$po"
    done
    mkdir -p "$DIST"
    tar -czf "$DIST/ai-assistant-app.tar.gz" -C "$DIST/stage-tar" ai-assistant-app
    cp "$ROOT/scripts/install.sh" "$DIST/install.sh"
    echo "built dist/ai-assistant-app.tar.gz and dist/install.sh"
}

for t in "${TARGETS[@]}"; do
    if [[ "$t" == release ]]; then
        build_deb
        build_tarball
    elif [[ "$t" == deb ]]; then
        build_deb
    elif [[ "$t" == ubuntu ]]; then
        stage ubuntu22; stage ubuntu24; stage ubuntu26
    else
        stage "$t"
    fi
done
