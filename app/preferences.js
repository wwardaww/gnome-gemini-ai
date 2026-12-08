// SPDX-License-Identifier: GPL-2.0-or-later
// Settings window. Uses only widgets that exist in libadwaita 1.1
// (Ubuntu 22.04) and picks newer ones when they are available.

import GObject from 'gi://GObject';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {DEFAULT_SYSTEM_PROMPT} from './config.js';
import {getKey, setKey} from './secrets.js';
import {FALLBACK_MODELS as GEMINI_MODELS} from './backends/gemini.js';
import {FALLBACK_MODELS as ANTHROPIC_MODELS} from './backends/anthropic.js';
import {BACKEND_IDS} from './backends/index.js';
import {DEFAULT_URL as DEFAULT_LOCAL_URL} from './backends/local.js';
import {isStockTheme} from './themeColors.js';
import {parseTextActions} from './textActions.js';
import * as History from './history.js';
import {_} from './i18n.js';

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.ActionRow({title, subtitle});
    const toggle = new Gtk.Switch({valign: Gtk.Align.CENTER});
    settings.bind(key, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(toggle);
    row.activatable_widget = toggle;
    return row;
}

export const PreferencesWindow = GObject.registerClass(
class PreferencesWindow extends Adw.PreferencesWindow {
    _init({settings, backends, ...params}) {
        super._init({
            title: _('Preferences'),
            search_enabled: false,
            default_width: 600,
            default_height: 720,
            ...params,
        });
        this._settings = settings;
        this._backends = backends;

        const page = new Adw.PreferencesPage({icon_name: 'preferences-system-symbolic', title: _('General')});
        page.add(this._buildProviderGroup());
        this._groups = {
            'gemini': this._buildApiGroup({
                id: 'gemini',
                title: _('Gemini'),
                description: _('Uses your own Gemini API key. Get one for free at aistudio.google.com/apikey.'),
                modelKey: 'gemini-model',
                webKey: 'gemini-web-search',
                webSubtitle: _('Lets Gemini use Google Search for up-to-date answers'),
                fallback: GEMINI_MODELS,
            }),
            'anthropic': this._buildApiGroup({
                id: 'anthropic',
                title: _('Claude API'),
                description: _('Uses your own Anthropic API key from platform.claude.com. Usage is billed to that key.'),
                modelKey: 'anthropic-model',
                webKey: 'anthropic-web-search',
                webSubtitle: _('Lets Claude search the web (billed per search)'),
                fallback: ANTHROPIC_MODELS,
            }),
            'claude-code': this._buildClaudeCodeGroup(),
            'local': this._buildLocalGroup(),
        };
        for (const g of Object.values(this._groups))
            page.add(g);
        this._syncGroups();
        this._backendChangedId = this._settings.connect('changed::backend', () => this._syncGroups());
        this.connect('close-request', () => {
            this._settings.disconnect(this._backendChangedId);
            return false;
        });
        page.add(this._buildPromptGroup());
        page.add(this._buildBehaviourGroup());
        page.add(this._buildAppearanceGroup());
        page.add(this._buildWindowGroup());
        page.add(this._buildTextActionsGroup());
        page.add(this._buildDataGroup());
        this.add(page);
    }

    _toast(text) {
        this.add_toast(new Adw.Toast({title: text, timeout: 3}));
    }

    _buildProviderGroup() {
        const group = new Adw.PreferencesGroup({title: _('Provider')});
        const names = [_('Gemini (API key)'), _('Claude API (API key)'), _('Claude Code (your own login)'), _('Local model (LM Studio, Ollama…)')];
        const row = new Adw.ComboRow({
            title: _('Talk to'),
            model: Gtk.StringList.new(names),
            selected: Math.max(0, BACKEND_IDS.indexOf(this._settings.get_string('backend'))),
        });
        row.connect('notify::selected', () => this._settings.set_string('backend', BACKEND_IDS[row.selected]));
        group.add(row);
        return group;
    }

    _syncGroups() {
        const current = this._settings.get_string('backend');
        for (const [id, g] of Object.entries(this._groups))
            g.visible = id === current;
    }

    _buildApiGroup({id, title, description, modelKey, webKey, webSubtitle, fallback}) {
        const group = new Adw.PreferencesGroup({title, description});

        const keyRow = new Adw.ActionRow({title: _('API key')});
        const keyEntry = new Gtk.PasswordEntry({
            show_peek_icon: true,
            valign: Gtk.Align.CENTER,
            hexpand: true,
            placeholder_text: _('Paste your API key'),
        });
        const saveKey = new Gtk.Button({label: _('Save'), valign: Gtk.Align.CENTER});
        keyRow.add_suffix(keyEntry);
        keyRow.add_suffix(saveKey);
        group.add(keyRow);
        getKey(id).then(k => {
            keyEntry.text = k;
        }).catch(logError);

        const modelList = new Gtk.StringList();
        const modelRow = new Adw.ComboRow({title: _('Model'), model: modelList});
        let filling = false;
        const fill = ids => {
            const current = this._settings.get_string(modelKey);
            const all = [...new Set([current, ...ids])].filter(Boolean);
            filling = true;
            modelList.splice(0, modelList.get_n_items(), all);
            modelRow.selected = Math.max(0, all.indexOf(current));
            filling = false;
        };
        const load = async () => {
            try {
                fill(await this._backends.get(id).listModels());
            } catch (e) {
                if (e.message !== 'NO_API_KEY')
                    console.warn(`Could not list ${id} models: ${e.message}`);
            }
        };
        modelRow.connect('notify::selected', () => {
            if (!filling && modelRow.selected_item)
                this._settings.set_string(modelKey, modelRow.selected_item.string);
        });
        group.add(modelRow);
        fill(fallback);
        load();

        const doSave = async () => {
            try {
                await setKey(id, keyEntry.text.trim());
                this._toast(_('API key saved'));
                load();
            } catch (e) {
                this._toast(e.message);
            }
        };
        saveKey.connect('clicked', () => doSave());
        keyEntry.connect('activate', () => doSave());

        group.add(switchRow(this._settings, webKey, _('Search the web'), webSubtitle));
        return group;
    }

    _buildClaudeCodeGroup() {
        const backend = this._backends.get('claude-code');
        const group = new Adw.PreferencesGroup({
            title: _('Claude Code'),
            description: _('Runs your own Claude Code installation with your own Claude login (Pro, Max, Team, Enterprise or Console). This app never sees or stores your login. Not affiliated with Anthropic.'),
        });

        const statusRow = new Adw.ActionRow({title: _('Status'), subtitle: _('Checking…')});
        const signIn = new Gtk.Button({label: _('Sign in'), valign: Gtk.Align.CENTER, visible: false, action_name: 'app.claude-login'});
        const install = new Gtk.Button({label: _('How to install'), valign: Gtk.Align.CENTER, visible: false, action_name: 'app.claude-install-help'});
        const refresh = new Gtk.Button({icon_name: 'view-refresh-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: _('Check again')});
        statusRow.add_suffix(signIn);
        statusRow.add_suffix(install);
        statusRow.add_suffix(refresh);
        group.add(statusRow);

        const update = async () => {
            const st = await backend.status(true);
            install.visible = !st.installed;
            signIn.visible = st.installed && !st.loggedIn;
            if (!st.installed)
                statusRow.subtitle = _('Claude Code was not found');
            else if (!st.loggedIn)
                statusRow.subtitle = _('Installed (%s), not signed in').replace('%s', st.version || '?');
            else
                statusRow.subtitle = _('Signed in (%s), version %s').replace('%s', st.method || '?').replace('%s', st.version || '?');
        };
        refresh.connect('clicked', () => update().catch(logError));
        update().catch(logError);

        const modelRow = new Adw.ActionRow({
            title: _('Model'),
            subtitle: _('opus, sonnet, haiku or a full model id. Empty uses Claude Code’s default.'),
        });
        const modelEntry = new Gtk.Entry({valign: Gtk.Align.CENTER, width_chars: 14});
        this._settings.bind('claude-code-model', modelEntry, 'text', Gio.SettingsBindFlags.DEFAULT);
        modelRow.add_suffix(modelEntry);
        group.add(modelRow);

        group.add(switchRow(this._settings, 'claude-code-allow-edits', _('Allow editing files'),
            _('Off: Claude Code can only read files and search the web. On: it can also edit and create files. It never runs commands.')));

        const pathRow = new Adw.ActionRow({
            title: _('Path to claude'),
            subtitle: _('Leave empty to find it automatically'),
        });
        const pathEntry = new Gtk.Entry({valign: Gtk.Align.CENTER, width_chars: 18, placeholder_text: '~/.local/bin/claude'});
        this._settings.bind('claude-code-path', pathEntry, 'text', Gio.SettingsBindFlags.DEFAULT);
        pathEntry.connect('activate', () => update().catch(logError));
        pathRow.add_suffix(pathEntry);
        group.add(pathRow);
        return group;
    }

    _buildLocalGroup() {
        const backend = this._backends.get('local');
        const group = new Adw.PreferencesGroup({
            title: _('Local model'),
            description: _('Talks to a model running on this computer through an OpenAI compatible server. In LM Studio, load a model and start the server in the Developer tab. Ollama works too with http://localhost:11434/v1.'),
        });

        const urlRow = new Adw.ActionRow({title: _('Server address')});
        const urlEntry = new Gtk.Entry({valign: Gtk.Align.CENTER, hexpand: true, placeholder_text: DEFAULT_LOCAL_URL});
        this._settings.bind('local-url', urlEntry, 'text', Gio.SettingsBindFlags.DEFAULT);
        urlRow.add_suffix(urlEntry);
        group.add(urlRow);

        const statusRow = new Adw.ActionRow({title: _('Status'), subtitle: _('Checking…')});
        const refresh = new Gtk.Button({icon_name: 'view-refresh-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: _('Check again')});
        statusRow.add_suffix(refresh);
        group.add(statusRow);

        const auto = _('Automatic (first model the server lists)');
        const modelList = new Gtk.StringList();
        const modelRow = new Adw.ComboRow({title: _('Model'), model: modelList});
        let filling = false;
        const fill = ids => {
            const current = this._settings.get_string('local-model');
            const all = [...new Set([current, ...ids])].filter(Boolean);
            filling = true;
            modelList.splice(0, modelList.get_n_items(), [auto, ...all]);
            modelRow.selected = current ? all.indexOf(current) + 1 : 0;
            filling = false;
        };
        modelRow.connect('notify::selected', () => {
            if (filling || !modelRow.selected_item)
                return;
            this._settings.set_string('local-model', modelRow.selected === 0 ? '' : modelRow.selected_item.string);
        });
        group.add(modelRow);
        fill([]);

        const check = async () => {
            statusRow.subtitle = _('Checking…');
            try {
                const ids = await backend.listModels();
                fill(ids);
                statusRow.subtitle = ids.length
                    ? _('Connected, %d models available').replace('%d', String(ids.length))
                    : _('Connected, but no models are available. Download or load one in LM Studio.');
            } catch (e) {
                statusRow.subtitle = e.message === 'LOCAL_UNREACHABLE'
                    ? _('Not running. Start the server in LM Studio or Ollama.')
                    : e.message;
            }
        };
        refresh.connect('clicked', () => check().catch(logError));
        urlEntry.connect('activate', () => check().catch(logError));
        check().catch(logError);

        const keyRow = new Adw.ActionRow({title: _('API key'), subtitle: _('Optional, only if your server needs one')});
        const keyEntry = new Gtk.PasswordEntry({show_peek_icon: true, valign: Gtk.Align.CENTER, hexpand: true});
        const saveKey = new Gtk.Button({label: _('Save'), valign: Gtk.Align.CENTER});
        keyRow.add_suffix(keyEntry);
        keyRow.add_suffix(saveKey);
        group.add(keyRow);
        getKey('local').then(k => {
            keyEntry.text = k;
        }).catch(logError);
        const doSave = async () => {
            try {
                await setKey('local', keyEntry.text.trim());
                this._toast(_('API key saved'));
                check().catch(logError);
            } catch (e) {
                this._toast(e.message);
            }
        };
        saveKey.connect('clicked', () => doSave());
        keyEntry.connect('activate', () => doSave());
        return group;
    }

    _buildPromptGroup() {
        const group = new Adw.PreferencesGroup({
            title: _('System prompt'),
            description: _('Instructions sent with every conversation. Leave empty to use the default.'),
        });
        const buffer = new Gtk.TextBuffer({text: this._settings.get_string('system-prompt') || DEFAULT_SYSTEM_PROMPT});
        const view = new Gtk.TextView({
            buffer,
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            top_margin: 10,
            bottom_margin: 10,
            left_margin: 12,
            right_margin: 12,
        });
        const scroller = new Gtk.ScrolledWindow({
            child: view,
            min_content_height: 120,
            css_classes: ['card'],
            hscrollbar_policy: Gtk.PolicyType.NEVER,
        });
        group.add(scroller);

        const buttons = new Gtk.Box({spacing: 6, halign: Gtk.Align.END, margin_top: 6});
        const reset = new Gtk.Button({label: _('Reset to default')});
        const save = new Gtk.Button({label: _('Save'), css_classes: ['suggested-action']});
        buttons.append(reset);
        buttons.append(save);
        group.add(buttons);

        save.connect('clicked', () => {
            const text = buffer.text.trim();
            this._settings.set_string('system-prompt', text === DEFAULT_SYSTEM_PROMPT ? '' : text);
            this._toast(_('System prompt saved'));
        });
        reset.connect('clicked', () => {
            this._settings.reset('system-prompt');
            buffer.text = DEFAULT_SYSTEM_PROMPT;
            this._toast(_('System prompt reset'));
        });
        return group;
    }

    _buildAppearanceGroup() {
        const group = new Adw.PreferencesGroup({title: _('Appearance')});
        const theme = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_string('gtk-theme');
        group.add(switchRow(this._settings, 'match-gtk-theme', _('Use the colours of my GTK theme'),
            isStockTheme(theme)
                ? _('Your theme (%s) is already supported by the window').replace('%s', theme)
                : _('Reads the colours of “%s” for the window. The compact chat always uses the shell theme.').replace('%s', theme)));

        const opacityRow = new Adw.ActionRow({
            title: _('Background opacity'),
            subtitle: _('In percent. Lower values make the compact chat and the window see-through'),
        });
        const scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 50, 100, 5);
        scale.set_size_request(180, -1);
        scale.valign = Gtk.Align.CENTER;
        scale.draw_value = true;
        scale.value_pos = Gtk.PositionType.LEFT;
        scale.digits = 0;
        scale.set_value(this._settings.get_int('background-opacity'));
        scale.connect('value-changed', () =>
            this._settings.set_int('background-opacity', Math.round(scale.get_value())));
        opacityRow.add_suffix(scale);
        group.add(opacityRow);

        group.add(switchRow(this._settings, 'background-blur', _('Blur behind the compact chat'),
            _('Only for the compact chat when it is see-through. Apps cannot blur behind their own window on Wayland.')));
        return group;
    }

    // Placement of the window. Apps cannot place their own windows on
    // Wayland, so the GNOME Shell extension does it when the window opens.
    _buildWindowGroup() {
        const group = new Adw.PreferencesGroup({
            title: _('Window'),
            description: _('The top bar extension places the window when it opens.'),
        });
        const layouts = ['floating', 'side-right', 'side-left'];
        const layoutRow = new Adw.ComboRow({
            title: _('Window style'),
            model: Gtk.StringList.new([_('Floating window'), _('Side panel on the right'), _('Side panel on the left')]),
            selected: Math.max(0, layouts.indexOf(this._settings.get_string('window-layout'))),
        });
        layoutRow.connect('notify::selected', () =>
            this._settings.set_string('window-layout', layouts[layoutRow.selected]));
        group.add(layoutRow);

        const spinRow = (key, title, subtitle, min, max, step) => {
            const row = new Adw.ActionRow({title, subtitle});
            const spin = Gtk.SpinButton.new_with_range(min, max, step);
            spin.valign = Gtk.Align.CENTER;
            this._settings.bind(key, spin, 'value', Gio.SettingsBindFlags.DEFAULT);
            row.add_suffix(spin);
            row.activatable_widget = spin;
            group.add(row);
            return row;
        };
        const heightRow = spinRow('window-height-percent', _('Window height'),
            _('In percent of the screen height'), 40, 100, 5);
        const widthRow = spinRow('side-panel-width', _('Side panel width'),
            _('In pixels'), 320, 1000, 20);
        const sync = () => {
            const floating = this._settings.get_string('window-layout') === 'floating';
            heightRow.visible = floating;
            widthRow.visible = !floating;
        };
        const syncId = this._settings.connect('changed::window-layout', sync);
        this.connect('destroy', () => this._settings.disconnect(syncId));
        sync();
        return group;
    }

    // Selected text actions for the quick question popup, one per line as
    // "Label: instruction".
    _buildTextActionsGroup() {
        const group = new Adw.PreferencesGroup({
            title: _('Actions for selected text'),
            description: _('Select text in any app and press Super+Shift+C: these buttons send the selection with the instruction. One per line, as “Label: instruction”.'),
        });
        const toText = () => this._settings.get_value('text-actions').deepUnpack()
            .map(([label, prompt]) => `${label}: ${prompt}`).join('\n');
        const buffer = new Gtk.TextBuffer({text: toText()});
        const view = new Gtk.TextView({
            buffer,
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            top_margin: 10,
            bottom_margin: 10,
            left_margin: 12,
            right_margin: 12,
        });
        group.add(new Gtk.ScrolledWindow({
            child: view,
            min_content_height: 110,
            css_classes: ['card'],
            hscrollbar_policy: Gtk.PolicyType.NEVER,
        }));
        const buttons = new Gtk.Box({spacing: 6, halign: Gtk.Align.END, margin_top: 6});
        const reset = new Gtk.Button({label: _('Reset to default')});
        const save = new Gtk.Button({label: _('Save'), css_classes: ['suggested-action']});
        buttons.append(reset);
        buttons.append(save);
        group.add(buttons);
        save.connect('clicked', () => {
            const actions = parseTextActions(buffer.text);
            this._settings.set_value('text-actions', new GLib.Variant('a(ss)', actions));
            buffer.text = toText();
            this._toast(_('Actions saved'));
        });
        reset.connect('clicked', () => {
            this._settings.reset('text-actions');
            buffer.text = toText();
        });
        return group;
    }

    _buildBehaviourGroup() {
        const group = new Adw.PreferencesGroup({title: _('Behaviour')});
        group.add(switchRow(this._settings, 'show-indicator', _('Show icon in the top bar')));
        group.add(switchRow(this._settings, 'compact-mode', _('Compact chat under the top bar icon'),
            _('Off: the icon and Super+C open the full window instead')));
        group.add(switchRow(this._settings, 'keep-running', _('Keep running in the background'),
            _('Closing the window only hides it, so it opens instantly next time')));

        group.add(this._shortcutRow('toggle-shortcut', _('Open or hide the assistant')));
        group.add(this._shortcutRow('quick-ask-shortcut', _('Quick question popup')));
        return group;
    }

    _shortcutRow(key, title) {
        const row = new Adw.ActionRow({title, activatable: true});
        const label = new Gtk.ShortcutLabel({
            disabled_text: _('Disabled'),
            valign: Gtk.Align.CENTER,
        });
        const sync = () => {
            label.accelerator = this._settings.get_strv(key)[0] ?? '';
        };
        sync();
        const changedId = this._settings.connect(`changed::${key}`, sync);
        row.connect('destroy', () => this._settings.disconnect(changedId));

        const reset = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: _('Reset to default'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        reset.connect('clicked', () => this._settings.reset(key));
        row.add_suffix(label);
        row.add_suffix(reset);
        row.connect('activated', () => this._captureShortcut(title, value => {
            this._settings.set_strv(key, value ? [value] : []);
        }));
        return row;
    }

    // A small window that waits for a key combination, like GNOME Settings.
    _captureShortcut(title, done) {
        const dialog = new Adw.Window({
            transient_for: this,
            modal: true,
            default_width: 420,
            resizable: false,
            title,
        });
        const page = new Adw.StatusPage({
            icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
            title: _('Press the new shortcut'),
            description: _('Press Esc to cancel or Backspace to disable the shortcut.'),
        });
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        box.append(new Adw.HeaderBar({show_title: false, css_classes: ['flat']}));
        box.append(page);
        dialog.content = box;

        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_c, keyval, _code, state) => {
            const mods = state & Gtk.accelerator_get_default_mod_mask();
            if (!mods && keyval === Gdk.KEY_Escape) {
                dialog.close();
                return Gdk.EVENT_STOP;
            }
            if (!mods && keyval === Gdk.KEY_BackSpace) {
                done('');
                dialog.close();
                return Gdk.EVENT_STOP;
            }
            const lower = Gdk.keyval_to_lower(keyval);
            if (isModifierKey(lower))
                return Gdk.EVENT_STOP;
            // Plain letters would break typing everywhere: require a
            // modifier, except for function keys and the like.
            const isFunctionKey = lower >= Gdk.KEY_F1 && lower <= Gdk.KEY_F35;
            if ((!mods && !isFunctionKey) || !Gtk.accelerator_valid(lower, mods)) {
                page.description = _('Use at least one modifier such as Super, Ctrl or Alt.');
                return Gdk.EVENT_STOP;
            }
            done(Gtk.accelerator_name(lower, mods));
            dialog.close();
            return Gdk.EVENT_STOP;
        });
        dialog.add_controller(keys);
        dialog.present();
    }

    _buildDataGroup() {
        const group = new Adw.PreferencesGroup({title: _('Conversations')});
        group.add(switchRow(this._settings, 'save-history', _('Save conversations'),
            _('Stored only on this computer')));

        const clearRow = new Adw.ActionRow({title: _('Delete all saved conversations')});
        const clear = new Gtk.Button({
            label: _('Delete'),
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        clear.connect('clicked', () => {
            History.clearAll();
            this._toast(_('All conversations deleted'));
            this.application?.activate_action('history-changed', null);
        });
        clearRow.add_suffix(clear);
        group.add(clearRow);
        return group;
    }
});

function isModifierKey(keyval) {
    return [
        Gdk.KEY_Shift_L, Gdk.KEY_Shift_R, Gdk.KEY_Control_L, Gdk.KEY_Control_R,
        Gdk.KEY_Alt_L, Gdk.KEY_Alt_R, Gdk.KEY_Meta_L, Gdk.KEY_Meta_R,
        Gdk.KEY_Super_L, Gdk.KEY_Super_R, Gdk.KEY_Hyper_L, Gdk.KEY_Hyper_R,
        Gdk.KEY_ISO_Level3_Shift, Gdk.KEY_Caps_Lock,
    ].includes(keyval);
}

