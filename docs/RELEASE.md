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

1. `dist/ai-assistant-ubuntu-22.04-gnome-42-44.zip`
2. `dist/ai-assistant-ubuntu-24.04-gnome-45-49.zip`
3. `dist/ai-assistant-ubuntu-26.04-gnome-50.zip`

The 24.04 and 26.04 zips contain the same code; only `shell-version` differs. `scripts/build.sh` without arguments writes the two combined zips below instead (fine for local installs).

| Zip | GNOME | Ubuntu |
|---|---|---|
| `dist/ai-assistant-legacy.zip` | 42, 43, 44 (legacy `imports.*`) | 22.04 |
| `dist/ai-assistant-modern.zip` | 45 to 50 (ESM) | 24.04, 26.04 |

`version-name` is `3.0.0` in both `metadata.json` files. `scripts/build.sh ubuntu` gives each upload its own version-name: `3.0.0 u22`, `3.0.0 u24` and `3.0.0 u26` (EGO allows only letters, digits, dots and spaces there, at most 16 characters, so no `-`). EGO assigns its own integer version to each upload.

## Before uploading

1. `npx eslint .`, `gjs -m tests/run.js`, `python3 scripts/sync-legacy.py --check` (CI runs these).
2. Install each zip on a real session and click through: `gnome-extensions install --force dist/<zip>`, log out and in, `gnome-extensions enable geminiaiubuntu@arda.com`.
   - Super+C opens and focuses the window, Super+C again hides it.
   - Super+Shift+C opens the quick question popup.
   - Right click on the top bar icon shows the menu; Preferences opens.
   - Disable the extension: the app quits and the icon goes away.
   - Lock the screen and unlock: the extension comes back, the app was not killed.
3. Check `journalctl -f -o cat /usr/bin/gnome-shell` for errors from the extension while doing the above.

## Notes for the reviewer

Paste this into the upload's notes field (it answers the usual review questions up front):

> The extension itself is a thin launcher: a top bar icon, two keybindings and a small "run dialog" style popup built with the shell's own ModalDialog. It does not import Gtk, Gdk or Adw in the shell process.
>
> The chat window is a separate GTK 4 / libadwaita application written in GJS, bundled in `app/` under the same license (GPL-2.0-or-later). The extension starts it with `gjs -m app/main.js` and talks to it over D-Bus (`org.freedesktop.Application.ActivateAction` and the app's own `io.github.wwardaww.AIAssistant.Chat` interface for the compact chat). That is why the files in `app/` are not imported by `extension.js` or `prefs.js`: they run in that separate process, never in gnome-shell. There are no binaries and no scripts in other languages.
>
> Clipboard use in the shell process (both in `extension.js`, both started by the user, both declared in the description): clicking a code block in the compact chat copies that code to the clipboard (`St.Clipboard.set_text`), and opening the quick question popup (Super+Shift+C or its menu item) reads the primary selection once (`St.Clipboard.get_text(PRIMARY)`) to offer actions on the selected text. Nothing is read in the background or stored.
>
> On disable the extension removes its keybindings, indicator and dialog, stops watching the bus name and asks the app to quit (except when the screen is locked, so a lock does not close the user's chat).
>
> The app makes network requests only to the provider the user picked (Google Gemini API, Anthropic API, or a local server URL the user entered). Keys are stored with libsecret. The clipboard is read only when the user pastes into the chat. Screenshots are requested through the XDG desktop portal only when the user asks for one.
>
> The optional "Claude Code" provider runs the user's own installed `claude` command line tool as a subprocess of the app (not of the shell), so the user can use their own login. The app never reads or stores those credentials.

## After uploading

- Update the GitHub release with both zips and the `CHANGES.md` entry.
- Optional: rename the GitHub repository to `gnome-desktop-ai-assistant` (GitHub redirects the old URL; never create a new repo with the old name). Then update `url` in both `metadata.json` files and `PROJECT_URL` in `app/config.js`.
