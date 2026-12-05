// SPDX-License-Identifier: GPL-2.0-or-later
// Finds the user's GTK 3 theme and applies its colours (see themeColors.js).

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {adwaitaCss, isStockTheme, parseDefineColors, yaruAccentCss} from './themeColors.js';

function themeDirs(name) {
    return [
        GLib.build_filenamev([GLib.get_home_dir(), '.themes', name]),
        GLib.build_filenamev([GLib.get_user_data_dir(), 'themes', name]),
        ...GLib.get_system_data_dirs().map(d => GLib.build_filenamev([d, 'themes', name])),
    ];
}

function readFile(path) {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        return new TextDecoder().decode(bytes);
    } catch {
        return null;
    }
}

// Read a stylesheet and the local files it @imports (themes often keep the
// colours in an imported file).
function readWithImports(path, depth = 0) {
    const css = readFile(path);
    if (css === null || depth > 3)
        return css ?? '';
    const dir = GLib.path_get_dirname(path);
    let out = '';
    for (const m of css.matchAll(/@import\s+(?:url\()?\s*["']?([^"')]+)["']?\s*\)?\s*;/g)) {
        let target = m[1];
        if (target.startsWith('resource:') || target.startsWith('http'))
            continue;
        if (target.startsWith('file://'))
            target = target.slice(7);
        if (!GLib.path_is_absolute(target))
            target = GLib.build_filenamev([dir, target]);
        out += readWithImports(target, depth + 1);
    }
    return out + css;
}

/** The theme's colours as libadwaita CSS, or ''. */
export function themeCss(themeName, dark) {
    // Ubuntu's libadwaita follows the Yaru accent itself in some releases,
    // newer libadwaita follows the GNOME accent colour. Otherwise add it.
    if (/^Yaru/.test(themeName ?? ''))
        return Adw.StyleManager.get_default().system_supports_accent_colors ? '' : yaruAccentCss(themeName);
    if (isStockTheme(themeName))
        return '';
    const names = dark ? ['gtk-dark.css', 'gtk.css'] : ['gtk.css'];
    // gtk-4.0 first: themes that support libadwaita define its colour names there.
    for (const dir of themeDirs(themeName)) {
        for (const path of ['gtk-4.0', 'gtk-3.0'].flatMap(sub =>
            names.map(name => GLib.build_filenamev([dir, sub, name])))) {
            if (!GLib.file_test(path, GLib.FileTest.EXISTS))
                continue;
            const css = adwaitaCss(parseDefineColors(readWithImports(path)));
            if (css)
                return css;
        }
    }
    return '';
}

/**
 * Keep the app's colours in sync with the GTK 3 theme while the
 * `match-gtk-theme` setting is on.
 */
export class ThemeMatcher {
    constructor(settings) {
        this._settings = settings;
        this._provider = null;
        const source = Gio.SettingsSchemaSource.get_default();
        this._interface = source?.lookup('org.gnome.desktop.interface', true)
            ? new Gio.Settings({schema_id: 'org.gnome.desktop.interface'})
            : null;
        this._style = Adw.StyleManager.get_default();
        this._interface?.connect('changed::gtk-theme', () => this.update());
        this._style.connect('notify::dark', () => this.update());
        settings.connect('changed::match-gtk-theme', () => this.update());
        this.update();
    }

    get themeName() {
        return this._interface?.get_string('gtk-theme') ?? '';
    }

    update() {
        const display = Gdk.Display.get_default();
        if (this._provider) {
            Gtk.StyleContext.remove_provider_for_display(display, this._provider);
            this._provider = null;
        }
        if (!this._settings.get_boolean('match-gtk-theme'))
            return;
        const css = themeCss(this.themeName, this._style.dark);
        if (!css)
            return;
        this._provider = new Gtk.CssProvider();
        if (this._provider.load_from_string)
            this._provider.load_from_string(css);
        else
            this._provider.load_from_data(css, -1);
        // Above libadwaita's own colours, below the user's gtk.css.
        Gtk.StyleContext.add_provider_for_display(display, this._provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1);
    }
}
