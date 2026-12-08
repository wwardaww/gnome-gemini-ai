// SPDX-License-Identifier: GPL-2.0-or-later
// Take a screenshot through the XDG desktop portal. This works on Wayland
// and X11, and the user picks the area in GNOME's own screenshot UI. The
// portal is called directly over D-Bus, so libportal is not needed.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const BUS_NAME = 'org.freedesktop.portal.Desktop';
const OBJECT_PATH = '/org/freedesktop/portal/desktop';
const IFACE = 'org.freedesktop.portal.Screenshot';
const REQUEST_IFACE = 'org.freedesktop.portal.Request';

export class ScreenshotError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

/**
 * Ask the portal for a screenshot.
 *
 * @param {object} options
 * @param {boolean} [options.interactive] let the user choose the area
 * @returns {Promise<string>} the screenshot's file path
 */
export function takeScreenshot({interactive = true} = {}) {
    const bus = Gio.DBus.session;
    const token = `aiassistant${GLib.random_int_range(0, 1 << 30)}`;
    const sender = bus.get_unique_name().slice(1).replace(/\./g, '_');
    const requestPath = `${OBJECT_PATH}/request/${sender}/${token}`;

    return new Promise((resolve, reject) => {
        let subscription = 0;
        const finish = () => {
            if (subscription)
                bus.signal_unsubscribe(subscription);
            subscription = 0;
        };

        // Subscribe before calling so the response cannot be missed.
        subscription = bus.signal_subscribe(BUS_NAME, REQUEST_IFACE, 'Response',
            requestPath, null, Gio.DBusSignalFlags.NO_MATCH_RULE,
            (_c, _s, _p, _i, _sig, params) => {
                finish();
                const [response, results] = params.deepUnpack();
                if (response === 1) {
                    reject(new ScreenshotError('CANCELLED', 'Screenshot cancelled'));
                    return;
                }
                const uri = results.uri?.deepUnpack();
                if (response !== 0 || !uri) {
                    reject(new ScreenshotError('FAILED', 'The screenshot portal did not return an image'));
                    return;
                }
                resolve(Gio.File.new_for_uri(uri).get_path());
            });

        const options = {
            handle_token: new GLib.Variant('s', token),
            interactive: new GLib.Variant('b', interactive),
            modal: new GLib.Variant('b', true),
        };
        bus.call(BUS_NAME, OBJECT_PATH, IFACE, 'Screenshot',
            new GLib.Variant('(sa{sv})', ['', options]), new GLib.VariantType('(o)'),
            Gio.DBusCallFlags.NONE, -1, null, (_bus, res) => {
                try {
                    bus.call_finish(res);
                } catch (e) {
                    finish();
                    reject(new ScreenshotError('UNAVAILABLE', e.message));
                }
            });
    });
}
