// SPDX-License-Identifier: GPL-2.0-or-later
// D-Bus interface used by the top bar compact view in GNOME Shell. The
// shell side is only a view: questions are sent here and answered by the
// same backends, conversation and history as the window. Messages go out
// as ready-made Pango markup blocks, see pangoRender.js.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {toPangoBlocks} from './pangoRender.js';

export const CHAT_IFACE = 'io.github.wwardaww.AIAssistant.Chat';

const XML = `<node>
  <interface name="${CHAT_IFACE}">
    <method name="Send"><arg type="s" direction="in" name="text"/></method>
    <method name="Stop"/>
    <method name="NewChat"/>
    <method name="GetMessages"><arg type="a(sa(ss))" direction="out" name="messages"/></method>
    <method name="GetStatus">
      <arg type="b" direction="out" name="busy"/>
      <arg type="s" direction="out" name="caption"/>
    </method>
    <signal name="Changed"/>
    <signal name="Reply"><arg type="a(ss)" name="blocks"/></signal>
    <signal name="Activity"><arg type="s" name="text"/></signal>
    <signal name="Busy"><arg type="b" name="busy"/></signal>
    <signal name="Error"><arg type="s" name="message"/></signal>
  </interface>
</node>`;

export class ChatService {
    /**
     * @param {() => object} getWindow returns the (possibly hidden) ChatWindow
     */
    constructor(getWindow) {
        this._getWindow = getWindow;
        this._exported = Gio.DBusExportedObject.wrapJSObject(XML, this);
        this._observed = null;
    }

    export(connection, objectPath) {
        this._exported.export(connection, `${objectPath}/Chat`);
    }

    unexport() {
        this._exported.unexport();
    }

    _window() {
        const win = this._getWindow();
        if (win !== this._observed) {
            this._observed = win;
            win.observer = {
                changed: () => this._exported.emit_signal('Changed', null),
                reply: text => this._exported.emit_signal('Reply',
                    new GLib.Variant('(a(ss))', [toPangoBlocks(text)])),
                activity: text => this._exported.emit_signal('Activity', new GLib.Variant('(s)', [text])),
                busy: busy => this._exported.emit_signal('Busy', new GLib.Variant('(b)', [busy])),
                error: message => this._exported.emit_signal('Error', new GLib.Variant('(s)', [message])),
            };
        }
        return win;
    }

    // D-Bus methods

    Send(text) {
        this._window().sendFromOutside(text);
    }

    Stop() {
        this._window().stop();
    }

    NewChat() {
        this._window().newConversation();
    }

    GetMessages() {
        return this._window().conversation.messages
            .filter(m => m.role === 'user' || m.role === 'assistant')
            .map(m => [m.role, m.role === 'user'
                ? [['text', GLib.markup_escape_text(m.text || (m.attachments?.length ? '📎' : ''), -1)]]
                : toPangoBlocks(m.text)]);
    }

    GetStatus() {
        const win = this._window();
        return [win.busy, win.caption];
    }
}
