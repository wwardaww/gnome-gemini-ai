// SPDX-License-Identifier: GPL-2.0-or-later
// API keys live in the GNOME keyring (libsecret). If libsecret's typelib is
// missing, fall back to a 0600 file in the user's data dir.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {APP_ID, DATA_DIR} from './constants.js';

let Secret = null;
let secretTried = false;
let schema = null;

async function loadSecret() {
    if (secretTried)
        return Secret;
    secretTried = true;
    try {
        Secret = (await import('gi://Secret?version=1')).default;
        schema = new Secret.Schema(APP_ID, Secret.SchemaFlags.NONE, {
            service: Secret.SchemaAttributeType.STRING,
        });
    } catch (e) {
        console.warn(`libsecret not available, using file storage: ${e.message}`);
        Secret = null;
    }
    return Secret;
}

const fallbackFile = () => Gio.File.new_for_path(GLib.build_filenamev([DATA_DIR, 'keys.json']));

// Async file IO: this also runs inside GNOME Shell.
function readFallback() {
    return new Promise(resolve => {
        fallbackFile().load_contents_async(null, (file, res) => {
            try {
                const [, bytes] = file.load_contents_finish(res);
                resolve(JSON.parse(new TextDecoder().decode(bytes)));
            } catch {
                resolve({});
            }
        });
    });
}

// Like `mkdir -p`, without blocking.
function makeDirs(dir) {
    return new Promise(resolve => {
        dir.make_directory_async(GLib.PRIORITY_DEFAULT, null, (_d, res) => {
            try {
                dir.make_directory_finish(res);
                resolve();
            } catch (e) {
                const parent = dir.get_parent();
                if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) && parent)
                    makeDirs(parent).then(() => makeDirs(dir)).then(resolve);
                else
                    resolve(); // exists already, or the write below reports it
            }
        });
    });
}

async function writeFallback(data) {
    await makeDirs(Gio.File.new_for_path(DATA_DIR));
    const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify(data)));
    // PRIVATE: only the user can read the file (0600).
    await new Promise((resolve, reject) => {
        fallbackFile().replace_contents_bytes_async(bytes, null, false,
            Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null,
            (file, res) => {
                try {
                    file.replace_contents_finish(res);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
    });
}

/** @returns {Promise<string>} the stored key, or '' */
export async function getKey(service) {
    if (await loadSecret()) {
        return new Promise(resolve => {
            Secret.password_lookup(schema, {service}, null, (_o, res) => {
                try {
                    resolve(Secret.password_lookup_finish(res) ?? '');
                } catch (e) {
                    console.warn(`Keyring lookup failed: ${e.message}`);
                    readFallback().then(data => resolve(data[service] ?? ''));
                }
            });
        });
    }
    return (await readFallback())[service] ?? '';
}

export async function setKey(service, value) {
    if (await loadSecret()) {
        const ok = await new Promise(resolve => {
            const done = (_o, res) => {
                try {
                    resolve(value
                        ? Secret.password_store_finish(res)
                        : (Secret.password_clear_finish(res), true));
                } catch (e) {
                    console.warn(`Keyring write failed: ${e.message}`);
                    resolve(false);
                }
            };
            if (value) {
                Secret.password_store(schema, {service}, Secret.COLLECTION_DEFAULT,
                    `AI Assistant: ${service} API key`, value, null, done);
            } else {
                Secret.password_clear(schema, {service}, null, done);
            }
        });
        if (ok)
            return;
    }
    const data = await readFallback();
    if (value)
        data[service] = value;
    else
        delete data[service];
    await writeFallback(data);
}

/**
 * One-time migration: versions up to 2.x kept the Gemini key in plain
 * gsettings. Move it into the keyring and clear the old key.
 *
 * @param {object} settings Gio.Settings
 */
export async function migrateLegacyKey(settings) {
    const old = settings.get_string('gemini-api-key').trim();
    if (!old || old === 'KEY')
        return;
    if (!(await getKey('gemini')))
        await setKey('gemini', old);
    settings.reset('gemini-api-key');
}
