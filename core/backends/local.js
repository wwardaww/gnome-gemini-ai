// SPDX-License-Identifier: GPL-2.0-or-later
// Local models through an OpenAI compatible server: LM Studio (default
// http://localhost:1234/v1), Ollama (http://localhost:11434/v1), llama.cpp,
// vLLM, LocalAI and others. Nothing leaves the computer unless the URL
// points somewhere else.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {getKey} from '../secrets.js';
import {attachmentAsText, isImage} from '../attachmentText.js';

export const DEFAULT_URL = 'http://localhost:1234/v1';

function userContent(message) {
    const parts = [];
    for (const a of message.attachments ?? []) {
        if (isImage(a) && a.data)
            parts.push({type: 'image_url', image_url: {url: `data:${a.mime};base64,${a.data}`}});
        else
            parts.push({type: 'text', text: attachmentAsText(a)});
    }
    if (message.text)
        parts.push({type: 'text', text: message.text});
    // Plain string content works with every server, including text-only ones.
    if (parts.every(p => p.type === 'text'))
        return parts.map(p => p.text).join('\n\n');
    return parts;
}

/** Our chat messages -> Chat Completions `messages`. */
export function toMessages(messages, systemPrompt) {
    const out = [];
    if (systemPrompt)
        out.push({role: 'system', content: systemPrompt});
    for (const m of messages) {
        if (m.role === 'user')
            out.push({role: 'user', content: userContent(m)});
        else if (m.role === 'assistant' && m.text)
            out.push({role: 'assistant', content: m.text});
    }
    return out.filter(m => m.content.length > 0);
}

export function buildRequest({messages, systemPrompt, model}) {
    const body = {messages: toMessages(messages, systemPrompt), stream: true};
    if (model)
        body.model = model;
    return body;
}

export function normalizeUrl(url) {
    return (url || DEFAULT_URL).trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

function isConnectionError(e) {
    return e instanceof GLib.Error && !e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export class LocalBackend {
    /**
     * @param {Gio.Settings} settings
     * @param {HttpClient} http
     */
    constructor(settings, http) {
        this._settings = settings;
        this._http = http;
    }

    get id() {
        return 'local';
    }

    get url() {
        return normalizeUrl(this._settings.get_string('local-url'));
    }

    async _headers() {
        const key = await getKey('local').catch(() => '');
        return key ? {Authorization: `Bearer ${key}`} : {};
    }

    async isReady() {
        return true;
    }

    async listModels(cancellable = null) {
        try {
            const json = await this._http.requestJson('GET', `${this.url}/models`, {headers: await this._headers(), cancellable});
            return (json?.data ?? []).map(m => m.id).filter(Boolean);
        } catch (e) {
            if (isConnectionError(e))
                throw new Error('LOCAL_UNREACHABLE');
            throw e;
        }
    }

    async send({messages, systemPrompt, model, onDelta, cancellable = null}) {
        const headers = await this._headers();
        if (!model) {
            // Servers such as LM Studio accept any loaded model, others need
            // an id: use the first one the server lists.
            const models = await this.listModels(cancellable).catch(() => []);
            model = models[0] ?? '';
        }
        let full = '';
        let finish = null;
        try {
            await this._http.streamSse(`${this.url}/chat/completions`, {
                headers,
                body: buildRequest({messages, systemPrompt, model}),
                cancellable,
                onEvent: event => {
                    if (event.error)
                        throw new Error(event.error.message ?? String(event.error));
                    const choice = event.choices?.[0];
                    const text = choice?.delta?.content;
                    if (text) {
                        full += text;
                        onDelta(text);
                    }
                    finish = choice?.finish_reason ?? finish;
                },
            });
        } catch (e) {
            if (isConnectionError(e))
                throw new Error('LOCAL_UNREACHABLE');
            throw e;
        }
        if (finish === 'length') {
            const note = '\n\n_(The answer was cut off because it reached the length limit.)_';
            full += note;
            onDelta(note);
        }
        return full;
    }
}
