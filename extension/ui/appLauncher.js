// SPDX-License-Identifier: GPL-2.0-or-later
// Talks to the optional AI Assistant app over D-Bus. The app is D-Bus
// activatable, so calling one of its actions starts it.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {APP_ID} from '../core/constants.js';

const OBJECT_PATH = `/${APP_ID.replace(/\./g, '/')}`;
const SHOW_TIMEOUT_MS = 8000;
const FOCUS_DELAY_MS = 150;

export function isAssistantWindow(win) {
    return win.get_gtk_application_id() === APP_ID || win.get_wm_class() === APP_ID;
}

function isServiceUnknown(error) {
    return error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN) ||
        Gio.DBusError.get_remote_error(error) === 'org.freedesktop.DBus.Error.ServiceUnknown';
}

export class AppLauncher {
    /** @param {Function} onMissing called when the app is not installed */
    constructor(onMissing) {
        this._onMissing = onMissing;
    }

    /** Show the window, or hide it when it already has focus. */
    toggle() {
        const win = global.display.list_all_windows().find(isAssistantWindow);
        if (win?.has_focus())
            this._callAction('hide');
        else if (win)
            Main.activateWindow(win);
        else
            this.run('show');
    }

    /** Continue a conversation from the compact chat in the window. */
    openConversation(messages) {
        this._waitForWindow();
        this._callAction('open-conversation', new GLib.Variant('s', JSON.stringify(messages)));
    }

    /** Ask a question in a new conversation of the window. */
    ask(text, withScreenshot) {
        this._waitForWindow();
        this._callAction('ask', new GLib.Variant('(sb)', [text, withScreenshot]));
    }

    /** Run an app action without a parameter (show, new-chat, preferences). */
    run(action) {
        this._waitForWindow();
        this._callAction(action);
    }

    // On Wayland an app cannot raise itself without an activation token,
    // so the shell focuses the window as soon as it appears. Its app id is
    // known only once it is shown, and Mutter decides the focus right after
    // that, so the window is activated a moment later.
    _waitForWindow() {
        this._cancelWait();
        this._windowCreatedId = global.display.connect('window-created', (_display, win) => {
            const shownId = win.connect('shown', () => {
                win.disconnect(shownId);
                if (!isAssistantWindow(win) || !this._windowCreatedId)
                    return;
                this._cancelWait();
                this._focusTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FOCUS_DELAY_MS, () => {
                    this._focusTimeoutId = 0;
                    Main.activateWindow(win);
                    return GLib.SOURCE_REMOVE;
                });
            });
        });
        this._waitTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SHOW_TIMEOUT_MS, () => {
            this._waitTimeoutId = 0;
            this._cancelWait();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelWait() {
        if (this._focusTimeoutId) {
            GLib.Source.remove(this._focusTimeoutId);
            this._focusTimeoutId = 0;
        }
        if (this._windowCreatedId) {
            global.display.disconnect(this._windowCreatedId);
            this._windowCreatedId = 0;
        }
        if (this._waitTimeoutId) {
            GLib.Source.remove(this._waitTimeoutId);
            this._waitTimeoutId = 0;
        }
    }

    // If the bus does not know the app, it is asked to re-read its service
    // files once (the app may have been installed a moment ago).
    _callAction(name, parameter = null, retried = false) {
        Gio.DBus.session.call(APP_ID, OBJECT_PATH, 'org.freedesktop.Application', 'ActivateAction',
            new GLib.Variant('(sava{sv})', [name, parameter ? [parameter] : [], {}]),
            null, Gio.DBusCallFlags.NONE, -1, null,
            (connection, res) => {
                try {
                    connection.call_finish(res);
                } catch (e) {
                    if (!isServiceUnknown(e)) {
                        console.error(`AI Assistant: ${e.message}`);
                    } else if (retried) {
                        this._cancelWait();
                        this._onMissing();
                    } else {
                        this._reloadBus(() => this._callAction(name, parameter, true));
                    }
                }
            });
    }

    _reloadBus(then) {
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ReloadConfig', null, null, Gio.DBusCallFlags.NONE, -1, null,
            (connection, res) => {
                try {
                    connection.call_finish(res);
                } catch {
                    // Some buses refuse it; the retry then reports the app as missing.
                }
                then();
            });
    }

    // The app runs on its own (it is also in the app grid), so it is left
    // running when the extension is disabled.
    destroy() {
        this._cancelWait();
        this._onMissing = null;
    }
}
