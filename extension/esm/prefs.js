// SPDX-License-Identifier: GPL-2.0-or-later
// The extension's own settings: everything the top bar chat needs works
// without the AI Assistant app. Claude Code, the window and the saved
// conversations are set in the app.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {APP_ID} from './core/constants.js';
import {shellBackends} from './core/chat.js';
import {
    appearanceGroup, behaviourGroup, promptGroup, providerGroups, textActionsGroup,
} from './core/settingsGroups.js';

const INSTALL_URL = 'https://github.com/wwardaww/gnome-gemini-ai#install';

function fillWindow(window, settings) {
    const ctx = {
        settings,
        _,
        window,
        toast: text => window.add_toast(new Adw.Toast({title: text, timeout: 3})),
        backends: shellBackends(settings),
    };

    // The app is a separate, D-Bus activatable package: calling its
    // "preferences" action starts it if it is installed.
    const openAppSettings = () => {
        try {
            Gio.DBus.session.call_sync(APP_ID, `/${APP_ID.replace(/\./g, '/')}`,
                'org.freedesktop.Application', 'ActivateAction',
                new GLib.Variant('(sava{sv})', ['preferences', [], {}]),
                null, Gio.DBusCallFlags.NONE, -1, null);
        } catch {
            Gtk.show_uri(window, INSTALL_URL, Gdk.CURRENT_TIME);
        }
    };
    const appButton = () => {
        const button = new Gtk.Button({
            label: _('Open the AI Assistant app’s settings'),
            halign: Gtk.Align.CENTER,
            css_classes: ['pill'],
            margin_top: 12,
        });
        button.connect('clicked', openAppSettings);
        return button;
    };

    const claudeCode = new Adw.PreferencesGroup({
        title: _('Claude Code'),
        description: _('Claude Code runs in the AI Assistant app, with your own Claude login. Install the app, then sign in from its settings.'),
    });
    claudeCode.add(appButton());

    const page = new Adw.PreferencesPage({icon_name: 'preferences-system-symbolic', title: _('General')});
    for (const g of providerGroups(ctx, claudeCode))
        page.add(g);
    page.add(promptGroup(ctx));
    page.add(behaviourGroup(ctx));
    page.add(appearanceGroup(ctx));
    page.add(textActionsGroup(ctx));

    const app = new Adw.PreferencesGroup({
        title: _('AI Assistant app'),
        description: _('Optional. The app adds the full window with files, screenshots, saved conversations and Claude Code. Its settings also cover the window style.'),
    });
    app.add(appButton());
    page.add(app);

    window.add(page);
    window.set_default_size(600, 720);
}

export default class AssistantPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        fillWindow(window, this.getSettings());
    }
}
