// SPDX-License-Identifier: GPL-2.0-or-later
// Settings window. Uses only widgets that exist in libadwaita 1.1
// (Ubuntu 22.04) and picks newer ones when they are available.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {DEFAULT_SYSTEM_PROMPT} from './config.js';
import {getKey, setKey} from './secrets.js';
import {GeminiBackend, FALLBACK_MODELS} from './backends/gemini.js';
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
    _init({settings, ...params}) {
        super._init({
            title: _('Preferences'),
            search_enabled: false,
            default_width: 600,
            default_height: 720,
            ...params,
        });
        this._settings = settings;
        this._backend = new GeminiBackend();

        const page = new Adw.PreferencesPage({icon_name: 'preferences-system-symbolic', title: _('General')});
        page.add(this._buildGeminiGroup());
        page.add(this._buildPromptGroup());
        page.add(this._buildBehaviourGroup());
        page.add(this._buildDataGroup());
        this.add(page);
    }

    _toast(text) {
        this.add_toast(new Adw.Toast({title: text, timeout: 3}));
    }

    _buildGeminiGroup() {
        const group = new Adw.PreferencesGroup({
            title: _('Gemini'),
            description: _('Uses your own Gemini API key. Get one for free at aistudio.google.com/apikey.'),
        });

        // API key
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

        getKey('gemini').then(k => {
            keyEntry.text = k;
        }).catch(logError);

        const doSave = async () => {
            try {
                await setKey('gemini', keyEntry.text.trim());
                this._toast(_('API key saved'));
                this._loadModels();
            } catch (e) {
                this._toast(e.message);
            }
        };
        saveKey.connect('clicked', () => doSave());
        keyEntry.connect('activate', () => doSave());

        // Model
        this._modelList = new Gtk.StringList();
        this._modelRow = new Adw.ComboRow({
            title: _('Model'),
            subtitle: _('“latest” models always point to Google’s newest version'),
            model: this._modelList,
        });
        this._modelRow.connect('notify::selected', () => {
            if (this._fillingModels)
                return;
            const item = this._modelRow.selected_item;
            if (item)
                this._settings.set_string('gemini-model', item.string);
        });
        group.add(this._modelRow);
        this._fillModels(FALLBACK_MODELS);
        this._loadModels();

        group.add(switchRow(this._settings, 'gemini-web-search', _('Search the web'),
            _('Lets Gemini use Google Search for up-to-date answers')));
        return group;
    }

    _fillModels(ids) {
        const current = this._settings.get_string('gemini-model');
        const all = [...new Set([current, ...ids])].filter(Boolean);
        this._fillingModels = true;
        this._modelList.splice(0, this._modelList.get_n_items(), all);
        this._modelRow.selected = Math.max(0, all.indexOf(current));
        this._fillingModels = false;
    }

    async _loadModels() {
        try {
            this._fillModels(await this._backend.listModels());
        } catch (e) {
            if (e.message !== 'NO_API_KEY')
                console.warn(`Could not list Gemini models: ${e.message}`);
        }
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

    _buildBehaviourGroup() {
        const group = new Adw.PreferencesGroup({title: _('Behaviour')});
        group.add(switchRow(this._settings, 'show-indicator', _('Show icon in the top bar')));
        group.add(switchRow(this._settings, 'keep-running', _('Keep running in the background'),
            _('Closing the window only hides it, so it opens instantly next time')));

        const shortcutRow = new Adw.ActionRow({
            title: _('Keyboard shortcut'),
            subtitle: GLib.markup_escape_text(_('For example <Super>c. Leave empty to disable.'), -1),
        });
        const entry = new Gtk.Entry({
            valign: Gtk.Align.CENTER,
            text: this._settings.get_strv('toggle-shortcut')[0] ?? '',
            width_chars: 14,
        });
        entry.connect('activate', () => {
            const value = entry.text.trim();
            if (!value) {
                this._settings.set_strv('toggle-shortcut', []);
                this._toast(_('Shortcut disabled'));
                return;
            }
            const [ok, key] = Gtk.accelerator_parse(value);
            if (!ok || !key) {
                this._toast(_('That is not a valid shortcut'));
                return;
            }
            this._settings.set_strv('toggle-shortcut', [value]);
            this._toast(_('Shortcut saved'));
        });
        shortcutRow.add_suffix(entry);
        group.add(shortcutRow);
        return group;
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
