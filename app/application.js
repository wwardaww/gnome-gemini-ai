// SPDX-License-Identifier: GPL-2.0-or-later
// Single-instance application. The shell extension starts it over D-Bus
// (org.freedesktop.Application.ActivateAction, e.g. "open-conversation" to
// continue the compact chat here), or run `ai-assistant --toggle`, which
// forwards to the running instance.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {APP_ID, APP_NAME, PROJECT_URL, ROOT_DIR, VERSION, getSettings} from './config.js';
import {migrateLegacyKey} from '../core/secrets.js';
import {ChatWindow} from './window.js';
import {BackendRegistry} from './backends/index.js';
import {openLoginTerminal} from './backends/claudeCode.js';
import {PreferencesWindow} from './preferences.js';
import {_} from './i18n.js';
import {removeOldDesktopEntry} from './desktopEntry.js';
import {ThemeMatcher} from './themeLoader.js';

export const Application = GObject.registerClass(
class Application extends Adw.Application {
    _init() {
        super._init({
            application_id: APP_ID,
            flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE,
        });
        this._held = false;

        this.add_main_option('toggle', 0, GLib.OptionFlags.NONE, GLib.OptionArg.NONE,
            'Show the window, or hide it if it is focused', null);
        this.add_main_option('preferences', 0, GLib.OptionFlags.NONE, GLib.OptionArg.NONE,
            'Open preferences', null);
        this.add_main_option('new-chat', 0, GLib.OptionFlags.NONE, GLib.OptionArg.NONE,
            'Start a new conversation', null);
        this.add_main_option('ask', 0, GLib.OptionFlags.NONE, GLib.OptionArg.STRING,
            'Ask a question in a new conversation', 'TEXT');
        this.add_main_option('with-screenshot', 0, GLib.OptionFlags.NONE, GLib.OptionArg.NONE,
            'Attach a screenshot of the screen to --ask', null);
        this.add_main_option('background', 0, GLib.OptionFlags.NONE, GLib.OptionArg.NONE,
            'Start without showing the window', null);
    }

    vfunc_startup() {
        super.vfunc_startup();
        this.settings = getSettings();
        migrateLegacyKey(this.settings).catch(logError);
        this.backends = new BackendRegistry(this.settings);
        this._followColorScheme();
        removeOldDesktopEntry();

        const display = Gdk.Display.get_default();
        const icons = Gtk.IconTheme.get_for_display(display);
        icons.add_search_path(GLib.build_filenamev([ROOT_DIR, 'data', 'icons']));
        Gtk.Window.set_default_icon_name(APP_ID);

        const css = new Gtk.CssProvider();
        css.load_from_path(GLib.build_filenamev([ROOT_DIR, 'app', 'style.css']));
        Gtk.StyleContext.add_provider_for_display(display, css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        this._themeMatcher = new ThemeMatcher(this.settings);
        this._opacityCss = new Gtk.CssProvider();
        Gtk.StyleContext.add_provider_for_display(display, this._opacityCss, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 2);
        this._applyOpacity();
        this.settings.connect('changed::background-opacity', () => this._applyOpacity());

        this._addAction('show', () => this.showWindow());
        this._addAction('hide', () => this._window?.close());
        this._addAction('toggle', () => this.toggleWindow());
        this._addAction('new-chat', () => {
            this.showWindow();
            this._window.newConversation();
        });
        // Quick ask from the top bar popup: (question, attach a screenshot)
        const ask = new Gio.SimpleAction({name: 'ask', parameter_type: new GLib.VariantType('(sb)')});
        ask.connect('activate', (_a, param) => {
            const [text, screenshot] = param.deepUnpack();
            this.ask(text, screenshot).catch(logError);
        });
        this.add_action(ask);
        // From the extension's compact chat: [{role, text, model}] as JSON.
        const openConversation = new Gio.SimpleAction({name: 'open-conversation', parameter_type: new GLib.VariantType('s')});
        openConversation.connect('activate', (_a, param) => {
            let messages = [];
            try {
                messages = JSON.parse(param.unpack());
            } catch (e) {
                logError(e);
            }
            this.showWindow();
            if (Array.isArray(messages))
                this._window.continueConversation(messages);
        });
        this.add_action(openConversation);
        this._addAction('preferences', () => this.showPreferences());
        this._addAction('about', () => this._showAbout());
        this._addAction('quit', () => this._quit());
        this._addAction('history-changed', () => this._window?.refreshHistory());
        this._addAction('claude-login', () => this._claudeLogin());
        this._addAction('claude-install-help', () =>
            Gtk.show_uri(this._window ?? null, 'https://code.claude.com/docs/en/setup', Gdk.CURRENT_TIME));
        this.set_accels_for_action('app.new-chat', ['<Control>n']);
        this.set_accels_for_action('app.preferences', ['<Control>comma']);
        this.set_accels_for_action('app.quit', ['<Control>q']);

        this._updateHold();
        this.settings.connect('changed::keep-running', () => this._updateHold());
        this.settings.connect('changed::compact-mode', () => this._updateHold());
    }

    // libadwaita reads dark/light from the settings portal. Without the
    // portal (some setups, older sessions) it would stay light, so follow
    // GNOME's own setting directly in that case.
    _followColorScheme() {
        const style = Adw.StyleManager.get_default();
        if (style.system_supports_color_schemes)
            return;
        const source = Gio.SettingsSchemaSource.get_default();
        if (!source?.lookup('org.gnome.desktop.interface', true)?.has_key('color-scheme'))
            return;
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const sync = () => {
            const dark = this._interfaceSettings.get_string('color-scheme') === 'prefer-dark';
            style.color_scheme = dark ? Adw.ColorScheme.PREFER_DARK : Adw.ColorScheme.DEFAULT;
        };
        this._interfaceSettings.connect('changed::color-scheme', sync);
        sync();
    }

    // See-through chat window. Text and controls stay opaque; only the
    // backgrounds get the alpha. (Blurring what is behind a window is not
    // possible for apps on Wayland, so blur is only offered for the compact
    // chat, which the shell draws.)
    _applyOpacity() {
        const alpha = this.settings.get_int('background-opacity') / 100;
        const css = alpha >= 1 ? '' : `
            window.ai-chat.background { background-color: alpha(@window_bg_color, ${alpha}); }
            window.ai-chat headerbar { background-color: alpha(@headerbar_bg_color, ${alpha}); }
            window.ai-chat .card { background-color: alpha(@card_bg_color, ${Math.min(1, alpha + 0.1)}); }`;
        if (this._opacityCss.load_from_string)
            this._opacityCss.load_from_string(css);
        else
            this._opacityCss.load_from_data(css, -1);
    }

    _addAction(name, callback) {
        const action = new Gio.SimpleAction({name});
        action.connect('activate', () => callback());
        this.add_action(action);
    }

    _updateHold() {
        // The top bar compact view talks to this process, so it has to stay.
        const keep = this.settings.get_boolean('keep-running') || this.settings.get_boolean('compact-mode');
        if (keep && !this._held) {
            this.hold();
            this._held = true;
        } else if (!keep && this._held) {
            this.release();
            this._held = false;
        }
    }

    _claudeLogin() {
        const backend = this.backends.get('claude-code');
        const binary = backend.binary();
        if (!binary) {
            this.activate_action('claude-install-help', null);
            return;
        }
        if (!openLoginTerminal(binary)) {
            this._window?.toast(_('No terminal found. Run “claude auth login” in a terminal.'));
            return;
        }
        // Check again a few times while the user signs in.
        let tries = 0;
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            tries++;
            backend.status(true).then(st => {
                if (st.loggedIn)
                    this._window?.refreshSetupState();
            }).catch(logError);
            return tries < 24 ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE;
        });
    }

    vfunc_shutdown() {
        this.backends?.closeAll();
        super.vfunc_shutdown();
    }

    _quit() {
        if (this._held) {
            this.release();
            this._held = false;
        }
        // Dialogs first: a dialog finalized after its parent at exit makes
        // GTK warn in gtk_window_set_transient_for.
        for (const win of this.get_windows().filter(w => w !== this._window)) {
            win.set_transient_for(null);
            win.destroy();
        }
        this._window?.destroy();
        this._window = null;
        this.quit();
    }

    _ensureWindow() {
        if (!this._window) {
            this._window = new ChatWindow({application: this, settings: this.settings, backends: this.backends});
            this._window.connect('destroy', () => {
                this._window = null;
            });
        }
        return this._window;
    }

    showWindow() {
        const win = this._ensureWindow();
        win.present();
        win.refreshSetupState();
        win.focusInput();
    }

    toggleWindow() {
        if (this._window?.visible && this._window.is_active)
            this._window.close();
        else
            this.showWindow();
    }

    showPreferences() {
        const parent = this._window?.visible ? this._window : null;
        const prefs = new PreferencesWindow({
            settings: this.settings,
            backends: this.backends,
            application: this,
            transient_for: parent,
            modal: !!parent,
        });
        prefs.connect('close-request', () => {
            // Drop the parent link now, not when JS collects the window.
            prefs.set_transient_for(null);
            this._window?.refreshSetupState();
            return false;
        });
        prefs.present();
    }

    _showAbout() {
        const common = {
            transient_for: this._window,
            modal: true,
            version: VERSION,
            license_type: Gtk.License.GPL_2_0,
            website: PROJECT_URL,
        };
        if (Adw.AboutWindow) {
            new Adw.AboutWindow({
                ...common,
                application_name: APP_NAME,
                application_icon: 'io.github.wwardaww.AIAssistant',
                developer_name: 'Arda',
                issue_url: `${PROJECT_URL}/issues`,
                comments: _('An AI assistant for the GNOME desktop. Not affiliated with Google or Anthropic.'),
            }).present();
        } else {
            new Gtk.AboutDialog({
                ...common,
                program_name: APP_NAME,
                logo_icon_name: 'io.github.wwardaww.AIAssistant',
                authors: ['Arda'],
                comments: _('An AI assistant for the GNOME desktop. Not affiliated with Google or Anthropic.'),
            }).present();
        }
    }

    async ask(text, withScreenshot = false) {
        this._ensureWindow();
        await this._window.quickAsk(text, withScreenshot);
    }

    vfunc_activate() {
        this.showWindow();
    }

    vfunc_command_line(commandLine) {
        const options = commandLine.get_options_dict();
        const question = options.lookup_value('ask', null)?.deepUnpack();
        if (question)
            this.ask(question, options.contains('with-screenshot')).catch(logError);
        else if (options.contains('preferences'))
            this.showPreferences();
        else if (options.contains('new-chat'))
            this.activate_action('new-chat', null);
        else if (options.contains('toggle'))
            this.toggleWindow();
        else if (!options.contains('background'))
            this.showWindow();
        return 0;
    }
});
