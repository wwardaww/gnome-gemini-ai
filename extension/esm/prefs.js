// SPDX-License-Identifier: GPL-2.0-or-later
// All settings live in the assistant app. This page opens them there.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const APP_ID = 'io.github.wwardaww.AIAssistant';
const INSTALL_URL = 'https://github.com/wwardaww/gnome-gemini-ai#install';

export default class AssistantPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        // The app is a separate, D-Bus activatable package: calling its
        // "preferences" action starts it if needed.
        const openAppSettings = () => {
            try {
                Gio.DBus.session.call_sync(APP_ID, `/${APP_ID.replace(/\./g, '/')}`,
                    'org.freedesktop.Application', 'ActivateAction',
                    new GLib.Variant('(sava{sv})', ['preferences', [], {}]),
                    null, Gio.DBusCallFlags.NONE, -1, null);
                window.close();
            } catch {
                Gtk.show_uri(window, INSTALL_URL, Gdk.CURRENT_TIME);
            }
        };

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({
            title: _('AI Assistant'),
            description: _('API keys, model, system prompt and everything else are set in the AI Assistant app, which is installed separately.'),
        });
        const button = new Gtk.Button({
            label: _('Open assistant settings'),
            halign: Gtk.Align.CENTER,
            css_classes: ['pill', 'suggested-action'],
            margin_top: 12,
        });
        button.connect('clicked', openAppSettings);
        group.add(button);
        page.add(group);
        window.add(page);
        window.set_default_size(480, 260);
    }
}
