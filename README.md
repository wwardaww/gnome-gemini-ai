# Desktop AI Assistant for GNOME

> Working name. The project used to be "Gemini AI ChatBot"; a new name and logo are coming.

A native AI assistant for the GNOME desktop. Click the icon in the top bar or press **Super+C** and a chat window opens. It is a GTK 4 / libadwaita app, so it follows your theme (light/dark, accent colour, Yaru on Ubuntu) without any custom styling.

Version 3 is a full rewrite. The old Rust "Advanced UI", the Vertex mode and the IP-based location lookup are gone.

## Supported systems

| Ubuntu | GNOME Shell | Extension build |
|---|---|---|
| 22.04 LTS | 42 | `legacy` (GNOME 42–44) |
| 24.04 LTS | 46 | `modern` (GNOME 45–50) |
| 26.04 LTS | 50 | `modern` (GNOME 45–50) |

Other distributions with GNOME 42–50 work the same way. The chat app needs `gjs`, GTK 4 and libadwaita, which every GNOME 42+ desktop already has.

## Backends

- **Gemini** with your own API key. Get one for free at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and paste it into Preferences. The model list is loaded from Google, and the default `gemini-flash-latest` always points to Google's newest Flash model. Optional "Search the web" uses Google Search grounding.
- **Claude API** with your own Anthropic API key (platform.claude.com). Default model `claude-opus-5-5`, model list loaded from Anthropic, optional web search (billed per search).
- **Claude Code (your own login).** If you have Claude Code installed, the assistant can run it for you with your own Claude login (Pro, Max, Team, Enterprise or Console). Sign-in happens in Claude Code itself (`claude auth login`, opened in a terminal by the Sign in button); this app never reads, copies or stores your Claude credentials and runs the official `claude` binary unmodified. By default Claude Code may only read files and search the web; "Allow editing files" lets it edit and create files. It never runs shell commands from here.
- **Local model** through any OpenAI compatible server on your computer: [LM Studio](https://lmstudio.ai) (load a model, start the server in the Developer tab, default `http://localhost:1234/v1`), Ollama (`http://localhost:11434/v1`), llama.cpp server, vLLM and others. Nothing leaves your computer. Images are sent to vision models; an optional API key is supported for servers that need one.

Anthropic's terms allow signing in to the unmodified Claude Code with your own subscription, but say third-party developers may not route requests through Claude subscription credentials on behalf of their users. This project only starts the Claude Code you installed, signed in as you, on your own computer. If you are unsure whether your use is fine, use the Claude API option with an API key instead.

API keys are stored in the GNOME keyring, not in plain settings. Conversations are saved as JSON in `~/.local/share/ai-assistant/chats/` (you can turn this off).

## Features

- Streaming answers with Markdown: headings, lists, tables, quotes, links and code blocks with a copy button
- Selectable text, copy whole answer
- Attach files with the paperclip menu or by dragging them onto the window
- Paste images or copied files with Ctrl+V
- Take a screenshot (area or full screen, through the desktop portal) and send it with your question
- Conversation history, new chat (Ctrl+N), preferences (Ctrl+,)
- Compact chat that opens under the top bar icon (and with Super+C), using your shell theme; "Open in window" moves the same conversation to the full window
- Quick question popup (default Super+Shift+C, or "Quick question…" in the top bar menu): type a question, optionally include a screenshot of the screen, and the answer opens in a new conversation
- Global shortcut (default Super+C, configurable), left click on the top bar icon toggles the window, right click shows a small menu
- Stays in the background after closing so it reopens instantly (can be turned off)
- Editable system prompt with a neutral default
- Translations: Turkish

## How it is built

```
extension/legacy/   GNOME 42-44 launcher (top bar icon, shortcut)
extension/esm/      GNOME 45-50 launcher (same code, ES modules)
app/                the chat app: GTK 4 + libadwaita, plain GJS, shared by both
app/backends/       one file per AI provider
schemas/  po/  data/icons/
scripts/build.sh    builds dist/ai-assistant-legacy.zip and dist/ai-assistant-modern.zip
```

The extension only draws the icon, registers the shortcut and starts or toggles the app over D-Bus (`io.github.wwardaww.AIAssistant`). extensions.gnome.org does not allow GTK inside GNOME Shell or bundled binaries, so the chat lives in a separate GJS process.

You can also drive the app from a terminal or your own shortcut:

```bash
gjs -m ~/.local/share/gnome-shell/extensions/geminiaiubuntu@arda.com/app/main.js --toggle
# other options: --new-chat, --preferences, --background
```

## Releasing

See [docs/RELEASE.md](docs/RELEASE.md) for the extensions.gnome.org checklist and reviewer notes.

## Development

```bash
glib-compile-schemas schemas/
AI_ASSISTANT_FAKE_BACKEND=1 gjs -m app/main.js   # run the app with a fake offline backend
gjs -m tests/run.js                               # unit tests (no display needed)
npm install && npx eslint .                       # lint
scripts/build.sh                                  # build both EGO zips into dist/
scripts/install-local.sh                          # build + install the right zip for this machine
scripts/update-po.sh                              # refresh po/geminiaiubuntu.pot and the .po files
```

Testing the extension: on GNOME 45–48 use `dbus-run-session -- gnome-shell --nested --wayland`; on 49+ nested mode is gone, use `dbus-run-session -- gnome-shell --devkit --wayland` or a VM.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).

This project is not affiliated with, funded by, or associated with Google or Anthropic.
