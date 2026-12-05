#!/usr/bin/env bash
# Regenerate po/geminiaiubuntu.pot and merge it into every translation.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
xgettext --from-code=UTF-8 --language=JavaScript -k_ --add-comments=Translators \
    --package-name="Desktop AI Assistant" -o po/geminiaiubuntu.pot \
    app/*.js app/backends/*.js extension/esm/*.js extension/legacy/*.js
for po in po/*.po; do
    [[ -e "$po" ]] || continue
    msgmerge -q --update --backup=none "$po" po/geminiaiubuntu.pot
done
