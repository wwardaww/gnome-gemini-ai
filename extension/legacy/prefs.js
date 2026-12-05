// SPDX-License-Identifier: GPL-2.0-or-later
// GNOME 42-44. All settings live in the assistant app; this opens them there.

/* exported init fillPreferencesWindow */

const {GLib, Gio, Gtk, Adw} = imports.gi;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();
const _ = ExtensionUtils.gettext;

function init() {
    ExtensionUtils.initTranslations();
}

function fillPreferencesWindow(window) {
    const openAppSettings = () => {
        Gio.Subprocess.new(['gjs', '-m', GLib.build_filenamev([Me.path, 'app', 'main.js']), '--preferences'],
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
