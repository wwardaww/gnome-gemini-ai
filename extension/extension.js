// SPDX-License-Identifier: GPL-2.0-or-later
// Top bar icon, compact chat and keyboard shortcuts. The compact chat runs
// here (core/chat.js); the full window is the optional AI Assistant app.

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ChatSession} from './core/chat.js';
import {AppLauncher} from './ui/appLauncher.js';
import {Indicator} from './ui/indicator.js';
import {InstallDialog} from './ui/installDialog.js';
import {QuickAskDialog} from './ui/quickAskDialog.js';
import {WindowPlacer} from './ui/windowPlacer.js';

const KEYBINDING_MODES = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;

export default class AssistantExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._launcher = new AppLauncher(() => this._showInstallDialog());
        this._placer = new WindowPlacer(this._settings);
        // The compact chat's conversation; kept while the menu is closed.
        this._session = new ChatSession(this._settings, _);

        this._syncIndicator();
        this._indicatorChangedId = this._settings.connect('changed::show-indicator', () => this._syncIndicator());

        Main.wm.addKeybinding('toggle-shortcut', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            KEYBINDING_MODES, () => this._toggle());
        Main.wm.addKeybinding('quick-ask-shortcut', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            KEYBINDING_MODES, () => this._quickAsk());
    }

    disable() {
        Main.wm.removeKeybinding('toggle-shortcut');
        Main.wm.removeKeybinding('quick-ask-shortcut');
        if (this._quickAskDialog) {
            this._quickAskDialog.disconnect(this._quickAskDestroyId);
            this._quickAskDialog.destroy();
            this._quickAskDialog = null;
        }
        if (this._installDialog) {
            this._installDialog.disconnect(this._installDestroyId);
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
        this._session.destroy();
        this._session = null;
        this._settings = null;
    }

    _syncIndicator() {
        const show = this._settings.get_boolean('show-indicator');
        if (show && !this._indicator) {
            this._indicator = new Indicator({
                settings: this._settings,
                session: this._session,
                launcher: this._launcher,
                iconPath: GLib.build_filenamev([this.path, 'data', 'icons', 'hicolor', 'scalable', 'apps', 'ai-assistant-symbolic.svg']),
                onQuickAsk: () => this._quickAsk(),
                onOpenWindow: () => this._openInWindow(),
                onPreferences: () => this.openPreferences(),
            });
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!show && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    _toggle() {
        if (this._indicator)
            this._indicator.toggle();
        else
            this._launcher.toggle();
    }

    // The quick question popup offers the text selected in any app (the
    // primary selection), read once when the user opens the popup.
    _quickAsk() {
        if (this._quickAskDialog)
            return;
        St.Clipboard.get_default().get_text(St.ClipboardType.PRIMARY, (_clipboard, text) => {
            // The extension may have been disabled, or the popup opened, meanwhile.
            if (!this._settings || this._quickAskDialog)
                return;
            this._quickAskDialog = new QuickAskDialog(this._settings, text?.trim() ?? '',
                (question, withScreenshot) => this._ask(question, withScreenshot));
            this._quickAskDestroyId = this._quickAskDialog.connect('destroy', () => {
                this._quickAskDialog = null;
            });
            this._quickAskDialog.open();
        });
    }

    // Answer in the compact chat when it is in use, otherwise in the window
    // (and always in the window with a screenshot, which the app takes).
    _ask(text, withScreenshot) {
        if (!withScreenshot && this._indicator?.compact)
            this._indicator.askInCompact(text);
        else
            this._launcher.ask(text, withScreenshot);
    }

    // "Open in window": continue the compact chat's conversation in the app.
    _openInWindow() {
        const messages = this._session.messages;
        if (messages.length)
            this._launcher.openConversation(messages);
        else
            this._launcher.run('show');
    }

    _showInstallDialog() {
        this._indicator?.menu.close();
        if (this._installDialog)
            return;
        this._installDialog = new InstallDialog();
        this._installDestroyId = this._installDialog.connect('destroy', () => {
            this._installDialog = null;
        });
        this._installDialog.open();
    }
}
