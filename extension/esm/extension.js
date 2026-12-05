// SPDX-License-Identifier: GPL-2.0-or-later
// GNOME Shell 45-50 (ESM). Thin launcher: top bar icon + keyboard shortcut.
// The chat itself is a separate GTK app in ./app (see app/main.js).

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';

const APP_ID = 'io.github.wwardaww.AIAssistant';
const OBJECT_PATH = `/${APP_ID.replace(/\./g, '/')}`;
const SHOW_TIMEOUT_MS = 8000;
const FOCUS_DELAY_MS = 150;

function isAssistantWindow(win) {
    return win.get_gtk_application_id?.() === APP_ID || win.get_wm_class() === APP_ID;
}

class AppLauncher {
    constructor(extensionPath) {
        this._path = extensionPath;
        this._running = false;
        this._watchId = Gio.bus_watch_name(Gio.BusType.SESSION, APP_ID, Gio.BusNameWatcherFlags.NONE,
            () => {
                this._running = true;
            },
            () => {
                this._running = false;
            });
    }

    destroy() {
        this._cancelWait();
        Gio.bus_unwatch_name(this._watchId);
        // Leave the app running when the screen locks (extensions are
        // disabled then); quit it when the extension is really turned off.
        if (this._running && !Main.sessionMode.isLocked)
            this._callAction('quit');
    }

    _findWindow() {
        return global.display.list_all_windows().find(isAssistantWindow);
    }

    /** Show the window, or hide it when it already has focus. */
    toggle() {
        const win = this._findWindow();
        if (win?.has_focus()) {
            this._callAction('hide');
            return;
        }
        if (win) {
            Main.activateWindow(win);
            return;
        }
        this.run('show');
    }

    /** Ask a question in a new conversation, starting the app if needed. */
    ask(text, withScreenshot) {
        this._waitForWindow();
        if (this._running) {
            this._callAction('ask', new GLib.Variant('(sb)', [text, withScreenshot]));
        } else {
            const args = ['--ask', text];
            if (withScreenshot)
                args.push('--with-screenshot');
            this._spawn(args);
        }
    }

    /** Run an app action (show, new-chat, preferences), starting the app if needed. */
    run(action) {
        this._waitForWindow();
        if (this._running)
            this._callAction(action);
        else
            this._spawn(action === 'show' ? [] : [`--${action}`]);
    }

    // On Wayland an app cannot raise itself without an activation token,
    // so the shell focuses the window as soon as it appears.
    _waitForWindow() {
        this._cancelWait();
        this._windowCreatedId = global.display.connect('window-created', (_d, win) => {
            // On Wayland the app id is set after window-created, so check
            // it once the window is shown. Mutter decides the focus of a new
            // window right after 'shown' (and refuses it without an
            // activation token), so activate it a moment later.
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
            GLib.source_remove(this._focusTimeoutId);
            this._focusTimeoutId = 0;
        }
        if (this._windowCreatedId) {
            global.display.disconnect(this._windowCreatedId);
            this._windowCreatedId = 0;
        }
        if (this._waitTimeoutId) {
            GLib.source_remove(this._waitTimeoutId);
            this._waitTimeoutId = 0;
        }
    }

    _callAction(name, parameter = null) {
        Gio.DBus.session.call(APP_ID, OBJECT_PATH, 'org.freedesktop.Application', 'ActivateAction',
            new GLib.Variant('(sava{sv})', [name, parameter ? [parameter] : [], {}]),
            null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    console.error(`Desktop AI Assistant: action ${name} failed: ${e.message}`);
                }
            });
    }

    _spawn(args) {
        const gjs = GLib.find_program_in_path('gjs');
        if (!gjs) {
            Main.notifyError(_('Desktop AI Assistant'), _('Could not find “gjs”. Please install the gjs package.'));
            return;
        }
        try {
            const proc = Gio.Subprocess.new(
                [gjs, '-m', GLib.build_filenamev([this._path, 'app', 'main.js']), ...args],
                Gio.SubprocessFlags.NONE);
            proc.wait_async(null, (p, res) => {
                try {
                    p.wait_finish(res);
                } catch (e) {
                    console.error(`Desktop AI Assistant: app exited with error: ${e.message}`);
                }
            });
        } catch (e) {
            Main.notifyError(_('Desktop AI Assistant'), e.message);
        }
    }
}

// A small "run dialog" style popup to ask a question without opening the
// window first. Uses the shell's own dialog widgets and styles.
const QuickAskDialog = GObject.registerClass(
class QuickAskDialog extends ModalDialog.ModalDialog {
    _init(settings, onAsk) {
        super._init({styleClass: 'run-dialog', destroyOnClose: true});
        this._settings = settings;
        this._onAsk = onAsk;

        const content = new Dialog.MessageDialogContent({title: _('Quick Question')});
        this.contentLayout.add_child(content);

        this._entry = new St.Entry({
            style_class: 'run-dialog-entry',
            hint_text: _('Ask anything…'),
            can_focus: true,
        });
        ShellEntry.addContextMenu(this._entry);
        content.add_child(this._entry);
        this.setInitialKeyFocus(this._entry.clutter_text);

        this._screenshot = new CheckBox(_('Include a screenshot of my screen'));
        this._screenshot.checked = settings.get_boolean('quick-ask-screenshot');
        content.add_child(this._screenshot);

        this._entry.clutter_text.connect('activate', () => this._submit());
        this.setButtons([
            {label: _('Cancel'), action: () => this.close(), key: Clutter.KEY_Escape},
            {label: _('Ask'), action: () => this._submit(), default: true},
        ]);
    }

    _submit() {
        const text = this._entry.get_text().trim();
        if (!text)
            return;
        const withScreenshot = this._screenshot.checked;
        this._settings.set_boolean('quick-ask-screenshot', withScreenshot);
        this.close();
        this._onAsk(text, withScreenshot);
    }
});

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension, launcher, quickAsk) {
        super._init(0.5, _('Desktop AI Assistant'));
        this._launcher = launcher;

        this.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(
                GLib.build_filenamev([extension.path, 'data', 'icons', 'hicolor', 'scalable', 'apps', 'ai-assistant-symbolic.svg'])),
            style_class: 'system-status-icon',
        }));

        this.menu.addAction(_('Open'), () => launcher.run('show'));
        this.menu.addAction(_('Quick question…'), () => quickAsk());
        this.menu.addAction(_('New conversation'), () => launcher.run('new-chat'));
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(_('Preferences'), () => launcher.run('preferences'));
    }

    // Left click toggles the assistant; right click opens the small menu.
    vfunc_event(event) {
        const type = event.type();
        if ((type === Clutter.EventType.BUTTON_PRESS && event.get_button() === Clutter.BUTTON_PRIMARY) ||
            type === Clutter.EventType.TOUCH_BEGIN) {
            this._launcher.toggle();
            return Clutter.EVENT_STOP;
        }
        return super.vfunc_event(event);
    }
});

export default class AssistantExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._launcher = new AppLauncher(this.path);

        this._syncIndicator();
        this._indicatorChangedId = this._settings.connect('changed::show-indicator', () => this._syncIndicator());

        Main.wm.addKeybinding('toggle-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._launcher.toggle());
        Main.wm.addKeybinding('quick-ask-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._quickAsk());
    }

    _quickAsk() {
        if (this._dialog)
            return;
        this._dialog = new QuickAskDialog(this._settings, (text, shot) => this._launcher.ask(text, shot));
        this._dialog.connect('destroy', () => {
            this._dialog = null;
        });
        this._dialog.open();
    }

    disable() {
        Main.wm.removeKeybinding('toggle-shortcut');
        Main.wm.removeKeybinding('quick-ask-shortcut');
        this._dialog?.close();
        this._dialog = null;
        this._settings.disconnect(this._indicatorChangedId);
        this._indicator?.destroy();
        this._indicator = null;
        this._launcher.destroy();
        this._launcher = null;
        this._settings = null;
    }

    _syncIndicator() {
        const show = this._settings.get_boolean('show-indicator');
        if (show && !this._indicator) {
            this._indicator = new Indicator(this, this._launcher, () => this._quickAsk());
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!show && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}
