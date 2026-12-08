#!/usr/bin/env bash
# Publish the GitHub release for the current version. CI runs this on every
# push to main, after scripts/build.sh ubuntu release has filled dist/.
#
#   scripts/publish-release.sh            publish (needs gh and GH_TOKEN)
#   scripts/publish-release.sh --dry-run  only print what it would do
#
# Version and tag:
#   The version is VERSION in app/config.js. Both metadata.json files must
#   have the same version-name, or this stops. The tag keeps the scheme of
#   the older releases (1.1, 2.5 ... 3.0): a trailing ".0" is dropped, so
#   3.0.0 -> 3.0, 3.1.0 -> 3.1, 3.0.1 -> 3.0.1.
#
#   New version (no release with that tag yet): a new release is created at
#   this commit, marked latest, with the notes from the version's CHANGES.md
#   section plus the install instructions.
#   Same version as the latest release: that release is refreshed. Its tag
#   moves to this commit, the assets are replaced, and it stays latest. The
#   release text is left as it is, so edits made on GitHub are kept.
#
# Assets (the installer downloads releases/latest/download/<name>, so the
# names must not change): install.sh, ai-assistant-app.tar.gz,
# ai-assistant_<version>_all.deb and the three extensions.gnome.org zips.
# Uploading the zips to extensions.gnome.org stays manual (docs/RELEASE.md).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
DRY_RUN=0
[[ "${1:-}" == --dry-run ]] && DRY_RUN=1

run() {
    if (( DRY_RUN )); then
        printf 'would run:'; printf ' %q' "$@"; printf '\n'
    else
        "$@"
    fi
}

VERSION="$(sed -n "s/^export const VERSION = '\(.*\)';/\1/p" "$ROOT/app/config.js")"
[[ -n "$VERSION" ]] || { echo "no VERSION in app/config.js" >&2; exit 1; }
for meta in "$ROOT/extension/metadata.json"; do
    name="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version-name"])' "$meta")"
    if [[ "$name" != "$VERSION" ]]; then
        echo "version mismatch: app/config.js has $VERSION, ${meta#"$ROOT/"} has $name" >&2
        exit 1
    fi
done
TAG="${VERSION%.0}"

ASSETS=(
    "$DIST/install.sh"
    "$DIST/ai-assistant-app.tar.gz"
    "$DIST/ai-assistant_${VERSION}_all.deb"
    "$DIST/ai-assistant-ubuntu-24.04-gnome-46-49.zip"
    "$DIST/ai-assistant-ubuntu-26.04-gnome-50.zip"
)
for f in "${ASSETS[@]}"; do
    [[ -f "$f" ]] || { echo "missing ${f#"$ROOT/"}; run scripts/build.sh ubuntu release first" >&2; exit 1; }
done

REPO="${GITHUB_REPOSITORY:-wwardaww/gnome-gemini-ai}"
SHA="${GITHUB_SHA:-$(git -C "$ROOT" rev-parse HEAD)}"
echo "version $VERSION, tag $TAG, commit $SHA"

notes() {
    # The "## <version>" section of CHANGES.md, without its heading.
    local section
    section="$(awk -v v="$VERSION" '
        /^## / { if (found) exit; split($0, w, " "); if (w[2] == v) { found = 1; next } }
        found' "$ROOT/CHANGES.md" | sed '/./,$!d')"
    if [[ -n "${section//[[:space:]]/}" ]]; then
        printf '%s\n' "$section"
    else
        printf 'See [CHANGES.md](https://github.com/%s/blob/main/CHANGES.md).\n' "$REPO"
    fi
    cat <<NOTES

## Install

You need the extension, and optionally the app for the full window.

**Extension:** install it from [extensions.gnome.org](https://extensions.gnome.org/extension/6834/gemini-ai/). The \`ai-assistant-ubuntu-*.zip\` files below are the same builds, for installing by hand with \`gnome-extensions install --force <zip>\`.

**App, one line, any distribution, no root:**
\`\`\`bash
curl -fsSL https://github.com/$REPO/releases/latest/download/install.sh | bash
\`\`\`

**App on Ubuntu 24.04 and 26.04 (.deb):** download \`ai-assistant_${VERSION}_all.deb\` below, then run:
\`\`\`bash
sudo apt install ./ai-assistant_${VERSION}_all.deb
\`\`\`
NOTES
}

if gh api "repos/$REPO/releases/tags/$TAG" >/dev/null 2>&1; then
    echo "release $TAG exists: moving the tag to $SHA and replacing the assets"
    run gh api -X PATCH "repos/$REPO/git/refs/tags/$TAG" -f sha="$SHA" -F force=true --silent
    run gh release upload "$TAG" "${ASSETS[@]}" --repo "$REPO" --clobber
    # Drop assets that are no longer built (e.g. the old GNOME 42-44 zip).
    keep=" $(for f in "${ASSETS[@]}"; do printf '%s ' "$(basename "$f")"; done)"
    while read -r asset; do
        [[ -n "$asset" && "$keep" != *" $asset "* ]] && run gh release delete-asset "$TAG" "$asset" --repo "$REPO" --yes
    done < <(gh release view "$TAG" --repo "$REPO" --json assets --jq '.assets[].name')
    run gh release edit "$TAG" --repo "$REPO" --draft=false --prerelease=false --latest
else
    echo "new release $TAG"
    notes_file="$(mktemp)"
    notes > "$notes_file"
    if (( DRY_RUN )); then
        echo "--- release notes ---"; cat "$notes_file"; echo "---"
    fi
    # A leftover tag without a release would otherwise keep its old commit.
    if gh api "repos/$REPO/git/ref/tags/$TAG" >/dev/null 2>&1; then
        run gh api -X PATCH "repos/$REPO/git/refs/tags/$TAG" -f sha="$SHA" -F force=true --silent
    fi
    run gh release create "$TAG" "${ASSETS[@]}" --repo "$REPO" --target "$SHA" \
        --title "AI Assistant $VERSION" --notes-file "$notes_file" --latest
    rm -f "$notes_file"
fi
