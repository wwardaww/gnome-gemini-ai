// SPDX-License-Identifier: GPL-2.0-or-later
// Shown when "Open in window" needs the AI Assistant app and it is not
// installed. It only shows the command and a link; nothing is installed here.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';

import {wrapLabel} from './widgets.js';

const INSTALL_URL = 'https://github.com/wwardaww/gnome-gemini-ai#install';
const INSTALL_COMMAND = 'curl -fsSL https://github.com/wwardaww/gnome-gemini-ai/releases/latest/download/install.sh | bash';

export const InstallDialog = GObject.registerClass(
class InstallDialog extends ModalDialog.ModalDialog {
    constructor() {
        super({styleClass: 'run-dialog', destroyOnClose: true});
        const content = new Dialog.MessageDialogContent({
            title: _('Install the AI Assistant app'),
            description: _('The compact chat works without it, but the full window (files, screenshots, history and Claude Code) ' +
                'is the AI Assistant app, which is installed separately. ' +
                'Run this in a terminal (it installs for you only, no root needed):'),
        });
        this.contentLayout.add_child(content);

        const command = new St.Entry({style_class: 'run-dialog-entry', text: INSTALL_COMMAND, can_focus: true});
        command.clutter_text.editable = false;
        ShellEntry.addContextMenu(command);
        content.add_child(command);
        content.add_child(wrapLabel(GLib.markup_escape_text(
            _('On Ubuntu you can install the .deb from the release page instead. No need to log out afterwards.'), -1)));

        this.setButtons([
            {label: _('Close'), action: () => this.close(), key: Clutter.KEY_Escape},
            {label: _('Open install page'), default: true, action: () => this._openInstallPage()},
        ]);
    }

    _openInstallPage() {
        this.close();
        try {
            Gio.AppInfo.launch_default_for_uri(INSTALL_URL, null);
        } catch (e) {
            // No browser registered: the command in the dialog still works.
            console.warn(`AI Assistant: ${e.message}`);
        }
    }
});
