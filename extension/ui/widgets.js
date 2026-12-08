// SPDX-License-Identifier: GPL-2.0-or-later
// Small St helpers shared by the compact chat and the dialogs.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

/** A vertical St.BoxLayout (its layout manager's orientation). */
export function vbox(props = {}) {
    const box = new St.BoxLayout(props);
    box.layout_manager.orientation = Clutter.Orientation.VERTICAL;
    return box;
}

/** A label that wraps and shows Pango markup. */
export function wrapLabel(markup, props = {}) {
    const label = new St.Label({x_expand: true, ...props});
    label.clutter_text.line_wrap = true;
    label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    label.clutter_text.set_markup(markup);
    return label;
}

/** A thin horizontal line. */
export function separator() {
    return new St.Widget({style: 'height: 1px; background-color: rgba(127, 127, 127, 0.35);', x_expand: true});
}

// Flat icon buttons for the compact header: no theme background, only a
// light neutral tint on hover/focus so they fit any shell theme.
const ICON_BUTTON_STYLE = 'padding: 5px; border-radius: 99px;';
const ICON_BUTTON_HOVER = `${ICON_BUTTON_STYLE} background-color: rgba(127, 127, 127, 0.2);`;

export function iconButton(iconName, tooltip, callback) {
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
