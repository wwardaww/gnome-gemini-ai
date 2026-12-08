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
import Pango from 'gi://Pango';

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
const CHAT_PATH = `${OBJECT_PATH}/Chat`;
const CHAT_IFACE = `${APP_ID}.Chat`;
// The chat app is a separate package (see README, "Install").
const INSTALL_URL = 'https://github.com/wwardaww/gnome-gemini-ai#install';
const INSTALL_COMMAND = 'curl -fsSL https://github.com/wwardaww/gnome-gemini-ai/releases/latest/download/install.sh | bash';

function isAssistantWindow(win) {
    return win.get_gtk_application_id?.() === APP_ID || win.get_wm_class() === APP_ID;
}

// Talks to the AI Assistant app over D-Bus. The app is installed separately
// and D-Bus activatable, so calling one of its actions starts it.
class AppLauncher {
    constructor() {
        this._running = false;
        // null until the bus has answered; treated as installed meanwhile.
        this._installed = null;
        this.onAppeared = null;
        this.onVanished = null;
        this.onInstalledChanged = null;
        this.onMissing = null;
        this.refreshInstalled();
        this._watchId = Gio.bus_watch_name(Gio.BusType.SESSION, APP_ID, Gio.BusNameWatcherFlags.NONE,
            () => {
                this._running = true;
                this._setInstalled(true);
                this.onAppeared?.();
            },
            () => {
                this._running = false;
                this.onVanished?.();
            });
    }

    get running() {
        return this._running;
    }

    get installed() {
        return this._installed !== false;
    }

    _setInstalled(installed) {
        if (this._installed === installed)
            return;
        this._installed = installed;
        this.onInstalledChanged?.();
    }

    /** Ask the bus whether the app can be started (it may be installed later). */
    refreshInstalled() {
        // The bus reads new .service files on reload (or on the next start
        // request), so reload first to notice an app installed just now.
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ReloadConfig', null, null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch {
                    // Not allowed on some buses; the list may then be older.
                }
                this._listActivatable();
            });
    }

    _listActivatable() {
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ListActivatableNames', null, new GLib.VariantType('(as)'), Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    const [names] = conn.call_finish(res).deepUnpack();
                    this._setInstalled(this._running || names.includes(APP_ID));
                } catch {
                    // Keep the last known state; calling an action still works.
                }
            });
    }

    /** Start the app without a window, for the compact view. */
    ensureRunning() {
        if (this._running || !this.installed)
            return;
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'StartServiceByName', new GLib.Variant('(su)', [APP_ID, 0]), null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    this._failed(e);
                }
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
        this._callAction('ask', new GLib.Variant('(sb)', [text, withScreenshot]));
    }

    /** Run an app action (show, new-chat, preferences), starting the app if needed. */
    run(action) {
        this._waitForWindow();
        this._callAction(action);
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

    // Calling an action of an app that is not running starts it (D-Bus
    // activation), so there is nothing to spawn here.
    _callAction(name, parameter = null) {
        Gio.DBus.session.call(APP_ID, OBJECT_PATH, 'org.freedesktop.Application', 'ActivateAction',
            new GLib.Variant('(sava{sv})', [name, parameter ? [parameter] : [], {}]),
            null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    if (name !== 'quit')
                        this._failed(e);
                }
            });
    }

    _failed(error) {
        if (error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN) ||
            Gio.DBusError.get_remote_error(error) === 'org.freedesktop.DBus.Error.ServiceUnknown') {
            this._cancelWait();
            this._setInstalled(false);
            this.onMissing?.();
        } else {
            console.error(`AI Assistant: ${error.message}`);
        }
    }
}

// Places the chat window as set in the app's Preferences: a floating window
// with a height in percent of the screen, or a side panel at the right or
// left edge. Apps cannot place their own windows on Wayland; the shell can.
const PLACE_DELAY_MS = 100;
const LAYOUT_KEYS = ['window-layout', 'window-height-percent', 'side-panel-width'];

function isChatWindow(win) {
    // The chat window is the app's GtkApplicationWindow; dialogs such as
    // Preferences are not, so they have no window object path.
    return isAssistantWindow(win) && !!win.get_gtk_window_object_path?.();
}

function isMaximizedOrFullscreen(win) {
    // The maximized-* properties exist on every supported version
    // (get_maximized() was removed in GNOME 49).
    return win.maximized_horizontally || win.maximized_vertically || win.is_fullscreen();
}

class WindowPlacer {
    constructor(settings) {
        this._settings = settings;
        this._timeouts = new Set();
        this._createdId = global.display.connect('window-created', (_d, win) => {
            // On Wayland the app id is known only once the window is shown.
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
        global.display.disconnect(this._createdId);
        for (const id of this._settingsIds)
            this._settings.disconnect(id);
        for (const id of this._timeouts)
            GLib.Source.remove(id);
        this._timeouts.clear();
    }
}

// A small "run dialog" style popup to ask a question without opening the
// window first. Uses the shell's own dialog widgets and styles.
const MAX_SELECTION_PREVIEW = 140;

// Join an instruction and the selected text into one message.
function withSelection(instruction, selection) {
    return selection ? `${instruction}\n\n---\n${selection}\n---` : instruction;
}

const QuickAskDialog = GObject.registerClass(
class QuickAskDialog extends ModalDialog.ModalDialog {
    _init(settings, selection, onAsk) {
        super._init({styleClass: 'run-dialog', destroyOnClose: true});
        this._settings = settings;
        this._selection = selection;
        this._onAsk = onAsk;

        const content = new Dialog.MessageDialogContent({title: _('Quick Question')});
        this.contentLayout.add_child(content);

        this._entry = new St.Entry({
            style_class: 'run-dialog-entry',
            hint_text: selection ? _('What should I do with the selected text?') : _('Ask anything…'),
            can_focus: true,
        });
        ShellEntry.addContextMenu(this._entry);
        content.add_child(this._entry);
        this.setInitialKeyFocus(this._entry.clutter_text);

        if (selection) {
            // Text selected in any app (primary selection) with one-click
            // actions such as Revise or Translate.
            let preview = selection.replace(/\s+/g, ' ').trim();
            if (preview.length > MAX_SELECTION_PREVIEW)
                preview = `${preview.slice(0, MAX_SELECTION_PREVIEW)}…`;
            this._useSelection = new CheckBox(_('Use the selected text: “%s”').replace('%s', preview));
            this._useSelection.checked = true;
            content.add_child(this._useSelection);

            this._actionBox = new St.BoxLayout({style: 'spacing: 6px;', x_expand: true});
            for (const [label, prompt] of settings.get_value('text-actions').deepUnpack()) {
                const button = new St.Button({
                    label,
                    can_focus: true,
                    style: 'padding: 4px 12px; border-radius: 99px; background-color: rgba(127, 127, 127, 0.2);',
                });
                button.connect('clicked', () => this._finish(withSelection(prompt, selection), false));
                this._actionBox.add_child(button);
            }
            content.add_child(this._actionBox);
        }

        this._screenshot = new CheckBox(_('Include a screenshot of my screen'));
        this._screenshot.checked = settings.get_boolean('quick-ask-screenshot');
        content.add_child(this._screenshot);

        this._activateId = this._entry.clutter_text.connect('activate', () => this._submit());
        this.setButtons([
            {label: _('Cancel'), action: () => this.close(), key: Clutter.KEY_Escape},
            {label: _('Ask'), action: () => this._submit(), default: true},
        ]);
    }

    _submit() {
        const text = this._entry.get_text().trim();
        if (!text)
            return;
        const useSelection = this._selection && this._useSelection?.checked;
        const withScreenshot = this._screenshot.checked;
        this._settings.set_boolean('quick-ask-screenshot', withScreenshot);
        this._finish(useSelection ? withSelection(text, this._selection) : text, withScreenshot);
    }

    _finish(text, withScreenshot) {
        this.close();
        this._onAsk(text, withScreenshot);
    }

    destroy() {
        this._entry.clutter_text.disconnect(this._activateId);
        this._entry.destroy();
        this._entry = null;
        this._actionBox?.destroy();
        this._actionBox = null;
        this._onAsk = null;
        super.destroy();
    }
});

// Shown when something needs the app (opening the window, asking, the
// compact chat) and it is not installed: how to get it, in one step.
const InstallDialog = GObject.registerClass(
class InstallDialog extends ModalDialog.ModalDialog {
    _init() {
        super._init({styleClass: 'run-dialog', destroyOnClose: true});
        const content = new Dialog.MessageDialogContent({
            title: _('Install the AI Assistant app'),
            description: _('The chat runs in the AI Assistant app, which is installed separately from this extension. Run this in a terminal (it installs for you only, no root needed):'),
        });
        this.contentLayout.add_child(content);

        this._command = new St.Entry({style_class: 'run-dialog-entry', text: INSTALL_COMMAND, can_focus: true});
        this._command.clutter_text.editable = false;
        ShellEntry.addContextMenu(this._command);
        content.add_child(this._command);
        content.add_child(wrapLabel(GLib.markup_escape_text(
            _('On Ubuntu you can install the .deb from the release page instead. Then open this menu again; no need to log out.'), -1)));

        this.setButtons([
            {label: _('Close'), action: () => this.close(), key: Clutter.KEY_Escape},
            {
                label: _('Open install page'),
                default: true,
                action: () => {
                    this.close();
                    try {
                        Gio.AppInfo.launch_default_for_uri(INSTALL_URL, null);
                    } catch {
                        // The command above works without a browser.
                    }
                },
            },
        ]);
    }

    destroy() {
        this._command.destroy();
        this._command = null;
        super.destroy();
    }
});

// St.BoxLayout got `orientation` in GNOME 48 and `vertical` is deprecated
// there; older versions only have `vertical`.
function vbox(props = {}) {
    if ('orientation' in St.BoxLayout.prototype)
        return new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, ...props});
    return new St.BoxLayout({vertical: true, ...props});
}

function wrapLabel(markup, props = {}) {
    const label = new St.Label({x_expand: true, ...props});
    label.clutter_text.line_wrap = true;
    label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    try {
        label.clutter_text.set_markup(markup);
    } catch {
        label.text = markup;
    }
    return label;
}

// Small flat icon buttons for the compact header: no theme background,
// only a light neutral tint on hover/focus so they fit any shell theme.
const ICON_BUTTON_STYLE = 'padding: 5px; border-radius: 99px;';
const ICON_BUTTON_HOVER = `${ICON_BUTTON_STYLE} background-color: rgba(127, 127, 127, 0.2);`;

function iconButton(iconName, tooltip, callback) {
    const button = new St.Button({
        style: ICON_BUTTON_STYLE,
        can_focus: true,
        track_hover: true,
        accessible_name: tooltip,
        child: new St.Icon({icon_name: iconName, icon_size: 14}),
        y_align: Clutter.ActorAlign.CENTER,
    });
    const sync = () => {
        button.style = button.hover || button.has_key_focus() ? ICON_BUTTON_HOVER : ICON_BUTTON_STYLE;
    };
    button.connect('notify::hover', sync);
    button.connect('key-focus-in', sync);
    button.connect('key-focus-out', sync);
    button.connect('clicked', callback);
    return button;
}

// Talks to the app's io.github.wwardaww.AIAssistant.Chat interface.
class ChatClient {
    constructor(onSignal) {
        this._onSignal = onSignal;
        this._proxy = null;
        this._cancellable = new Gio.Cancellable();
    }

    connect() {
        if (this._proxy)
            return;
        Gio.DBusProxy.new(Gio.DBus.session, Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES, null,
            APP_ID, CHAT_PATH, CHAT_IFACE, this._cancellable, (_o, res) => {
                try {
                    this._proxy = Gio.DBusProxy.new_finish(res);
                    this._proxy.connect('g-signal', (_p, _sender, name, params) =>
                        this._onSignal(name, params.deepUnpack()));
                    this._onSignal('Ready', []);
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.error(`AI Assistant: ${e.message}`);
                }
            });
    }

    disconnect() {
        this._proxy = null;
    }

    get ready() {
        return this._proxy !== null;
    }

    call(method, args = null, callback = null) {
        if (!this._proxy)
            return;
        this._proxy.call(method, args, Gio.DBusCallFlags.NONE, -1, this._cancellable, (p, res) => {
            try {
                const out = p.call_finish(res);
                callback?.(out.deepUnpack());
            } catch (e) {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.error(`AI Assistant: ${method} failed: ${e.message}`);
            }
        });
    }

    destroy() {
        this._cancellable.cancel();
        this._proxy = null;
    }
}

// The chat that opens under the top bar icon. It only shows what the app
// sends and forwards questions, so it uses the shell theme's own colours.
const CompactView = GObject.registerClass(
class CompactView extends St.BoxLayout {
    _init(launcher, onOpenWindow, onPreferences) {
        super._init({
            style_class: 'ai-assistant-compact',
            style: 'width: 30em; spacing: 8px;',
        });
        if ('orientation' in St.BoxLayout.prototype)
            this.orientation = Clutter.Orientation.VERTICAL;
        else
            this.vertical = true;
        this._launcher = launcher;
        this._pending = [];

        const header = new St.BoxLayout({style: 'spacing: 2px;', x_expand: true});
        this.entry = new St.Entry({
            hint_text: _('Ask anything…'),
            can_focus: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        ShellEntry.addContextMenu(this.entry);
        this.entry.clutter_text.connect('activate', () => this._send());
        header.add_child(this.entry);

        this._stopButton = iconButton('media-playback-stop-symbolic', _('Stop'), () => this._client.call('Stop'));
        this._stopButton.visible = false;
        header.add_child(this._stopButton);
        header.add_child(iconButton('list-add-symbolic', _('New conversation'), () => this._client.call('NewChat')));
        header.add_child(iconButton('emblem-system-symbolic', _('Preferences'), onPreferences));
        header.add_child(iconButton('window-new-symbolic', _('Open in window'), onOpenWindow));
        this.add_child(header);

        this._caption = new St.Label({style: 'font-size: smaller;', opacity: 160});
        this.add_child(this._caption);

        this._messages = vbox({style: 'spacing: 12px; padding: 4px 6px 4px 0;', x_expand: true});
        this._scroll = new St.ScrollView({
            style: 'max-height: 32em;',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
        });
        if (this._scroll.set_child)
            this._scroll.set_child(this._messages);
        else
            this._scroll.add_actor(this._messages);
        this.add_child(this._scroll);

        this._status = wrapLabel('', {opacity: 180, visible: false});
        this.add_child(this._status);

        this._client = new ChatClient((name, args) => this._onSignal(name, args));
        this._liveReply = null;
        this._showEmpty();
    }

    /** Called when the menu opens. */
    opened() {
        this._launcher.ensureRunning();
        if (this._launcher.running)
            this._client.connect();
        if (this._client.ready)
            this._refresh();
        global.stage.set_key_focus(this.entry);
    }

    appAppeared() {
        this._client.connect();
    }

    appVanished() {
        this._client.disconnect();
        this._setBusy(false);
    }

    /** Start a new conversation with this question (quick question popup). */
    ask(text) {
        if (this._client.ready)
            this._client.call('NewChat');
        else
            this._newChatPending = true;
        this._sendText(text);
    }

    _send() {
        const text = this.entry.get_text().trim();
        if (!text)
            return;
        this.entry.set_text('');
        this._sendText(text);
    }

    _sendText(text) {
        this._setStatus('');
        if (this._client.ready) {
            this._client.call('Send', new GLib.Variant('(s)', [text]));
        } else {
            // The app is still starting: send once it is on the bus.
            this._pending.push(text);
            this._launcher.ensureRunning();
            this._setStatus(_('Starting…'));
        }
    }

    _onSignal(name, args) {
        switch (name) {
        case 'Ready':
            if (this._newChatPending) {
                this._newChatPending = false;
                this._client.call('NewChat');
            }
            for (const text of this._pending.splice(0))
                this._client.call('Send', new GLib.Variant('(s)', [text]));
            this._refresh();
            break;
        case 'Changed':
            this._refresh();
            break;
        case 'Reply':
            this._showReply(args[0]);
            break;
        case 'Activity':
            this._setStatus(GLib.markup_escape_text(args[0], -1), 'activity');
            break;
        case 'Busy':
            this._setBusy(args[0]);
            break;
        case 'Error':
            this._setStatus(`⚠ ${GLib.markup_escape_text(args[0], -1)}`, 'error');
            break;
        }
    }

    _refresh() {
        this._client.call('GetStatus', null, ([busy, caption]) => {
            this._caption.text = caption;
            this._setBusy(busy);
        });
        this._client.call('GetMessages', null, ([messages]) => {
            this._messages.destroy_all_children();
            this._liveReply = null;
            if (!messages.length) {
                this._showEmpty();
                return;
            }
            for (const [role, blocks] of messages)
                this._messages.add_child(this._messageActor(role, blocks));
            if (this._busy)
                this._showReply([]);
            this._scrollToEnd();
        });
    }

    _showEmpty() {
        this._messages.destroy_all_children();
        this._messages.add_child(wrapLabel(GLib.markup_escape_text(
            _('Ask anything. Press Enter to send. Use “Open in window” for files, images and screenshots.'), -1),
        {opacity: 160}));
    }

    _messageActor(role, blocks) {
        const box = vbox({style: 'spacing: 6px;', x_expand: true});
        if (role === 'user') {
            const markup = blocks.map(b => b[1]).join('\n');
            box.add_child(wrapLabel(`<b>${GLib.markup_escape_text(_('You'), -1)}:</b> ${markup}`, {opacity: 200}));
            return box;
        }
        for (const [kind, markup] of blocks)
            box.add_child(kind === 'code' ? this._codeActor(markup) : wrapLabel(markup));
        return box;
    }

    // Code blocks: a neutral tint that works on light and dark themes;
    // click to copy.
    _codeActor(markup) {
        const label = wrapLabel(markup);
        const button = new St.Button({
            child: label,
            x_expand: true,
            can_focus: true,
            style: 'background-color: rgba(127, 127, 127, 0.15); border-radius: 8px; padding: 8px 10px; text-align: left;',
            accessible_name: _('Copy code'),
        });
        button.connect('clicked', () => {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, label.clutter_text.get_text());
            this._setStatus(_('Copied to the clipboard'));
        });
        return button;
    }

    _showReply(blocks) {
        if (!this._liveReply) {
            this._liveReply = vbox({style: 'spacing: 6px;', x_expand: true});
            this._messages.add_child(this._liveReply);
        }
        this._liveReply.destroy_all_children();
        if (!blocks.length)
            this._liveReply.add_child(wrapLabel('…', {opacity: 160}));
        for (const [kind, markup] of blocks)
            this._liveReply.add_child(kind === 'code' ? this._codeActor(markup) : wrapLabel(markup));
        this._scrollToEnd();
    }

    _setBusy(busy) {
        this._busy = busy;
        this._stopButton.visible = busy;
        if (busy && !this._liveReply)
            this._showReply([]);
        if (!busy && this._statusKind !== 'error')
            this._setStatus('');
    }

    _setStatus(markup, kind = 'info') {
        this._statusKind = kind;
        this._status.visible = !!markup;
        try {
            this._status.clutter_text.set_markup(markup);
        } catch {
            this._status.text = markup;
        }
    }

    _scrollToEnd() {
        if (this._scrollIdleId)
            return;
        this._scrollIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._scrollIdleId = 0;
            const adj = this._scroll.vadjustment ?? this._scroll.vscroll?.adjustment;
            if (adj)
                adj.value = adj.upper - adj.page_size;
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._scrollIdleId) {
            GLib.Source.remove(this._scrollIdleId);
            this._scrollIdleId = 0;
        }
        this._client.destroy();
        super.destroy();
    }
});

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension, launcher, quickAsk) {
        super._init(0.5, _('AI Assistant'));
        // A bit tighter than the default panel button padding, so the icon
        // sits like the other status icons instead of looking spaced out.
        this.style = '-natural-hpadding: 8px; -minimum-hpadding: 4px;';
        this._extension = extension;
        this._launcher = launcher;
        this._quickAsk = quickAsk;
        this._settings = extension._settings;

        this.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(
                GLib.build_filenamev([extension.path, 'data', 'icons', 'hicolor', 'scalable', 'apps', 'ai-assistant-symbolic.svg'])),
            style_class: 'system-status-icon',
        }));

        this._buildMenu();
        this._compactId = this._settings.connect('changed::compact-mode', () => this._buildMenu());
        this._openStateId = this.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                // Notice an app that was installed or removed meanwhile.
                this._launcher.refreshInstalled();
                this._applyLook();
                this._view?.opened();
            }
        });
    }

    get compact() {
        return this._settings.get_boolean('compact-mode');
    }

    _buildMenu() {
        this.menu.removeAll();
        this._view = null;
        if (!this._launcher.installed) {
            this._buildInstallMenu();
            return;
        }
        if (this.compact) {
            const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
            this._view = new CompactView(this._launcher,
                () => {
                    this.menu.close();
                    this._launcher.run('show');
                },
                () => {
                    this.menu.close();
                    this._launcher.run('preferences');
                });
            item.add_child(this._view);
            this.menu.addMenuItem(item);
            if (this._launcher.running)
                this._view.appAppeared();
            return;
        }
        this.menu.addAction(_('Open'), () => this._launcher.run('show'));
        this.menu.addAction(_('Quick question…'), () => this._quickAsk());
        this.menu.addAction(_('New conversation'), () => this._launcher.run('new-chat'));
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(_('Preferences'), () => this._launcher.run('preferences'));
    }

    // The chat app is a separate package; say so instead of failing silently.
    _buildInstallMenu() {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const box = vbox({style: 'spacing: 6px; max-width: 22em;'});
        box.add_child(new St.Label({text: _('The AI Assistant app is not installed'), style: 'font-weight: bold;'}));
        box.add_child(wrapLabel(_('This extension is the top bar part. The chat itself runs in the AI Assistant app, which is installed separately.')));
        item.add_child(box);
        this.menu.addMenuItem(item);
        this.menu.addAction(_('How to install…'), () => this._onInstallHelp());
    }

    _onInstallHelp() {
        this.menu.close();
        this._extension.showInstallDialog();
    }

    installedChanged() {
        this._buildMenu();
        if (this.menu.isOpen)
            this._view?.opened();
    }

    appAppeared() {
        this._view?.appAppeared();
    }

    askInCompact(text) {
        this.menu.open();
        this._view?.ask(text);
    }

    appVanished() {
        this._view?.appVanished();
    }

    /** Super+C: the compact chat, or the window when compact mode is off. */
    toggle() {
        if (this.compact)
            this.menu.toggle();
        else
            this._launcher.toggle();
    }

    // In window mode a left click toggles the window and a right click
    // opens the small menu. In compact mode every click opens the chat.
    vfunc_event(event) {
        if (!this.compact) {
            const type = event.type();
            if ((type === Clutter.EventType.BUTTON_PRESS && event.get_button() === Clutter.BUTTON_PRIMARY) ||
                type === Clutter.EventType.TOUCH_BEGIN) {
                this._launcher.toggle();
                return Clutter.EVENT_STOP;
            }
        }
        return super.vfunc_event(event);
    }

    // Optional see-through background (and blur) for the compact chat.
    // The colour is taken from the shell theme, only its alpha changes.
    _applyLook() {
        const box = this.menu.box;
        const pointer = this.menu._boxPointer ?? this.menu.actor;
        box.style = null;
        pointer.style = null;
        if (this._blur) {
            this._blurTarget?.remove_effect(this._blur);
            this._blur = null;
        }
        const alpha = this.compact ? this._settings.get_int('background-opacity') / 100 : 1;
        if (alpha >= 1)
            return;
        const rgba = c => `rgba(${c.red}, ${c.green}, ${c.blue}, ${(c.alpha / 255 * alpha).toFixed(2)})`;
        try {
            // GNOME 45+ paints the menu background on the content box;
            // GNOME 42-44 paints it as the box pointer's arrow background.
            const bg = box.get_theme_node().get_background_color();
            if (bg.alpha > 0) {
                box.style = `background-color: ${rgba(bg)};`;
                this._blurTarget = box;
            } else {
                const [found, arrow] = pointer.get_theme_node().lookup_color('-arrow-background-color', false);
                if (!found)
                    return;
                pointer.style = `-arrow-background-color: ${rgba(arrow)};`;
                this._blurTarget = pointer;
            }
        } catch (e) {
            console.warn(`AI Assistant: could not apply opacity: ${e.message}`);
            return;
        }
        if (this._settings.get_boolean('background-blur') && Shell.BlurEffect) {
            this._blur = new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND, brightness: 0.9});
            if ('radius' in this._blur)
                this._blur.radius = 30;
            else
                this._blur.sigma = 15;
            this._blurTarget.add_effect(this._blur);
        }
    }

    destroy() {
        this._settings.disconnect(this._compactId);
        this.menu.disconnect(this._openStateId);
        super.destroy();
    }
});

export default class AssistantExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._launcher = new AppLauncher();
        this._placer = new WindowPlacer(this._settings);
        this._launcher.onAppeared = () => this._indicator?.appAppeared();
        this._launcher.onVanished = () => this._indicator?.appVanished();
        this._launcher.onInstalledChanged = () => this._indicator?.installedChanged();
        this._launcher.onMissing = () => this._appMissing();

        this._syncIndicator();
        this._indicatorChangedId = this._settings.connect('changed::show-indicator', () => this._syncIndicator());

        Main.wm.addKeybinding('toggle-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => {
                if (this._indicator)
                    this._indicator.toggle();
                else
                    this._launcher.toggle();
            });
        Main.wm.addKeybinding('quick-ask-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._quickAsk());
    }

    _quickAsk() {
        if (this._dialog || this._readingSelection)
            return;
        if (!this._launcher.installed) {
            this._appMissing();
            return;
        }
        // Offer the text selected in any app (the primary selection). It is
        // read only now, when the user opens the popup.
        this._readingSelection = true;
        St.Clipboard.get_default().get_text(St.ClipboardType.PRIMARY, (_c, text) => {
            this._readingSelection = false;
            if (!this._settings || this._dialog)
                return;
            this._dialog = new QuickAskDialog(this._settings, text?.trim() ?? '',
                (question, shot) => this._ask(question, shot));
            this._dialogDestroyId = this._dialog.connect('destroy', () => {
                this._dialog = null;
            });
            this._dialog.open();
        });
    }

    // Something needed the app (open the window, ask, ...) and it is not
    // installed: explain how to install it instead of doing nothing.
    _appMissing() {
        this._indicator?.menu.close();
        this.showInstallDialog();
    }

    showInstallDialog() {
        if (this._installDialog)
            return;
        this._installDialog = new InstallDialog();
        this._installDialogDestroyId = this._installDialog.connect('destroy', () => {
            this._installDialog = null;
        });
        this._installDialog.open();
    }

    // Answer in the compact chat when it is in use, otherwise in the window
    // (and always in the window with a screenshot, which the app takes).
    _ask(text, withScreenshot) {
        if (!withScreenshot && this._indicator?.compact)
            this._indicator.askInCompact(text);
        else
            this._launcher.ask(text, withScreenshot);
    }

    disable() {
        Main.wm.removeKeybinding('toggle-shortcut');
        Main.wm.removeKeybinding('quick-ask-shortcut');
        if (this._dialog) {
            this._dialog.disconnect(this._dialogDestroyId);
            this._dialog.destroy();
            this._dialog = null;
        }
        if (this._installDialog) {
            this._installDialog.disconnect(this._installDialogDestroyId);
            this._installDialog.destroy();
            this._installDialog = null;
        }
        this._settings.disconnect(this._indicatorChangedId);
        this._indicator?.destroy();
        this._indicator = null;
        this._launcher.destroy();
        this._launcher = null;
        this._placer.destroy();
        this._placer = null;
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
