// SPDX-License-Identifier: GPL-2.0-or-later
// Places the app's chat window as set in its Preferences: floating with a
// height in percent of the screen, or a side panel at the right or left
// edge. Apps cannot place their own windows on Wayland; the shell can.

import GLib from 'gi://GLib';

import {isAssistantWindow} from './appLauncher.js';

const PLACE_DELAY_MS = 100;
const LAYOUT_KEYS = ['window-layout', 'window-height-percent', 'side-panel-width'];

// The chat window is the app's GtkApplicationWindow; dialogs such as
// Preferences are not, so they have no window object path.
function isChatWindow(win) {
    return isAssistantWindow(win) && !!win.get_gtk_window_object_path();
}

function isMaximizedOrFullscreen(win) {
    return win.maximized_horizontally || win.maximized_vertically || win.is_fullscreen();
}

export class WindowPlacer {
    constructor(settings) {
        this._settings = settings;
        this._timeouts = new Set();
        this._createdId = global.display.connect('window-created', (_display, win) => {
            const shownId = win.connect('shown', () => {
                win.disconnect(shownId);
                if (isChatWindow(win))
                    this._placeSoon(win);
            });
        });
        this._settingsIds = LAYOUT_KEYS.map(key =>
            settings.connect(`changed::${key}`, () => this._placeAll()));
    }

    _placeSoon(win) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PLACE_DELAY_MS, () => {
            this._timeouts.delete(id);
            this._place(win);
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }

    _placeAll() {
        for (const win of global.display.list_all_windows()) {
            if (isChatWindow(win))
                this._place(win);
        }
    }

    _place(win) {
        if (!win.get_compositor_private() || isMaximizedOrFullscreen(win))
            return;
        const work = win.get_work_area_current_monitor();
        const layout = this._settings.get_string('window-layout');
        if (layout === 'side-right' || layout === 'side-left') {
            const width = Math.min(this._settings.get_int('side-panel-width'), work.width);
            const x = layout === 'side-right' ? work.x + work.width - width : work.x;
            win.move_resize_frame(false, x, work.y, width, work.height);
            return;
        }
        const frame = win.get_frame_rect();
        const height = Math.round(work.height * this._settings.get_int('window-height-percent') / 100);
        const width = Math.min(frame.width, work.width);
        win.move_resize_frame(false,
            work.x + Math.round((work.width - width) / 2),
            work.y + Math.round((work.height - height) / 2),
            width, height);
    }

    destroy() {
        for (const id of this._timeouts)
            GLib.Source.remove(id);
        this._timeouts.clear();
        global.display.disconnect(this._createdId);
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        this._settings = null;
    }
}
