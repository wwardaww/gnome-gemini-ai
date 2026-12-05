// SPDX-License-Identifier: GPL-2.0-or-later
// GNOME Shell names a window after the .desktop file that matches its app
// id. Without one the dock and Alt+Tab show "io.github.wwardaww.AIAssistant",
// so write a small hidden entry for this user. It is rewritten only when its
// content changes (for example when the extension moves).

import GLib from 'gi://GLib';

import {APP_ID, APP_NAME, ROOT_DIR} from './config.js';

export function desktopEntryText() {
    const main = GLib.build_filenamev([ROOT_DIR, 'app', 'main.js']);
    const icon = GLib.build_filenamev([ROOT_DIR, 'data', 'icons', 'hicolor', 'scalable', 'apps', `${APP_ID}.svg`]);
    const quote = s => `"${s.replace(/(["`$\\])/g, '\\$1')}"`;
    return [
        '[Desktop Entry]',
        'Type=Application',
        `Name=${APP_NAME}`,
        'Comment=Chat with an AI assistant from the top bar',
        `Exec=gjs -m ${quote(main)}`,
        `Icon=${icon}`,
        'Terminal=false',
        'Categories=Utility;',
        // The extension starts the app; do not list it in the app grid.
        'NoDisplay=true',
        'DBusActivatable=false',
        `StartupWMClass=${APP_ID}`,
        '',
    ].join('\n');
}

export function ensureDesktopEntry() {
    try {
        const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications']);
        const path = GLib.build_filenamev([dir, `${APP_ID}.desktop`]);
        const text = desktopEntryText();
        if (GLib.file_test(path, GLib.FileTest.EXISTS)) {
            const [, bytes] = GLib.file_get_contents(path);
            if (new TextDecoder().decode(bytes) === text)
                return;
        }
        GLib.mkdir_with_parents(dir, 0o755);
        GLib.file_set_contents(path, text);
    } catch (e) {
        console.warn(`Could not write the desktop entry: ${e.message}`);
    }
}
