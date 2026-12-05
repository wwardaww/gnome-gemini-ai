#!/usr/bin/env bash
# Build the extensions.gnome.org zips.
#   scripts/build.sh            -> dist/ai-assistant-legacy.zip (GNOME 42-44)
#                                  dist/ai-assistant-modern.zip (GNOME 45-50)
#   scripts/build.sh modern     -> only one of them
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
DOMAIN=geminiaiubuntu
TARGETS=("${@:-legacy modern}")
read -r -a TARGETS <<< "${TARGETS[*]}"

stage() {
    local target="$1" src out
    case "$target" in
        legacy) src="$ROOT/extension/legacy" ;;
        modern) src="$ROOT/extension/esm" ;;
        *) echo "unknown target: $target" >&2; exit 1 ;;
    esac
    out="$DIST/stage-$target"
    rm -rf "$out"
    mkdir -p "$out/app/backends" "$out/schemas" "$out/data" "$out/locale"

    cp "$src/extension.js" "$src/prefs.js" "$src/metadata.json" "$out/"
    cp "$ROOT/LICENSE" "$out/"
    cp "$ROOT"/app/*.js "$ROOT"/app/*.css "$out/app/"
    cp "$ROOT"/app/backends/*.js "$out/app/backends/"
    rm -f "$out/app/backends/fake.js"   # development only
    cp -r "$ROOT/data/icons" "$out/data/"
    cp "$ROOT"/schemas/*.gschema.xml "$out/schemas/"
    # GNOME 42-44 still needs the compiled schema in the zip; 45+ does not
    # (the app compiles its own copy if it is missing).
    if [[ "$target" == legacy ]]; then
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
    rm -f "$DIST/ai-assistant-$target.zip"
    (cd "$out" && zip -qr "$DIST/ai-assistant-$target.zip" .)
    echo "built dist/ai-assistant-$target.zip"
}

for t in "${TARGETS[@]}"; do
    stage "$t"
done
