// SPDX-License-Identifier: GPL-2.0-or-later
// API keys live in the GNOME keyring (libsecret). If libsecret's typelib is
// missing, fall back to a 0600 file in the user's data dir.

import GLib from 'gi://GLib';

import {APP_ID, DATA_DIR} from './config.js';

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

const fallbackPath = () => GLib.build_filenamev([DATA_DIR, 'keys.json']);

function readFallback() {
    try {
        const [, bytes] = GLib.file_get_contents(fallbackPath());
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return {};
    }
}

function writeFallback(data) {
    GLib.mkdir_with_parents(DATA_DIR, 0o700);
    const path = fallbackPath();
    GLib.file_set_contents(path, JSON.stringify(data));
    GLib.chmod(path, 0o600);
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
                    resolve(readFallback()[service] ?? '');
                }
            });
        });
    }
    return readFallback()[service] ?? '';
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
                    `Desktop AI Assistant: ${service} API key`, value, null, done);
            } else {
                Secret.password_clear(schema, {service}, null, done);
            }
        });
        if (ok)
            return;
    }
    const data = readFallback();
    if (value)
        data[service] = value;
    else
        delete data[service];
    writeFallback(data);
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
