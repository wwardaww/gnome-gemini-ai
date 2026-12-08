// SPDX-License-Identifier: GPL-2.0-or-later
// Settings groups shared by the extension's preferences and the AI Assistant
// app's Preferences window, so both edit the same keys the same way.
//
// Every builder takes a context:
//   {settings, _ (gettext), toast(text), window (for dialogs),
//    backends (id -> backend with listModels())}

import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {DEFAULT_SYSTEM_PROMPT} from '../core/constants.js';
import {getKey, setKey} from '../core/secrets.js';
import {FALLBACK_MODELS as GEMINI_MODELS} from '../core/backends/gemini.js';
import {FALLBACK_MODELS as ANTHROPIC_MODELS} from '../core/backends/anthropic.js';
import {DEFAULT_URL as DEFAULT_LOCAL_URL} from '../core/backends/local.js';
import {parseTextActions} from './textActions.js';

export const PROVIDER_IDS = ['gemini', 'anthropic', 'claude-code', 'local'];

const logError = e => console.warn(e.message);

export function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.ActionRow({title, subtitle});
    const toggle = new Gtk.Switch({valign: Gtk.Align.CENTER});
    settings.bind(key, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(toggle);
    row.activatable_widget = toggle;
    return row;
}

// Connect to a settings signal for as long as `widget` lives.
function watch(ctx, widget, signal, fn) {
    const id = ctx.settings.connect(signal, fn);
    widget.connect('destroy', () => ctx.settings.disconnect(id));
}

/**
 * The provider picker plus one group per provider; only the chosen
 * provider's group is visible.
 *
 * @param {object} ctx
 * @param {Adw.PreferencesGroup} claudeCodeGroup the app's or the extension's
 * @returns {Adw.PreferencesGroup[]}
 */
export function providerGroups(ctx, claudeCodeGroup) {
    const {settings, _} = ctx;
    const picker = new Adw.PreferencesGroup({title: _('Provider')});
    const names = [
        _('Gemini (API key)'),
        _('Claude API (API key)'),
        _('Claude Code (your own login)'),
        _('Local model (LM Studio, Ollama…)'),
    ];
    const row = new Adw.ComboRow({
        title: _('Talk to'),
        model: Gtk.StringList.new(names),
        selected: Math.max(0, PROVIDER_IDS.indexOf(settings.get_string('backend'))),
    });
    row.connect('notify::selected', () => settings.set_string('backend', PROVIDER_IDS[row.selected]));
    picker.add(row);

    const groups = {
        'gemini': apiGroup(ctx, {
            id: 'gemini',
            title: _('Gemini'),
            description: _('Uses your own Gemini API key. Get one for free at aistudio.google.com/apikey.'),
            modelKey: 'gemini-model',
            webKey: 'gemini-web-search',
            webSubtitle: _('Lets Gemini use Google Search for up-to-date answers'),
            fallback: GEMINI_MODELS,
        }),
        'anthropic': apiGroup(ctx, {
            id: 'anthropic',
            title: _('Claude API'),
            description: _('Uses your own Anthropic API key from platform.claude.com. Usage is billed to that key.'),
            modelKey: 'anthropic-model',
            webKey: 'anthropic-web-search',
            webSubtitle: _('Lets Claude search the web (billed per search)'),
            fallback: ANTHROPIC_MODELS,
        }),
        'claude-code': claudeCodeGroup,
        'local': localGroup(ctx),
    };
    const sync = () => {
        const current = settings.get_string('backend');
        for (const [id, g] of Object.entries(groups))
            g.visible = id === current;
    };
    watch(ctx, picker, 'changed::backend', sync);
    sync();
    return [picker, ...Object.values(groups)];
}

function apiGroup(ctx, {id, title, description, modelKey, webKey, webSubtitle, fallback}) {
    const {settings, _} = ctx;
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
        const current = settings.get_string(modelKey);
        const all = [...new Set([current, ...ids])].filter(Boolean);
        filling = true;
        modelList.splice(0, modelList.get_n_items(), all);
        modelRow.selected = Math.max(0, all.indexOf(current));
        filling = false;
    };
    const load = async () => {
        try {
            fill(await ctx.backends[id].listModels());
        } catch (e) {
            if (e.message !== 'NO_API_KEY')
                console.warn(`Could not list ${id} models: ${e.message}`);
        }
    };
    modelRow.connect('notify::selected', () => {
        if (!filling && modelRow.selected_item)
            settings.set_string(modelKey, modelRow.selected_item.string);
    });
    group.add(modelRow);
    fill(fallback);
    load();

    const doSave = async () => {
        try {
            await setKey(id, keyEntry.text.trim());
            ctx.toast(_('API key saved'));
            load();
        } catch (e) {
            ctx.toast(e.message);
        }
    };
    saveKey.connect('clicked', () => doSave());
    keyEntry.connect('activate', () => doSave());

    group.add(switchRow(settings, webKey, _('Search the web'), webSubtitle));
    return group;
}

function localGroup(ctx) {
    const {settings, _} = ctx;
    const group = new Adw.PreferencesGroup({
        title: _('Local model'),
        description: _('Talks to a model running on this computer through an OpenAI compatible server. ' +
            'In LM Studio, load a model and start the server in the Developer tab. Ollama works too with http://localhost:11434/v1.'),
    });

    const urlRow = new Adw.ActionRow({title: _('Server address')});
    const urlEntry = new Gtk.Entry({valign: Gtk.Align.CENTER, hexpand: true, placeholder_text: DEFAULT_LOCAL_URL});
    settings.bind('local-url', urlEntry, 'text', Gio.SettingsBindFlags.DEFAULT);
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
        const current = settings.get_string('local-model');
        const all = [...new Set([current, ...ids])].filter(Boolean);
        filling = true;
        modelList.splice(0, modelList.get_n_items(), [auto, ...all]);
        modelRow.selected = current ? all.indexOf(current) + 1 : 0;
        filling = false;
    };
    modelRow.connect('notify::selected', () => {
        if (filling || !modelRow.selected_item)
            return;
        settings.set_string('local-model', modelRow.selected === 0 ? '' : modelRow.selected_item.string);
    });
    group.add(modelRow);
    fill([]);

    const check = async () => {
        statusRow.subtitle = _('Checking…');
        try {
            const ids = await ctx.backends['local'].listModels();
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
    // Only probe the server when the local provider is chosen.
    if (settings.get_string('backend') === 'local')
        check().catch(logError);
    else
        statusRow.subtitle = '';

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
            ctx.toast(_('API key saved'));
            check().catch(logError);
        } catch (e) {
            ctx.toast(e.message);
        }
    };
    saveKey.connect('clicked', () => doSave());
    keyEntry.connect('activate', () => doSave());
    return group;
}

// A text box with "Reset to default" and "Save" buttons below it.
function textBoxGroup(ctx, {title, description, height, read, save, reset}) {
    const {_} = ctx;
    const group = new Adw.PreferencesGroup({title, description});
    const buffer = new Gtk.TextBuffer({text: read()});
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
        min_content_height: height,
        css_classes: ['card'],
        hscrollbar_policy: Gtk.PolicyType.NEVER,
    }));
    const buttons = new Gtk.Box({spacing: 6, halign: Gtk.Align.END, margin_top: 6});
    const resetButton = new Gtk.Button({label: _('Reset to default')});
    const saveButton = new Gtk.Button({label: _('Save'), css_classes: ['suggested-action']});
    buttons.append(resetButton);
    buttons.append(saveButton);
    group.add(buttons);
    saveButton.connect('clicked', () => {
        save(buffer.text);
        buffer.text = read();
    });
    resetButton.connect('clicked', () => {
        reset();
        buffer.text = read();
    });
    return group;
}

export function promptGroup(ctx) {
    const {settings, _} = ctx;
    return textBoxGroup(ctx, {
        title: _('System prompt'),
        description: _('Instructions sent with every conversation. Leave empty to use the default.'),
        height: 120,
        read: () => settings.get_string('system-prompt') || DEFAULT_SYSTEM_PROMPT,
        save: text => {
            text = text.trim();
            settings.set_string('system-prompt', text === DEFAULT_SYSTEM_PROMPT ? '' : text);
            ctx.toast(_('System prompt saved'));
        },
        reset: () => {
            settings.reset('system-prompt');
            ctx.toast(_('System prompt reset'));
        },
    });
}

// Selected text actions for the quick question popup, one per line as
// "Label: instruction".
export function textActionsGroup(ctx) {
    const {settings, _} = ctx;
    return textBoxGroup(ctx, {
        title: _('Actions for selected text'),
        description: _('Select text in any app and press Super+Shift+C: these buttons send the selection with the instruction. One per line, as “Label: instruction”.'),
        height: 110,
        read: () => settings.get_value('text-actions').deepUnpack()
            .map(([label, prompt]) => `${label}: ${prompt}`).join('\n'),
        save: text => {
            settings.set_value('text-actions', new GLib.Variant('a(ss)', parseTextActions(text)));
            ctx.toast(_('Actions saved'));
        },
        reset: () => settings.reset('text-actions'),
    });
}

/**
 * Opacity and blur. `extraRows` (e.g. the app's theme switch) go first.
 *
 * @param {object} ctx
 * @param {Gtk.Widget[]} extraRows
 */
export function appearanceGroup(ctx, extraRows = []) {
    const {settings, _} = ctx;
    const group = new Adw.PreferencesGroup({title: _('Appearance')});
    for (const row of extraRows)
        group.add(row);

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
    scale.set_value(settings.get_int('background-opacity'));
    scale.connect('value-changed', () =>
        settings.set_int('background-opacity', Math.round(scale.get_value())));
    opacityRow.add_suffix(scale);
    group.add(opacityRow);

    group.add(switchRow(settings, 'background-blur', _('Blur behind the compact chat'),
        _('Only for the compact chat when it is see-through. Apps cannot blur behind their own window on Wayland.')));
    return group;
}

/**
 * Top bar icon, compact chat and shortcuts. `extraRows` go after the
 * switches (the app adds "Keep running in the background").
 *
 * @param {object} ctx
 * @param {Gtk.Widget[]} extraRows
 */
export function behaviourGroup(ctx, extraRows = []) {
    const {settings, _} = ctx;
    const group = new Adw.PreferencesGroup({title: _('Behaviour')});
    group.add(switchRow(settings, 'show-indicator', _('Show icon in the top bar')));
    group.add(switchRow(settings, 'compact-mode', _('Compact chat under the top bar icon'),
        _('Off: the icon and Super+C open the full window instead')));
    for (const row of extraRows)
        group.add(row);
    group.add(shortcutRow(ctx, 'toggle-shortcut', _('Open or hide the assistant')));
    group.add(shortcutRow(ctx, 'quick-ask-shortcut', _('Quick question popup')));
    return group;
}

function shortcutRow(ctx, key, title) {
    const {settings, _} = ctx;
    const row = new Adw.ActionRow({title, activatable: true});
    const label = new Gtk.ShortcutLabel({
        disabled_text: _('Disabled'),
        valign: Gtk.Align.CENTER,
    });
    const sync = () => {
        label.accelerator = settings.get_strv(key)[0] ?? '';
    };
    sync();
    watch(ctx, row, `changed::${key}`, sync);

    const reset = new Gtk.Button({
        icon_name: 'edit-undo-symbolic',
        tooltip_text: _('Reset to default'),
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
    });
    reset.connect('clicked', () => settings.reset(key));
    row.add_suffix(label);
    row.add_suffix(reset);
    row.connect('activated', () => captureShortcut(ctx, title, value => {
        settings.set_strv(key, value ? [value] : []);
    }));
    return row;
}

// A small window that waits for a key combination, like GNOME Settings.
function captureShortcut(ctx, title, done) {
    const {_} = ctx;
    const dialog = new Adw.Window({
        transient_for: ctx.window,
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

function isModifierKey(keyval) {
    return [
        Gdk.KEY_Shift_L, Gdk.KEY_Shift_R, Gdk.KEY_Control_L, Gdk.KEY_Control_R,
        Gdk.KEY_Alt_L, Gdk.KEY_Alt_R, Gdk.KEY_Meta_L, Gdk.KEY_Meta_R,
        Gdk.KEY_Super_L, Gdk.KEY_Super_R, Gdk.KEY_Hyper_L, Gdk.KEY_Hyper_R,
        Gdk.KEY_ISO_Level3_Shift, Gdk.KEY_Caps_Lock,
    ].includes(keyval);
}
