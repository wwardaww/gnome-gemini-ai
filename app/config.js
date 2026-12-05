// SPDX-License-Identifier: GPL-2.0-or-later
// Shared constants for the assistant app.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

// Working names until the rename is decided. Change them here only.
export const APP_NAME = 'Desktop AI Assistant';
export const APP_ID = 'io.github.wwardaww.AIAssistant';
export const GETTEXT_DOMAIN = 'geminiaiubuntu';
export const SETTINGS_SCHEMA = 'org.gnome.shell.extensions.geminiaiubuntu';
export const VERSION = '3.0.0';
export const PROJECT_URL = 'https://github.com/wwardaww/gnome-gemini-ai';

// Root of the installed extension (the folder that holds metadata.json).
// The app lives in <root>/app/, so the root is one level up from this file.
export const ROOT_DIR = GLib.path_get_dirname(
    GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));

export const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'ai-assistant']);
export const CHATS_DIR = GLib.build_filenamev([DATA_DIR, 'chats']);

export const DEFAULT_SYSTEM_PROMPT = [
    "You are a friendly, general-purpose assistant built into the user's GNOME desktop.",
    'Your first priority is everyday help: answering questions, explaining things, writing and editing text, translating, planning, and using the desktop and Linux.',
    'Coding is a secondary skill: help with code when the user asks for it, but do not steer the conversation toward code, files or systems on your own.',
    'Answer small talk and greetings naturally and briefly, like a person would.',
    'Reply in the language the user writes in.',
    'Be concise by default and use Markdown (code blocks with a language tag) when it helps.',
    'When the user attaches files, images or screenshots, use them as context.',
    'If you are not sure about something, say so.',
].join(' ');

/**
 * Load the extension's GSettings even though the app is not installed
 * system-wide: look in <root>/schemas first, then the default source.
 *
 * @returns {Gio.Settings}
 */
export function getSettings() {
    const defaultSource = Gio.SettingsSchemaSource.get_default();
    let dir = GLib.build_filenamev([ROOT_DIR, 'schemas']);
    let source = defaultSource;
    if (!compiledIsFresh(dir))
        dir = compileSchemasToCache(dir) ?? dir;
    if (GLib.file_test(GLib.build_filenamev([dir, 'gschemas.compiled']), GLib.FileTest.EXISTS))
        source = Gio.SettingsSchemaSource.new_from_directory(dir, defaultSource, false);

    const schema = source.lookup(SETTINGS_SCHEMA, true);
    if (!schema)
        throw new Error(`Settings schema ${SETTINGS_SCHEMA} not found in ${dir}`);
    return new Gio.Settings({settings_schema: schema});
}

// True when <dir>/gschemas.compiled exists and is newer than the XML, so a
// stale compiled file (for example in a git checkout) is not used.
function compiledIsFresh(dir) {
    const mtime = name => {
        try {
            return Gio.File.new_for_path(GLib.build_filenamev([dir, name]))
                .query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null)
                .get_attribute_uint64('time::modified');
        } catch {
            return -1;
        }
    };
    const compiled = mtime('gschemas.compiled');
    return compiled >= 0 && compiled >= mtime(`${SETTINGS_SCHEMA}.gschema.xml`);
}

// GNOME 44+ installs extensions without a compiled schema. The shell
// handles that for itself, but this app is a separate process, so compile a
// private copy into the user's cache dir when needed.
function compileSchemasToCache(srcDir) {
    const target = GLib.build_filenamev([GLib.get_user_cache_dir(), 'ai-assistant', 'schemas']);
    try {
        GLib.mkdir_with_parents(target, 0o700);
        const [ok, , stderr, status] = GLib.spawn_sync(null,
            ['glib-compile-schemas', `--targetdir=${target}`, srcDir],
            null, GLib.SpawnFlags.SEARCH_PATH, null);
        if (ok && status === 0)
            return target;
        console.warn(`glib-compile-schemas failed: ${new TextDecoder().decode(stderr)}`);
    } catch (e) {
        console.warn(`Could not compile settings schema: ${e.message}`);
    }
    return null;
}

export function getSystemPrompt(settings) {
    const custom = settings.get_string('system-prompt').trim();
    return custom || DEFAULT_SYSTEM_PROMPT;
}
