// SPDX-License-Identifier: GPL-2.0-or-later
// A small "run dialog" style popup to ask a question without opening the
// chat first, with one-click actions on the text selected in any app.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';
import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';

const MAX_SELECTION_PREVIEW = 140;
const ACTION_STYLE = 'padding: 4px 12px; border-radius: 99px; background-color: rgba(127, 127, 127, 0.2);';

function withSelection(instruction, selection) {
    return selection ? `${instruction}\n\n---\n${selection}\n---` : instruction;
}

export const QuickAskDialog = GObject.registerClass(
class QuickAskDialog extends ModalDialog.ModalDialog {
    /**
     * @param {Gio.Settings} settings
     * @param {string} selection the selected text, or ''
     * @param {Function} onAsk called with (text, withScreenshot)
     */
    constructor(settings, selection, onAsk) {
        super({styleClass: 'run-dialog', destroyOnClose: true});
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
            let preview = selection.replace(/\s+/g, ' ').trim();
            if (preview.length > MAX_SELECTION_PREVIEW)
                preview = `${preview.slice(0, MAX_SELECTION_PREVIEW)}…`;
            this._useSelection = new CheckBox(_('Use the selected text: “%s”').replace('%s', preview));
            this._useSelection.checked = true;
            content.add_child(this._useSelection);

            const actions = new St.BoxLayout({style: 'spacing: 6px;', x_expand: true});
            for (const [label, prompt] of settings.get_value('text-actions').deepUnpack()) {
                const button = new St.Button({label, can_focus: true, style: ACTION_STYLE});
                button.connect('clicked', () => this._finish(withSelection(prompt, selection), false));
                actions.add_child(button);
            }
            content.add_child(actions);
        }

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
        this._finish(this._useSelection?.checked ? withSelection(text, this._selection) : text, withScreenshot);
    }

    _finish(text, withScreenshot) {
        const onAsk = this._onAsk;
        this.close();
        onAsk(text, withScreenshot);
    }

    destroy() {
        this._onAsk = null;
        this._settings = null;
        super.destroy();
    }
});
