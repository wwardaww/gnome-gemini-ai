// SPDX-License-Identifier: GPL-2.0-or-later
// How the providers see attachments. Attachments themselves are made by
// the app (see app/attachments.js); the extension sends text only.

import GLib from 'gi://GLib';

const TEXT_LIKE = /^(text\/|application\/(json|xml|javascript|x-shellscript|x-yaml|toml|x-python|sql))/;

export const isImage = attachment => attachment.mime?.startsWith('image/');
export const isPdf = attachment => attachment.mime === 'application/pdf';
export const isText = attachment => TEXT_LIKE.test(attachment.mime ?? '');

/** Decode a text attachment for backends that take it as plain text. */
export function attachmentAsText(attachment) {
    const {name, path, mime, size, data} = attachment;
    if (data && isText(attachment)) {
        const content = new TextDecoder().decode(GLib.base64_decode(data));
        return `Attached file "${name}" (${path}):\n\`\`\`\n${content}\n\`\`\``;
    }
    return `Attached file "${name}" at ${path} (${mime}, ${size} bytes). Its content is not included.`;
}
