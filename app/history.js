// SPDX-License-Identifier: GPL-2.0-or-later
// Conversations stored as plain JSON files in ~/.local/share/ai-assistant/chats.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {CHATS_DIR} from './config.js';
import {forHistory} from './attachments.js';

export function newConversation() {
    const now = Date.now();
    return {
        id: `${now.toString(36)}-${GLib.uuid_string_random().slice(0, 8)}`,
        title: '',
        created: now,
        updated: now,
        messages: [],
    };
}

export function titleFor(conversation) {
    if (conversation.title)
        return conversation.title;
    const first = conversation.messages.find(m => m.role === 'user');
    const text = (first?.text ?? '').replace(/\s+/g, ' ').trim();
    return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

const pathFor = id => GLib.build_filenamev([CHATS_DIR, `${id}.json`]);

export function save(conversation) {
    if (!conversation.messages.length)
        return;
    GLib.mkdir_with_parents(CHATS_DIR, 0o700);
    conversation.updated = Date.now();
    conversation.title = titleFor(conversation);
    const stored = {
        ...conversation,
        messages: conversation.messages.map(m => m.attachments
            ? {...m, attachments: m.attachments.map(forHistory)}
            : m),
    };
    GLib.file_set_contents(pathFor(conversation.id), JSON.stringify(stored));
}

export function load(id) {
    const [, bytes] = GLib.file_get_contents(pathFor(id));
    return JSON.parse(new TextDecoder().decode(bytes));
}

export function remove(id) {
    try {
        Gio.File.new_for_path(pathFor(id)).delete(null);
    } catch (e) {
        console.warn(`Could not delete chat ${id}: ${e.message}`);
    }
}

/** @returns {Array<{id: string, title: string, updated: number}>} newest first */
export function list() {
    const dir = Gio.File.new_for_path(CHATS_DIR);
    if (!dir.query_exists(null))
        return [];
    const result = [];
    const en = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    let info;
    while ((info = en.next_file(null)) !== null) {
        const name = info.get_name();
        if (!name.endsWith('.json'))
            continue;
        try {
            const c = load(name.slice(0, -5));
            result.push({id: c.id, title: titleFor(c), updated: c.updated});
        } catch (e) {
            console.warn(`Skipping broken chat file ${name}: ${e.message}`);
        }
    }
    en.close(null);
    return result.sort((a, b) => b.updated - a.updated);
}

export function clearAll() {
    for (const c of list())
        remove(c.id);
}
