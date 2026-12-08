// SPDX-License-Identifier: GPL-2.0-or-later
// Test builds of 3.0 (when the app was still inside the extension) wrote a
// hidden desktop entry for this user that starts the app from the extension
// folder. It would hide the installed entry, so remove it.

import GLib from 'gi://GLib';

import {APP_ID} from './config.js';

export function removeOldDesktopEntry() {
    const path = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications', `${APP_ID}.desktop`]);
    try {
        if (!GLib.file_test(path, GLib.FileTest.EXISTS))
            return;
        const [, bytes] = GLib.file_get_contents(path);
        const text = new TextDecoder().decode(bytes);
        if (text.includes('/gnome-shell/extensions/') && text.includes('NoDisplay=true'))
            GLib.unlink(path);
    } catch (e) {
        console.warn(`Could not check the old desktop entry: ${e.message}`);
    }
}
