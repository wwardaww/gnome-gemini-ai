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
    mkdir -p "$out/app/backends" "$out/schemas" "$out/data" "$out/locale"

    cp "$src/extension.js" "$src/prefs.js" "$src/metadata.json" "$out/"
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
    cp "$ROOT"/app/*.js "$ROOT"/app/*.css "$out/app/"
    cp "$ROOT"/app/backends/*.js "$out/app/backends/"
    rm -f "$out/app/backends/fake.js"   # development only
    cp -r "$ROOT/data/icons" "$out/data/"
    cp "$ROOT"/schemas/*.gschema.xml "$out/schemas/"
    # GNOME 42-44 still needs the compiled schema in the zip; 45+ does not
    # (the app compiles its own copy if it is missing).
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

for t in "${TARGETS[@]}"; do
    if [[ "$t" == ubuntu ]]; then
        stage ubuntu22; stage ubuntu24; stage ubuntu26
    else
        stage "$t"
    fi
done
