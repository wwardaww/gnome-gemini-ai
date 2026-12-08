// SPDX-License-Identifier: GPL-2.0-or-later
// The chat under the top bar icon, drawn with the shell theme's own
// widgets. The conversation is a ChatSession (core/chat.js) that lives as
// long as the extension, so closing the menu keeps it.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';

import {iconButton, separator, vbox, wrapLabel} from './widgets.js';

const CODE_STYLE = 'background-color: rgba(127, 127, 127, 0.15); border-radius: 8px; padding: 8px 10px; text-align: left;';

export const CompactView = GObject.registerClass(
class CompactView extends St.BoxLayout {
    /**
     * @param {ChatSession} session
     * @param {Function} onOpenWindow
     * @param {Function} onPreferences
     */
    constructor(session, onOpenWindow, onPreferences) {
        super({style_class: 'ai-assistant-compact', style: 'width: 30em; spacing: 8px;'});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this._session = session;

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

        this._stopButton = iconButton('media-playback-stop-symbolic', _('Stop'), () => this._session.stop());
        this._stopButton.visible = false;
        header.add_child(this._stopButton);
        header.add_child(iconButton('list-add-symbolic', _('New conversation'), () => this._session.newChat()));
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
            child: this._messages,
        });
        this.add_child(this._scroll);

        this._statusBox = new St.BoxLayout({style: 'spacing: 6px;', x_expand: true, visible: false});
        this._statusIcon = new St.Icon({icon_name: 'dialog-warning-symbolic', icon_size: 14, visible: false});
        this._status = wrapLabel('', {opacity: 180});
        this._statusBox.add_child(this._statusIcon);
        this._statusBox.add_child(this._status);
        this.add_child(this._statusBox);

        this._liveReply = null;
        this._session.observer = {onEvent: (name, args) => this._onEvent(name, args)};
        this._refresh();
    }

    /** Called when the menu opens. */
    opened() {
        this._refresh();
        global.stage.set_key_focus(this.entry);
    }

    /** Start a new conversation with this question (quick question popup). */
    ask(text) {
        this._session.newChat();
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
        this._session.send(text).catch(e => this._setStatus(GLib.markup_escape_text(e.message, -1), 'error'));
    }

    _onEvent(name, args) {
        switch (name) {
        case 'Changed':
            this._refresh();
            break;
        case 'Reply':
            this._showReply(args[0]);
            break;
        case 'Busy':
            this._setBusy(args[0]);
            break;
        case 'Error':
            this._setStatus(GLib.markup_escape_text(args[0], -1), 'error');
            break;
        }
    }

    _refresh() {
        this._caption.text = this._session.caption;
        this._busy = this._session.busy;
        this._stopButton.visible = this._busy;
        this._messages.destroy_all_children();
        this._liveReply = null;
        const messages = this._session.blocks();
        if (!messages.length) {
            this._messages.add_child(wrapLabel(GLib.markup_escape_text(
                _('Ask anything. Press Enter to send. Use “Open in window” for files, images and screenshots.'), -1),
            {opacity: 160}));
            return;
        }
        for (const [role, blocks] of messages)
            this._messages.add_child(this._messageActor(role, blocks));
        if (this._busy)
            this._showReply([]);
        this._scrollToEnd();
    }

    _messageActor(role, blocks) {
        const box = vbox({style: 'spacing: 6px;', x_expand: true});
        if (role === 'user') {
            const markup = blocks.map(b => b[1]).join('\n');
            box.add_child(wrapLabel(`<b>${GLib.markup_escape_text(_('You'), -1)}:</b> ${markup}`, {opacity: 200}));
            return box;
        }
        for (const block of blocks)
            box.add_child(this._blockActor(block));
        return box;
    }

    _blockActor([kind, markup]) {
        if (kind === 'code')
            return this._codeActor(markup);
        if (kind === 'rule')
            return separator();
        return wrapLabel(markup);
    }

    // Click a code block to copy it.
    _codeActor(markup) {
        const label = wrapLabel(markup);
        const button = new St.Button({
            child: label,
            x_expand: true,
            can_focus: true,
            style: CODE_STYLE,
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
        if (!blocks.length) {
            this._liveReply.add_child(new St.Icon({
                icon_name: 'content-loading-symbolic',
                icon_size: 16,
                opacity: 160,
                x_align: Clutter.ActorAlign.START,
            }));
        }
        for (const block of blocks)
            this._liveReply.add_child(this._blockActor(block));
        this._scrollToEnd();
    }

    _setBusy(busy) {
        this._busy = busy;
        this._stopButton.visible = busy;
        if (busy && !this._liveReply)
            this._showReply([]);
        // A new question clears the last error; an answer keeps it.
        if (busy || this._statusKind !== 'error')
            this._setStatus('');
    }

    _setStatus(markup, kind = 'info') {
        this._statusKind = kind;
        this._statusBox.visible = !!markup;
        this._statusIcon.visible = kind === 'error';
        this._status.clutter_text.set_markup(markup);
    }

    _scrollToEnd() {
        if (this._scrollIdleId)
            return;
        this._scrollIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._scrollIdleId = 0;
            const adjustment = this._messages.vadjustment;
            adjustment.value = adjustment.upper - adjustment.page_size;
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._scrollIdleId) {
            GLib.Source.remove(this._scrollIdleId);
            this._scrollIdleId = 0;
        }
        this._session.observer = null;
        this._session = null;
        super.destroy();
    }
});
