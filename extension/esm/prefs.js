// SPDX-License-Identifier: GPL-2.0-or-later
// All settings live in the assistant app. This page opens them there.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class AssistantPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const openAppSettings = () => {
            Gio.Subprocess.new(['gjs', '-m', GLib.build_filenamev([this.path, 'app', 'main.js']), '--preferences'],
                Gio.SubprocessFlags.NONE);
            window.close();
        };

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({
            title: _('Desktop AI Assistant'),
            description: _('API keys, model, system prompt and everything else are set in the assistant itself.'),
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
