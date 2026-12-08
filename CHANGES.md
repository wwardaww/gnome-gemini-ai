# CHANGES

## 3.0.0 (rewrite, unreleased)

* New name: AI Assistant, with a new generic icon (the extension id stays the same, so existing users get the update and keep their settings).
* Complete rewrite as a native GTK 4 / libadwaita app with a thin GNOME Shell extension. Follows your theme, crisp SVG icon, selectable text, long answers wrap instead of being cut off, chats can be deleted one by one ([#4](https://github.com/wwardaww/gnome-gemini-ai/issues/4)).
* The GNOME Shell extension works on its own: compact chat, quick question, actions on selected text and all settings for Gemini, the Claude API and local models. The optional AI Assistant app adds the full window (files, screenshots, saved conversations, Claude Code) and is installed separately from GitHub Releases (a one-line `curl … | bash` installer without root, or `ai-assistant_<version>_all.deb` for Ubuntu 22.04, 24.04 and 26.04). "Open in window" continues the conversation in the app, or shows the install command when it is missing. The app is also in the app grid on its own.
* One code base for Ubuntu 22.04 (GNOME 42), 24.04 (GNOME 46) and 26.04 (GNOME 50): the GNOME 42-44 extension is generated from the 45-50 one, and both share `core/` with the app.
* Removed the Rust "Advanced UI", Vertex mode, the IP location lookup and the old date/location system prompt ([#19](https://github.com/wwardaww/gnome-gemini-ai/issues/19)).
* Gemini: streaming answers, model list loaded from Google, default `gemini-flash-latest` (fixes [#21](https://github.com/wwardaww/gnome-gemini-ai/issues/21), [#22](https://github.com/wwardaww/gnome-gemini-ai/issues/22)), optional web search.
* API key moved to the GNOME keyring (migrated automatically from older versions).
* The top bar icon appears immediately ([#14](https://github.com/wwardaww/gnome-gemini-ai/issues/14)), works with libsoup 2 and 3 ([#12](https://github.com/wwardaww/gnome-gemini-ai/issues/12)), and the window reopens instantly ([#23](https://github.com/wwardaww/gnome-gemini-ai/issues/23)).
* New providers: Claude API (your own Anthropic API key) and Claude Code (runs your own installed Claude Code with your own login, read-only by default).
* New provider: local models through LM Studio, Ollama or any OpenAI compatible server ([#3](https://github.com/wwardaww/gnome-gemini-ai/issues/3)).
* Compact chat under the top bar icon (default, fixed width with wrapping text, [#15](https://github.com/wwardaww/gnome-gemini-ai/issues/15)), styled by the shell theme. "Open in window" continues the same conversation in the full window; turn compact mode off in Preferences to open the window directly.
* Quick question popup in the top bar (Super+Shift+C), optionally with a screenshot of the screen. With text selected, it offers editable actions such as Revise, Summarize, Translate and Explain ([#15](https://github.com/wwardaww/gnome-gemini-ai/issues/15)).
* The window uses the colours of custom GTK themes (Sweet, Orchis, Nordic, ...), and the Yaru accent colour on Ubuntu ([#4](https://github.com/wwardaww/gnome-gemini-ai/issues/4)).
* Window placement: floating at 75% of the screen height (adjustable), or a side panel on the right or left ([#15](https://github.com/wwardaww/gnome-gemini-ai/issues/15)).
* Background opacity for the compact chat and the window, and optional blur behind the compact chat ([#15](https://github.com/wwardaww/gnome-gemini-ai/issues/15)).
* Attachments: files (picker or drag and drop), pasted images and copied files, and screenshots through the desktop portal. Images and PDFs are sent to the model, text files are included as text.
* Global shortcuts (default Super+C and Super+Shift+C) you can set by pressing them in Preferences, conversation history, editable system prompt.
* Source on GitHub now matches what is published ([#13](https://github.com/wwardaww/gnome-gemini-ai/issues/13)). Added LICENSE (GPL-2.0-or-later), build script and CI.
* Translations: Turkish, Dutch and Korean. The Dutch and Korean translations were redone for the new interface (machine translated, corrections welcome); thanks to [@Vistaus](https://github.com/Vistaus) and [@hywol](https://github.com/hywol) for the earlier ones.

## UI 2.6 Update 
* some html tags get corrupt via process md -> html -> string -> crypted binary -> string -> html X, FIXED.
 [Update UI](https://github.com/wwardaww/gnome-gemini-ai/releases/latest)
## Version 31+
* Ubuntu 24.x and gnome 46+ Support
* Gemini 2.0 models for Advanced UI,  [Update UI](https://github.com/wwardaww/gnome-gemini-ai/releases/tag/2.5)
* Bug fix for [#18](https://github.com/wwardaww/gnome-gemini-ai/issues/18) [#20](https://github.com/wwardaww/gnome-gemini-ai/issues/20)

## Version 25+

* New Ui 🎉 [How to Install?](https://github.com/wwardaww/gnome-gemini-ai/tree/main-beta/gui#installing-the-new-ui)
* Fully MD support
* Code highlight
* Theme Switch
* Text Selection
* Auto focus & Individually delete
* Window View
* Able to launch via Terminal command [#11](https://github.com/wwardaww/gnome-gemini-ai/issues/11)
* Bug fix for [#12](https://github.com/wwardaww/gnome-gemini-ai/issues/12) , [#14](https://github.com/wwardaww/gnome-gemini-ai/issues/14)

## Version 22+

* Bug fix for [#7](https://github.com/wwardaww/gnome-gemini-ai/issues/7)
* Added Dutch version (thanks to [@Vistaus](https://github.com/Vistaus))

## Verison 20+

* Bug fix for [#5](https://github.com/wwardaww/gnome-gemini-ai/issues/5)
* Bug fix for `_httpSession.queue_message is not a function`

## Version 19+

* Now you can use Gemini 1.5 Flash and Pro!
  * (Note: You need to get the beta test for Gemini 1.5. If you can see the 1.5 model on [Google AI](https://ai.google.dev/), you can use it!)

## Features in Development

1. Drag & Drop File

### Report a Bug

If you encounter any issues, please create an issue on GitHub. I will fix them when I have free time.
