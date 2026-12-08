// SPDX-License-Identifier: GPL-2.0-or-later
// Small HTTP client over libsoup 3. Whoever creates an HttpClient destroys
// it, which aborts its requests.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';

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
        message.set_request_body_from_bytes('application/json', new GLib.Bytes(bytes));
    }
    return message;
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

export class HttpClient {
    constructor() {
        this._session = new Soup.Session({timeout: 120, user_agent: 'ai-assistant-gnome'});
    }

    _send(message, cancellable) {
        return new Promise((resolve, reject) => {
            this._session.send_async(message, GLib.PRIORITY_DEFAULT, cancellable, (session, res) => {
                try {
                    resolve(session.send_finish(res));
                } catch (e) {
                    reject(e);
                }
            });
        });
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
    async requestJson(method, url, {headers, body, cancellable} = {}) {
        const message = buildMessage(method, url, headers, body);
        const input = await this._send(message, cancellable ?? null);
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
    async streamSse(url, {headers, body, cancellable, onEvent}) {
        const message = buildMessage('POST', url, {...headers, Accept: 'text/event-stream'}, body);
        const input = await this._send(message, cancellable ?? null);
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

    /** Cancel every request in flight. */
    destroy() {
        this._session.abort();
        this._session = null;
    }
}
