// SPDX-License-Identifier: GPL-2.0-or-later
// The top bar icon. In compact mode its menu is the compact chat; otherwise
// a click toggles the app's window and the menu has a few actions.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {CompactView} from './compactView.js';

const BLUR_RADIUS = 30;

export const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    /**
     * @param {object} params
     * @param {Gio.Settings} params.settings
     * @param {ChatSession} params.session
     * @param {AppLauncher} params.launcher
     * @param {string} params.iconPath
     * @param {Function} params.onQuickAsk
     * @param {Function} params.onOpenWindow
     * @param {Function} params.onPreferences
     */
    constructor({settings, session, launcher, iconPath, onQuickAsk, onOpenWindow, onPreferences}) {
        super(0.5, _('AI Assistant'));
        // Slightly tighter than the default panel button padding, like the
        // other status icons.
        this.style = '-natural-hpadding: 8px; -minimum-hpadding: 4px;';
        this._settings = settings;
        this._session = session;
        this._launcher = launcher;
        this._onQuickAsk = onQuickAsk;
        this._onOpenWindow = onOpenWindow;
        this._onPreferences = onPreferences;

        this.add_child(new St.Icon({
            gicon: Gio.icon_new_for_string(iconPath),
            style_class: 'system-status-icon',
        }));

        this._buildMenu();
        this._compactId = this._settings.connect('changed::compact-mode', () => this._buildMenu());
        this._openStateId = this.menu.connect('open-state-changed', (_menu, open) => {
            if (open) {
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
        if (this.compact) {
            const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
            this._view = new CompactView(this._session,
                () => {
                    this.menu.close();
                    this._onOpenWindow();
                },
                () => {
                    this.menu.close();
                    this._onPreferences();
                });
            item.add_child(this._view);
            this.menu.addMenuItem(item);
            return;
        }
        this.menu.addAction(_('Open'), () => this._launcher.run('show'));
        this.menu.addAction(_('Quick question…'), () => this._onQuickAsk());
        this.menu.addAction(_('New conversation'), () => this._launcher.run('new-chat'));
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(_('Preferences'), () => this._onPreferences());
    }

    askInCompact(text) {
        this.menu.open();
        this._view.ask(text);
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

    // Optional see-through background (and blur) for the compact chat. The
    // colour comes from the shell theme; only its alpha changes.
    _applyLook() {
        const box = this.menu.box;
        box.style = null;
        if (this._blur) {
            box.remove_effect(this._blur);
            this._blur = null;
        }
        const alpha = this.compact ? this._settings.get_int('background-opacity') / 100 : 1;
        if (alpha >= 1)
            return;
        const bg = box.get_theme_node().get_background_color();
        box.style = `background-color: rgba(${bg.red}, ${bg.green}, ${bg.blue}, ${(bg.alpha / 255 * alpha).toFixed(2)});`;
        if (this._settings.get_boolean('background-blur')) {
            this._blur = new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND, brightness: 0.9, radius: BLUR_RADIUS});
            box.add_effect(this._blur);
        }
    }

    destroy() {
        this._settings.disconnect(this._compactId);
        this.menu.disconnect(this._openStateId);
        this._settings = null;
        this._session = null;
        this._launcher = null;
        super.destroy();
    }
});
