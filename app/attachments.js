// SPDX-License-Identifier: GPL-2.0-or-later
// Files, pasted images and screenshots attached to a message.
//
// An attachment is a plain object:
//   {name, mime, path, size, data?}
// `data` is base64 and only filled for images, PDFs and small text files,
// which are sent inline. Everything else is referenced by path.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {DATA_DIR} from './config.js';

export const MAX_INLINE_BYTES = 15 * 1024 * 1024;
export const MAX_TEXT_BYTES = 512 * 1024;

const TEXT_LIKE = /^(text\/|application\/(json|xml|javascript|x-shellscript|x-yaml|toml|x-python|sql))/;

export const isImage = a => a.mime?.startsWith('image/');
export const isPdf = a => a.mime === 'application/pdf';
export const isText = a => TEXT_LIKE.test(a.mime ?? '');

export const ATTACHMENTS_DIR = GLib.build_filenamev([DATA_DIR, 'attachments']);

function guessMime(path, bytes) {
    const [type] = Gio.content_type_guess(path, bytes ? bytes.slice(0, 4096) : null);
    return Gio.content_type_get_mime_type(type) ?? 'application/octet-stream';
}

function base64(bytes) {
    return GLib.base64_encode(bytes);
}

/**
 * Build an attachment from a file on disk.
 *
 * @param {string} path
 * @returns {object} attachment
 */
export function fromPath(path) {
    const file = Gio.File.new_for_path(path);
    const info = file.query_info('standard::size,standard::display-name', Gio.FileQueryInfoFlags.NONE, null);
    const size = info.get_size();
    const name = info.get_display_name();
    let bytes = null;
    if (size <= MAX_INLINE_BYTES)
        [, bytes] = file.load_contents(null);
    const mime = guessMime(path, bytes);
    const attachment = {name, mime, path, size};

    if (bytes && (isImage(attachment) || isPdf(attachment)))
        attachment.data = base64(bytes);
    else if (bytes && isText(attachment) && size <= MAX_TEXT_BYTES)
        attachment.data = base64(bytes);
    return attachment;
}

/**
 * Save PNG bytes (pasted image, screenshot) under the app's data dir and
 * return an attachment for them, so they are still there in history.
 *
 * @param {Uint8Array|GLib.Bytes} pngBytes
 * @param {string} prefix
 */
export function fromPngBytes(pngBytes, prefix = 'image') {
    GLib.mkdir_with_parents(ATTACHMENTS_DIR, 0o700);
    const stamp = GLib.DateTime.new_now_local().format('%Y%m%d-%H%M%S');
    const name = `${prefix}-${stamp}-${GLib.uuid_string_random().slice(0, 4)}.png`;
    const path = GLib.build_filenamev([ATTACHMENTS_DIR, name]);
    const data = pngBytes instanceof GLib.Bytes ? pngBytes.toArray() : pngBytes;
    GLib.file_set_contents(path, data);
    return {name, mime: 'image/png', path, size: data.length, data: base64(data)};
}

/** Decode a text attachment for backends that take it as plain text. */
export function attachmentAsText(a) {
    if (a.data && isText(a)) {
        const text = new TextDecoder().decode(GLib.base64_decode(a.data));
        return `Attached file "${a.name}" (${a.path}):\n\`\`\`\n${text}\n\`\`\``;
    }
    return `Attached file "${a.name}" at ${a.path} (${a.mime}, ${a.size} bytes). Its content is not included.`;
}

/**
 * Light copy for saving in history. Inline data is dropped when the file is
 * on disk, because `rehydrate` reads it again before it is sent.
 */
export function forHistory(a) {
    const copy = {...a};
    if (copy.path || !isImage(a))
        delete copy.data;
    return copy;
}

/** Re-read data that was dropped from history before resending. */
export function rehydrate(a) {
    if (a.data || !a.path)
        return a;
    try {
        return {...fromPath(a.path), name: a.name};
    } catch {
        return a;
    }
}
