# Releasing to extensions.gnome.org (EGO)

## Identity (do not change)

| What | Value | Why |
|---|---|---|
| UUID | `geminiaiubuntu@arda.com` | EGO cannot change a UUID. A new UUID is a new extension, and the ~16k existing users would get no update. |
| Settings schema | `org.gnome.shell.extensions.geminiaiubuntu` | Keeps every user's settings. The old plain-text API key is moved to the keyring on first start. |
| Gettext domain | `geminiaiubuntu` | Matches the schema; translators keep their work. |

Only the display name changes: **AI Assistant** (`name` in both `metadata.json` files). The name and icon use no Google, Gemini, Anthropic or Claude marks; the description mentions the providers in plain text, which the review guidelines allow.

**Logo on the extension page:** upload `docs/logo/ai-assistant-logo-256.png` as the extension icon on extensions.gnome.org (SVG master: `docs/logo/ai-assistant-logo.svg`, 512 px: `docs/logo/ai-assistant-logo-512.png`). It replaces the old Gemini logo.

## Build

```sh
scripts/build.sh
```

`scripts/build.sh ubuntu` writes one zip per Ubuntu release. Upload them one after another, in this order, as separate versions; EGO serves each user the one whose `shell-version` matches:

1. `dist/ai-assistant-ubuntu-24.04-gnome-46-49.zip`
2. `dist/ai-assistant-ubuntu-26.04-gnome-50.zip`

Both contain the same code; only `shell-version` differs. `scripts/build.sh` without arguments writes `dist/ai-assistant-modern.zip` (GNOME 46 to 50) instead, fine for local installs. Ubuntu 22.04 (GNOME 42-44) is no longer supported.

`version-name` is `3.0.0` in `extension/metadata.json`. `scripts/build.sh ubuntu` gives each upload its own version-name: `3.0.0 u24` and `3.0.0 u26` (EGO allows only letters, digits, dots and spaces there, at most 16 characters, so no `-`). EGO assigns its own integer version to each upload.

## Before uploading

0. Publish the app first, because the extension sends users there. CI does this on every push to `main` (the `release` job in `.github/workflows/ci.yml`, which runs `scripts/publish-release.sh` after the checks pass). It publishes a GitHub release marked latest (not a pre-release, so `releases/latest` points to it) with:
   - `install.sh` (the `curl … | bash` one-liner; keep this exact name)
   - `ai-assistant-app.tar.gz` (used by the installer; keep this exact name)
   - `ai-assistant_<version>_all.deb` (Ubuntu 24.04, 26.04)
   - the two `ai-assistant-ubuntu-*.zip` files above

   The version is `VERSION` in `app/config.js`; `extension/metadata.json` must have the same `version-name`, or the job fails. The tag drops a trailing `.0`, like the older releases: `3.0.0` is tag `3.0`, `3.1.0` is `3.1`, `3.0.1` is `3.0.1`.
   - **New version:** bump `VERSION` and the `version-name`, and add a `## <version>` section to `CHANGES.md`. The merge creates a new release at that commit with that section and the install instructions as its text.
   - **Same version:** the merge refreshes the existing release. Its tag moves to the new commit and the assets are replaced; the release text you wrote on GitHub is kept.

   To try it without publishing: `scripts/build.sh ubuntu release && scripts/publish-release.sh --dry-run`.
1. `npx eslint .` and `gjs -m tests/run.js` (CI runs these).
2. Install the app (`sudo apt install ./dist/ai-assistant_*_all.deb`), then each zip on a real session and click through: `gnome-extensions install --force dist/<zip>`, log out and in, `gnome-extensions enable geminiaiubuntu@arda.com`.
   - Without the app: set a provider and key in the extension's Preferences; Super+C opens the compact chat and it answers.
   - Super+Shift+C opens the quick question popup; with text selected it offers the actions.
   - "Open in window" without the app shows the install dialog; with the app it continues the conversation in the window.
   - Right click on the top bar icon shows the menu; Preferences opens.
   - Disable the extension: the icon and shortcuts go away.
   - Lock the screen and unlock: the extension comes back, the app was not killed.
3. Check `journalctl -f -o cat /usr/bin/gnome-shell` for errors from the extension while doing the above.

## Notes for the reviewer

Paste this into the upload's notes field (it answers the usual review questions up front):

> The extension works on its own: a top bar icon, a compact chat drawn with St widgets, two keybindings and a small "run dialog" style popup built with the shell's own ModalDialog. It does not import Gtk, Gdk or Adw in the shell process and starts no processes. Layout: `extension.js` (entry point), `ui/` (shell-only modules), `prefs.js` and `prefs/` (preferences-only modules, GTK), `core/` (no GTK and no St; used by both). `core/` holds the chat session and the provider clients (Gemini API, Anthropic API, or an OpenAI compatible server at a URL the user entered); they make HTTPS requests with libsoup 3, only to the provider the user picked and only when the user sends a message or opens Preferences (model list). The chat session owns its `Soup.Session` and aborts it on disable. API keys are stored with libsecret, or, if its typelib is missing, in `~/.local/share/ai-assistant/keys.json` with mode 0600.
>
> The optional full window is the separate "AI Assistant" app (GTK 4 / libadwaita, GJS, same repository and license), installed on its own from a .deb or an install script, as the description says. Its code is not in this zip. "Open in window" calls `org.freedesktop.Application.ActivateAction` on `io.github.wwardaww.AIAssistant` (the app ships a D-Bus service file, so this starts it) with the conversation. When the app is not installed, the extension shows a dialog with the install command and a link to the instructions; it never downloads or installs anything itself.
>
> The extension also places the app's chat window when it opens (floating at a height in percent of the screen, or a side panel at the right or left edge, as set in the app's Preferences), with `Meta.Window.move_resize_frame`, because apps cannot place their own windows on Wayland. It only touches that window.
>
> Clipboard use in the shell process (in `extension.js` and `ui/compactView.js`, both started by the user, both declared in the description): clicking a code block in the compact chat copies that code to the clipboard (`St.Clipboard.set_text`), and opening the quick question popup (Super+Shift+C or its menu item) reads the primary selection once (`St.Clipboard.get_text(PRIMARY)`) to offer actions on the selected text. Nothing is read in the background or stored.
>
> On disable the extension cancels a running request and removes its keybindings, indicator and dialogs. The compact chat's conversation is kept only in memory.
>
> For completeness, about the separate app: it makes network requests only to the provider the user picked, with the same keys as the extension. The clipboard is read only when the user pastes into the chat. Screenshots are requested through the XDG desktop portal only when the user asks for one.
>
> The optional "Claude Code" provider runs the user's own installed `claude` command line tool as a subprocess of the app (not of the shell), so the user can use their own login. The app never reads or stores those credentials.

## After uploading

- The GitHub release already has the files (see step 0). Edit its text on GitHub if you want more than the `CHANGES.md` section.
- Optional: rename the GitHub repository to `gnome-desktop-ai-assistant` (GitHub redirects the old URL; never create a new repo with the old name). Then update `url` in both `metadata.json` files and `PROJECT_URL` in `app/config.js`.
