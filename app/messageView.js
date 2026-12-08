// SPDX-License-Identifier: GPL-2.0-or-later
// Renders one chat message (Markdown) with stock GTK widgets and Adwaita
// style classes only, so it follows whatever theme the user has.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {parse} from '../core/markdown.js';
import {isImage} from './attachments.js';
import {previewFor} from './attachmentBar.js';
import {_} from './i18n.js';

function stripTags(markup) {
    return markup
        .replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
}

function makeLabel(markup, extraClasses = []) {
    const label = new Gtk.Label({
        wrap: true,
        wrap_mode: Pango.WrapMode.WORD_CHAR,
        xalign: 0,
        selectable: true,
        hexpand: true,
        css_classes: extraClasses,
    });
    try {
        // Validate first: a half-streamed reply can produce odd nesting.
        // Pango does not know GTK's <a> tag, so drop it for the check only.
        Pango.parse_markup(markup.replace(/<a href="[^"]*">/g, '').replace(/<\/a>/g, ''), -1, '\0');
        label.set_markup(markup);
    } catch {
        label.set_text(stripTags(markup));
    }
    return label;
}

function copyToClipboard(widget, text) {
    widget.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(text));
}

function makeCopyButton(getText, tooltip) {
    const button = new Gtk.Button({
        icon_name: 'edit-copy-symbolic',
        tooltip_text: tooltip,
        css_classes: ['flat', 'circular'],
        valign: Gtk.Align.CENTER,
    });
    button.connect('clicked', () => {
        copyToClipboard(button, getText());
        button.icon_name = 'object-select-symbolic';
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
            button.icon_name = 'edit-copy-symbolic';
            return GLib.SOURCE_REMOVE;
        });
    });
    return button;
}

function codeBlock(block) {
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, css_classes: ['card', 'code-block']});
    const header = new Gtk.Box({spacing: 6, margin_start: 12, margin_end: 4, margin_top: 2});
    header.append(new Gtk.Label({
        label: block.lang || _('Code'),
        xalign: 0,
        hexpand: true,
        css_classes: ['dim-label', 'caption'],
    }));
    header.append(makeCopyButton(() => block.text, _('Copy code')));
    box.append(header);

    const label = new Gtk.Label({
        label: block.text,
        xalign: 0,
        selectable: true,
        css_classes: ['monospace'],
        margin_start: 12,
        margin_end: 12,
        margin_bottom: 10,
    });
    const scroller = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        vscrollbar_policy: Gtk.PolicyType.NEVER,
        propagate_natural_height: true,
        child: label,
    });
    box.append(scroller);
    return box;
}

function listBlock(block) {
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
    for (const item of block.items) {
        const row = new Gtk.Box({spacing: 8, margin_start: 6 + item.level * 18});
        row.append(new Gtk.Label({label: item.marker, valign: Gtk.Align.START, css_classes: ['dim-label']}));
        row.append(makeLabel(item.markup));
        box.append(row);
    }
    return box;
}

function tableBlock(block) {
    const grid = new Gtk.Grid({
        column_spacing: 18,
        row_spacing: 6,
        margin_start: 12,
        margin_end: 12,
        margin_top: 10,
        margin_bottom: 10,
    });
    // No wrapping inside a horizontally scrolled grid, or every cell would
    // be measured one word wide and the table would get very tall.
    const cellLabel = markup => {
        const label = makeLabel(markup);
        label.wrap = false;
        label.hexpand = false;
        return label;
    };
    block.header.forEach((cell, col) => grid.attach(cellLabel(`<b>${cell}</b>`), col, 0, 1, 1));
    block.rows.forEach((row, r) => row.forEach((cell, col) => grid.attach(cellLabel(cell), col, r + 1, 1, 1)));
    const scroller = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
        vscrollbar_policy: Gtk.PolicyType.NEVER,
        propagate_natural_height: true,
        child: grid,
        css_classes: ['card'],
    });
    return scroller;
}

function quoteBlock(block) {
    const box = new Gtk.Box({spacing: 10});
    box.append(new Gtk.Separator({orientation: Gtk.Orientation.VERTICAL}));
    box.append(makeLabel(block.markup, ['dim-label']));
    return box;
}

const HEADING_CLASS = {1: 'title-2', 2: 'title-3', 3: 'title-4'};

export function renderBlock(block) {
    switch (block.type) {
    case 'heading':
        return makeLabel(block.markup, [HEADING_CLASS[block.level] ?? 'heading']);
    case 'code':
        return codeBlock(block);
    case 'list':
        return listBlock(block);
    case 'table':
        return tableBlock(block);
    case 'quote':
        return quoteBlock(block);
    case 'rule':
        return new Gtk.Separator();
    default:
        return makeLabel(block.markup);
    }
}

export const MessageView = GObject.registerClass(
class MessageView extends Gtk.Box {
    _init({role, text = '', caption = '', attachments = []}) {
        super._init({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            css_classes: ['message', role],
            halign: role === 'user' ? Gtk.Align.END : Gtk.Align.FILL,
        });
        this.role = role;
        this._text = '';

        if (caption) {
            this.append(new Gtk.Label({
                label: caption,
                xalign: role === 'user' ? 1 : 0,
                css_classes: ['caption', 'dim-label'],
            }));
        }

        if (attachments?.length) {
            const chips = new Gtk.Box({spacing: 6, halign: role === 'user' ? Gtk.Align.END : Gtk.Align.START});
            for (const a of attachments) {
                const chip = new Gtk.Box({spacing: 4, tooltip_text: a.path ?? a.name});
                const image = isImage(a) && a.path && GLib.file_test(a.path, GLib.FileTest.EXISTS);
                chip.append(previewFor(a, image ? 72 : 16));
                if (!image)
                    chip.append(new Gtk.Label({label: a.name, css_classes: ['caption', 'dim-label']}));
                chips.append(chip);
            }
            this.append(chips);
        }

        this._content = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 10,
            css_classes: role === 'user' ? ['card', 'user-bubble'] : [],
        });
        this.append(this._content);

        this._footer = new Gtk.Box({spacing: 4, visible: false});
        this.append(this._footer);

        if (role === 'assistant') {
            this._spinner = new Gtk.Spinner({spinning: true, halign: Gtk.Align.START});
            this._content.append(this._spinner);
            this._footer.append(makeCopyButton(() => this._text, _('Copy answer')));
        }
        if (text)
            this.setText(text);
    }

    get text() {
        return this._text;
    }

    setText(text) {
        this._text = text;
        let child;
        while ((child = this._content.get_first_child()))
            this._content.remove(child);

        if (this.role === 'user') {
            // User text is shown as typed, no Markdown.
            const label = new Gtk.Label({
                label: text,
                wrap: true,
                wrap_mode: Pango.WrapMode.WORD_CHAR,
                xalign: 0,
                selectable: true,
                margin_start: 12,
                margin_end: 12,
                margin_top: 8,
                margin_bottom: 8,
            });
            this._content.append(label);
            return;
        }
        for (const block of parse(text))
            this._content.append(renderBlock(block));
    }

    setActivity(text) {
        if (!this._activity) {
            this._activity = new Gtk.Label({xalign: 0, css_classes: ['caption', 'dim-label']});
            this.insert_child_after(this._activity, this._content);
        }
        this._activity.label = text;
        this._activity.visible = !!text;
    }

    finish() {
        this._activity?.set_visible(false);
        this._footer.visible = this.role === 'assistant' && this._text.length > 0;
    }

    showError(message) {
        let child;
        while ((child = this._content.get_first_child()))
            this._content.remove(child);
        if (this._text) {
            for (const block of parse(this._text))
                this._content.append(renderBlock(block));
        }
        this._content.append(new Gtk.Label({
            label: message,
            wrap: true,
            xalign: 0,
            selectable: true,
            css_classes: ['error'],
        }));
    }
});
