// SPDX-License-Identifier: GPL-2.0-or-later
// Settings window. Uses only widgets that exist in libadwaita 1.1
// (Ubuntu 22.04) and picks newer ones when they are available.

import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {isStockTheme} from './themeColors.js';
import {
    appearanceGroup, behaviourGroup, promptGroup, providerGroups, switchRow, textActionsGroup,
} from '../core/settingsGroups.js';
import * as History from './history.js';
import {_} from './i18n.js';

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
        const ctx = {
            settings,
            _,
            window: this,
            toast: text => this.add_toast(new Adw.Toast({title: text, timeout: 3})),
            backends: Object.fromEntries(['gemini', 'anthropic', 'local'].map(id => [id, backends.get(id)])),
        };
        this._ctx = ctx;
        for (const g of providerGroups(ctx, this._buildClaudeCodeGroup()))
            page.add(g);
        page.add(promptGroup(ctx));
        page.add(behaviourGroup(ctx, [switchRow(settings, 'keep-running', _('Keep running in the background'),
            _('Closing the window only hides it, so it opens instantly next time'))]));
        const theme = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_string('gtk-theme');
        page.add(appearanceGroup(ctx, [switchRow(settings, 'match-gtk-theme', _('Use the colours of my GTK theme'),
            isStockTheme(theme)
                ? _('Your theme (%s) is already supported by the window').replace('%s', theme)
                : _('Reads the colours of “%s” for the window. The compact chat always uses the shell theme.').replace('%s', theme))]));
        page.add(this._buildWindowGroup());
        page.add(textActionsGroup(ctx));
        page.add(this._buildDataGroup());
        this.add(page);
    }

    _toast(text) {
        this._ctx.toast(text);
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
