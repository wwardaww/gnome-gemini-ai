// SPDX-License-Identifier: GPL-2.0-or-later
// The extension's settings page. Everything the compact chat needs is set
// here; Claude Code, the window and saved conversations are in the app.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {APP_ID} from '../core/constants.js';
import {shellBackends} from '../core/chat.js';
import {HttpClient} from '../core/http.js';
import {appearanceGroup, behaviourGroup, promptGroup, providerGroups, textActionsGroup} from './settingsGroups.js';

const INSTALL_URL = 'https://github.com/wwardaww/gnome-gemini-ai#install';

// The app is D-Bus activatable: calling its "preferences" action starts it.
// Without the app, open the install instructions.
function openAppSettings(window) {
    Gio.DBus.session.call(APP_ID, `/${APP_ID.replace(/\./g, '/')}`,
        'org.freedesktop.Application', 'ActivateAction',
        new GLib.Variant('(sava{sv})', ['preferences', [], {}]),
        null, Gio.DBusCallFlags.NONE, -1, null,
        (connection, res) => {
            try {
                connection.call_finish(res);
            } catch {
                new Gtk.UriLauncher({uri: INSTALL_URL}).launch(window, null, null);
            }
        });
}

function appSettingsButton(window, _) {
    const button = new Gtk.Button({
        label: _('Open the AI Assistant app’s settings'),
        halign: Gtk.Align.CENTER,
        css_classes: ['pill'],
        margin_top: 12,
    });
    button.connect('clicked', () => openAppSettings(window));
    return button;
}

/**
 * @param {Adw.PreferencesWindow} window
 * @param {Gio.Settings} settings
 * @param {Function} _ gettext
 */
export function fillPreferencesWindow(window, settings, _) {
    const http = new HttpClient();
    window.connect('close-request', () => {
        http.destroy();
        return false;
    });
    const ctx = {
        settings,
        _,
        window,
        toast: text => window.add_toast(new Adw.Toast({title: text, timeout: 3})),
        backends: shellBackends(settings, http),
    };

    const claudeCode = new Adw.PreferencesGroup({
        title: _('Claude Code'),
        description: _('Claude Code runs in the AI Assistant app, with your own Claude login. Install the app, then sign in from its settings.'),
    });
    claudeCode.add(appSettingsButton(window, _));

    const page = new Adw.PreferencesPage({icon_name: 'preferences-system-symbolic', title: _('General')});
    for (const group of providerGroups(ctx, claudeCode))
        page.add(group);
    page.add(promptGroup(ctx));
    page.add(behaviourGroup(ctx));
    page.add(appearanceGroup(ctx));
    page.add(textActionsGroup(ctx));

    const app = new Adw.PreferencesGroup({
        title: _('AI Assistant app'),
        description: _('Optional. The app adds the full window with files, screenshots, saved conversations and Claude Code. ' +
            'Its settings also cover the window style.'),
    });
    app.add(appSettingsButton(window, _));
    page.add(app);

    window.add(page);
    window.set_default_size(600, 720);
}
