// SPDX-License-Identifier: GPL-2.0-or-later
// The row of pending attachments above the message input.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {isImage} from './attachments.js';
import {_} from './i18n.js';

/**
 * Small preview for an attachment: a thumbnail for images, otherwise the
 * file type's symbolic icon.
 *
 * @param {object} attachment
 * @param {number} size
 */
export function previewFor(attachment, size) {
    if (isImage(attachment) && attachment.path && GLib.file_test(attachment.path, GLib.FileTest.EXISTS)) {
        const picture = Gtk.Picture.new_for_filename(attachment.path);
        picture.set_size_request(size, size);
        picture.can_shrink = true;
        if (picture.set_content_fit)
            picture.content_fit = Gtk.ContentFit.COVER;
        else
            picture.keep_aspect_ratio = true;
        picture.css_classes = ['attachment-thumb'];
        picture.overflow = Gtk.Overflow.HIDDEN;
        return picture;
    }
    const type = Gio.content_type_from_mime_type(attachment.mime ?? '') ?? 'application/octet-stream';
    return new Gtk.Image({gicon: Gio.content_type_get_symbolic_icon(type), pixel_size: 16});
}

export const AttachmentBar = GObject.registerClass({
    Signals: {'changed': {}},
}, class AttachmentBar extends Gtk.ScrolledWindow {
    _init() {
        super._init({
            vscrollbar_policy: Gtk.PolicyType.NEVER,
            hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            propagate_natural_height: true,
            visible: false,
        });
        this._box = new Gtk.Box({spacing: 6, margin_start: 6, margin_end: 6, margin_top: 4, margin_bottom: 2});
        this.child = this._box;
        this._items = [];
    }

    get attachments() {
        return this._items.map(i => i.attachment);
    }

    add(attachment) {
        if (attachment.path && this._items.some(i => i.attachment.path === attachment.path))
            return;
        const chip = new Gtk.Box({spacing: 6, css_classes: ['card', 'attachment-chip']});
        chip.append(previewFor(attachment, 28));
        chip.append(new Gtk.Label({
            label: attachment.name,
            ellipsize: 3, // Pango.EllipsizeMode.END
            max_width_chars: 22,
            tooltip_text: attachment.path ?? attachment.name,
        }));
        const remove = new Gtk.Button({
            icon_name: 'window-close-symbolic',
            tooltip_text: _('Remove'),
            css_classes: ['flat', 'circular'],
            valign: Gtk.Align.CENTER,
        });
        const item = {attachment, chip};
        remove.connect('clicked', () => this._remove(item));
        chip.append(remove);
        this._box.append(chip);
        this._items.push(item);
        this._sync();
    }

    _remove(item) {
        this._box.remove(item.chip);
        this._items = this._items.filter(i => i !== item);
        this._sync();
    }

    /** Remove and return everything, for sending. */
    take() {
        const list = this.attachments;
        for (const item of this._items)
            this._box.remove(item.chip);
        this._items = [];
        this._sync();
        return list;
    }

    _sync() {
        this.visible = this._items.length > 0;
        this.emit('changed');
    }
});
