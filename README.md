# AI Assistant for GNOME

A native AI assistant for the GNOME desktop, on Ubuntu 22.04, 24.04 and 26.04 and any distribution with GNOME 42 to 50.

Click the icon in the top bar or press **Super+C**: a compact chat opens right under the icon, drawn with your shell theme. **Open in window** continues the same conversation in a full GTK 4 / libadwaita window with history, attachments and screenshots. **Super+Shift+C** asks a quick question, optionally with a screenshot of your screen.

Formerly "Gemini AI ChatBot for Ubuntu". Version 3 is a complete rewrite: the Rust "Advanced UI", the Vertex mode and the IP-based location lookup are gone, and Gemini is now one of four providers.

| Compact chat (top bar) | Window |
|---|---|
| ![Compact chat](docs/screenshots/compact.png) | ![Window](docs/screenshots/window.png) |

| Quick question (Super+Shift+C) | Preferences |
|---|---|
| ![Quick question](docs/screenshots/quick-question.png) | ![Preferences](docs/screenshots/preferences.png) |

## Install

AI Assistant has two parts:

- The **GNOME Shell extension** works on its own: top bar icon, compact chat, quick question popup, actions on selected text, and all settings for Gemini, the Claude API and local models.
- The optional **AI Assistant app** adds the full window: attachments, screenshots, saved conversations and Claude Code. "Open in window" in the compact chat hands the conversation over to it. The app also works on its own from the app grid.

### 1. The extension

**From extensions.gnome.org:** [extensions.gnome.org/extension/6834](https://extensions.gnome.org/extension/6834/gemini-ai/) (existing users of the old "Gemini AI" extension get the update automatically). Pick a provider and add your key in the extension's settings, and the compact chat is ready.

### 2. The app (optional, for the full window)

Without the app, "Open in window" shows the one-line install command below, and the extension finds the app as soon as it is installed (no need to log out).

The app is published on [GitHub Releases](https://github.com/wwardaww/gnome-gemini-ai/releases/latest).

**One line, any distribution, no root** (installs into `~/.local`):

```bash
curl -fsSL https://github.com/wwardaww/gnome-gemini-ai/releases/latest/download/install.sh | bash
```

Remove it again with `curl -fsSL https://github.com/wwardaww/gnome-gemini-ai/releases/latest/download/install.sh | bash -s -- --uninstall`.

**Ubuntu 22.04, 24.04 and 26.04 (one package for all three):** download `ai-assistant_<version>_all.deb` from the [latest release](https://github.com/wwardaww/gnome-gemini-ai/releases/latest), then:

```bash
sudo apt install ./ai-assistant_*_all.deb
```

**From a checkout of this repository:**

```bash
scripts/install-app.sh                      # for you, into ~/.local
sudo scripts/install-app.sh --prefix /usr   # or for everyone
scripts/install-app.sh --uninstall          # remove the user install
```

It needs `gjs`, GTK 4, libadwaita and libsoup (3 or 2.4), which every GNOME 42+ desktop already has. libsecret is used for the API keys if present.

### The extension from a release zip

| Ubuntu | GNOME Shell | Zip |
|---|---|---|
| 22.04 LTS | 42 | `ai-assistant-legacy.zip` (GNOME 42–44) |
| 24.04 LTS | 46 | `ai-assistant-modern.zip` (GNOME 45–50) |
| 26.04 LTS | 50 | `ai-assistant-modern.zip` (GNOME 45–50) |

```bash
gnome-extensions install --force ai-assistant-modern.zip   # or -legacy on 22.04
# log out and back in (Wayland), or Alt+F2 → r (X11)
gnome-extensions enable geminiaiubuntu@arda.com
```

**Manual install (unzip):** if you unzip instead of using `gnome-extensions install`, the folder name must be the extension id, and you have to compile the settings schema yourself (`gnome-extensions install` and extensions.gnome.org do that for you):

```bash
DIR=~/.local/share/gnome-shell/extensions/geminiaiubuntu@arda.com
rm -rf "$DIR" && mkdir -p "$DIR"
unzip -q ai-assistant-modern.zip -d "$DIR"   # or -legacy on 22.04
glib-compile-schemas "$DIR/schemas"
# log out and back in (Wayland), or Alt+F2 → r (X11)
gnome-extensions enable geminiaiubuntu@arda.com
```

**From source:** `scripts/install-local.sh` installs the app for you and the right extension zip for your GNOME version.

## Providers

Pick one in Preferences. You can switch at any time; an open conversation carries over.

- **Gemini** with your own API key. Get one for free at [aistudio.google.com/apikey](https://aistudio.google.com/apikey). The model list comes from Google; the default `gemini-flash-latest` always points to the newest Flash model. Optional "Search the web" uses Google Search grounding.
- **Claude API** with your own Anthropic API key from [platform.claude.com](https://platform.claude.com). Default model `claude-opus-5-5`, model list loaded from Anthropic, optional web search (billed per search).
- **Claude Code (your own login).** If you have [Claude Code](https://code.claude.com/docs/en/setup) installed, the assistant runs it with your own Claude login (Pro, Max, Team, Enterprise or Console). Sign-in happens in Claude Code itself: the Sign in button opens `claude auth login` in a terminal. This app never reads, copies or stores your Claude credentials and runs the official `claude` binary unmodified. By default Claude Code may only read files and search the web; "Allow editing files" also lets it edit and create files. It never runs shell commands from here.
- **Local model** through any OpenAI compatible server on your computer: [LM Studio](https://lmstudio.ai) (load a model and start the server in the Developer tab; default `http://localhost:1234/v1`), Ollama (`http://localhost:11434/v1`), llama.cpp server, vLLM and others. Nothing leaves your computer. Images go to vision models; an optional API key is supported for servers that need one.

A note on Claude Code: Anthropic's terms allow signing in to the unmodified Claude Code with your own subscription, but say third-party developers may not route requests through Claude subscription credentials on behalf of their users. This project only starts the Claude Code you installed, signed in as you, on your own computer. If you are unsure whether your use is fine, use the Claude API option with an API key instead.

## Features

- **Compact chat** under the top bar icon (Super+C), in your shell theme. Click a code block to copy it. Turn it off in Preferences to make the icon open the window directly.
- **Window** that follows your GTK theme: light/dark, accent colour, Yaru, and the colours of custom themes such as Sweet, Orchis, Nordic or Dracula (read from the theme's gtk-4.0/gtk-3.0 CSS; switch off in Preferences > Appearance). It also has streaming Markdown with headings, lists, tables, quotes, links and code blocks with a copy button; selectable text; history (save is optional); new chat (Ctrl+N); preferences (Ctrl+,).
- **Attachments** in the window: paperclip menu, drag and drop, Ctrl+V for images and copied files, and screenshots of an area or the whole screen through the desktop portal (works on Wayland).
- **Quick question** (Super+Shift+C, or "Quick question…" in the menu), optionally with a screenshot of the screen. If text is selected in any app, the popup offers one-click actions on it (Revise, Summarize, Translate, Explain); edit them or add your own in Preferences > Actions for selected text. The selection is read only when the popup opens.
- **Window placement** (Preferences > Window): a floating window at 75% of the screen height by default (adjustable), or a side panel on the right or left edge with a width you choose. The top bar extension places the window when it opens.
- **See-through background**: an opacity slider for the compact chat and the window, plus optional blur behind the compact chat (Preferences > Appearance).
- **Shortcuts** you set by pressing them in Preferences.
- **Editable system prompt.** The default makes it a general desktop assistant that replies in your language; coding help is there when you ask for it.
- Starts instantly: the app stays in the background (can be turned off).
- Translations: Turkish, Dutch and Korean. Corrections and new translations are welcome (`po/`).

## Privacy

- Requests go only to the provider you picked (or your local server).
- API keys are stored in the GNOME keyring (libsecret), not in plain settings, and shared by the extension and the app. Without libsecret they go to `~/.local/share/ai-assistant/keys.json`, readable only by you. A key saved by version 2 is moved there automatically.
- Conversations are saved as JSON in `~/.local/share/ai-assistant/chats/`, pasted images and screenshots in `~/.local/share/ai-assistant/attachments/`. Turn off "Save conversations" to keep nothing.
- The clipboard is read only when you paste into the chat. Screenshots are taken only when you ask for one.
- No location lookup, no telemetry.

## How it is built

```
extension/esm/      GNOME 45-50 extension: top bar icon, compact chat, shortcuts, quick question, prefs
extension/legacy/   GNOME 42-44 version of the same files, generated by scripts/sync-legacy.py
core/               shared by the extension and the app: providers, keys, Markdown, the
                    compact chat session and the settings groups (converted to legacy
                    imports for GNOME 42-44 when the zip is built)
app/                the chat app: GTK 4 + libadwaita, plain GJS, packaged separately
app/backends/       Claude Code and the app's provider registry
schemas/  po/  data/icons/  docs/
scripts/            build.sh, install-app.sh, install-local.sh, sync-legacy.py, update-po.sh
```

The extension runs the compact chat itself: it calls the chosen provider with libsoup from `core/` and draws the answer with the shell's own widgets (GTK is not allowed inside GNOME Shell). The app is its own package with a D-Bus service file (`io.github.wwardaww.AIAssistant`), so calling one of its actions starts it; "Open in window" sends the conversation to its `open-conversation` action. Claude Code runs only in the app, never in the shell process.

You can also drive the app from a terminal or your own shortcut:

```bash
ai-assistant --toggle          # show or hide the window
ai-assistant --ask "question"  # ask in a new conversation (add --with-screenshot)
# other options: --new-chat, --preferences, --background
```

## Development

```bash
glib-compile-schemas schemas/
AI_ASSISTANT_FAKE_BACKEND=1 gjs -m app/main.js   # run the app with a fake offline backend
gjs -m tests/run.js                               # unit tests (no display needed)
npm install && npx eslint .                       # lint
python3 scripts/sync-legacy.py                    # regenerate extension/legacy after editing extension/esm
scripts/build.sh                                  # build both extension zips into dist/
scripts/build.sh deb                              # build the app package dist/ai-assistant_<version>_all.deb
scripts/install-app.sh                            # install the app for this user (~/.local)
scripts/install-local.sh                          # install the app + the right extension zip for this machine
scripts/update-po.sh                              # refresh po/geminiaiubuntu.pot and the .po files
```

Testing the extension: on GNOME 45–48 use `dbus-run-session -- gnome-shell --nested --wayland`; on 49+ nested mode is gone, use `dbus-run-session -- gnome-shell --devkit --wayland` or a VM.

Releasing to extensions.gnome.org: see [docs/RELEASE.md](docs/RELEASE.md).

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).

This project is not affiliated with, funded by, or associated with Google, Anthropic, LM Studio or Ollama.
