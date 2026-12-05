// SPDX-License-Identifier: GPL-2.0-or-later
// Tiny HTTP helper over libsoup. Prefers Soup 3 and falls back to Soup 2.4,
// because not every Ubuntu 22.04 install has the Soup 3 typelib.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

let Soup = null;
let soup3 = true;

// Loaded lazily (no top-level await, so this also runs on older GJS).
async function loadSoup() {
    if (Soup)
        return;
    try {
        Soup = (await import('gi://Soup?version=3.0')).default;
    } catch {
        Soup = (await import('gi://Soup?version=2.4')).default;
        soup3 = false;
    }
}

let session = null;
function getSession() {
    if (!session) {
        session = new Soup.Session();
        session.timeout = 120;
        session.user_agent = 'ai-assistant-gnome';
    }
    return session;
}

export class HttpError extends Error {
    constructor(status, body) {
        super(extractErrorMessage(status, body));
        this.status = status;
        this.body = body;
    }
}

function extractErrorMessage(status, body) {
    try {
        const json = JSON.parse(body);
        const msg = json?.error?.message ?? json?.message;
        if (msg)
            return `${msg} (HTTP ${status})`;
    } catch {}
    return `HTTP ${status}${body ? `: ${body.slice(0, 300)}` : ''}`;
}

function buildMessage(method, url, headers, body) {
    const message = Soup.Message.new(method, url);
    for (const [k, v] of Object.entries(headers ?? {}))
        message.request_headers.append(k, v);
    if (body !== undefined) {
        const bytes = new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
        if (soup3)
            message.set_request_body_from_bytes('application/json', new GLib.Bytes(bytes));
        else
            message.set_request('application/json', Soup.MemoryUse.COPY, bytes);
    }
    return message;
}

function sendAsync(message, cancellable) {
    const s = getSession();
    return new Promise((resolve, reject) => {
        const done = (_s, res) => {
            try {
                resolve(s.send_finish(res));
            } catch (e) {
                reject(e);
            }
        };
        // Soup 3 takes an I/O priority, Soup 2.4 does not.
        if (soup3)
            s.send_async(message, GLib.PRIORITY_DEFAULT, cancellable, done);
        else
            s.send_async(message, cancellable, done);
    });
}

function readLine(stream, cancellable) {
    return new Promise((resolve, reject) => {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (_s, res) => {
            try {
                const [line] = stream.read_line_finish_utf8(res);
                resolve(line);
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function readAll(stream, cancellable) {
    const lines = [];
    for (;;) {
        const line = await readLine(stream, cancellable);
        if (line === null)
            break;
        lines.push(line);
    }
    return lines.join('\n');
}

/**
 * Fetch JSON.
 *
 * @param {string} method
 * @param {string} url
 * @param {object} [opts]
 * @param {object} [opts.headers]
 * @param {object|string} [opts.body]
 * @param {Gio.Cancellable} [opts.cancellable]
 */
export async function requestJson(method, url, {headers, body, cancellable} = {}) {
    await loadSoup();
    const message = buildMessage(method, url, headers, body);
    const input = await sendAsync(message, cancellable ?? null);
    const stream = new Gio.DataInputStream({base_stream: input, close_base_stream: true});
    const text = await readAll(stream, cancellable ?? null);
    stream.close(null);
    if (message.status_code < 200 || message.status_code >= 300)
        throw new HttpError(message.status_code, text);
    return text ? JSON.parse(text) : null;
}

/**
 * POST and read a text/event-stream response. Calls onEvent(parsedJson)
 * for every `data:` line.
 */
export async function streamSse(url, {headers, body, cancellable, onEvent}) {
    await loadSoup();
    const message = buildMessage('POST', url, {...headers, Accept: 'text/event-stream'}, body);
    const input = await sendAsync(message, cancellable ?? null);
    const stream = new Gio.DataInputStream({base_stream: input, close_base_stream: true});
    try {
        if (message.status_code < 200 || message.status_code >= 300)
            throw new HttpError(message.status_code, await readAll(stream, cancellable ?? null));

        for (;;) {
            const line = await readLine(stream, cancellable ?? null);
            if (line === null)
                break;
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:'))
                continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]')
                continue;
            onEvent(JSON.parse(payload));
        }
    } finally {
        stream.close(null);
    }
}
