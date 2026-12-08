// SPDX-License-Identifier: GPL-2.0-or-later
// Google Gemini API (generativelanguage.googleapis.com) with an API key.

import {getKey} from '../secrets.js';
import {attachmentAsText, isImage, isPdf} from '../attachmentText.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';

export const FALLBACK_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-pro-latest'];

/**
 * Convert our chat messages to Gemini `contents`.
 *
 * @param {Array<{role: string, text: string, attachments?: Array}>} messages
 */
export function toContents(messages) {
    return messages
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .map(m => {
            const parts = [];
            for (const a of m.attachments ?? []) {
                if (a.data && (isImage(a) || isPdf(a)))
                    parts.push({inline_data: {mime_type: a.mime, data: a.data}});
                else
                    parts.push({text: attachmentAsText(a)});
            }
            if (m.text)
                parts.push({text: m.text});
            return {role: m.role === 'assistant' ? 'model' : 'user', parts};
        })
        .filter(c => c.parts.length > 0);
}

export function buildRequest({messages, systemPrompt, webSearch}) {
    const body = {contents: toContents(messages)};
    if (systemPrompt)
        body.systemInstruction = {parts: [{text: systemPrompt}]};
    if (webSearch)
        body.tools = [{google_search: {}}];
    return body;
}

/** Text from one streamed GenerateContentResponse chunk. */
export function chunkText(chunk) {
    const parts = chunk?.candidates?.[0]?.content?.parts ?? [];
    return parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
}

export class GeminiBackend {
    /** @param {HttpClient} http */
    constructor(http) {
        this._http = http;
    }

    get id() {
        return 'gemini';
    }

    async isReady() {
        return !!(await getKey('gemini'));
    }

    async _key() {
        const key = await getKey('gemini');
        if (!key)
            throw new Error('NO_API_KEY');
        return key;
    }

    /** @returns {Promise<string[]>} model ids that support generateContent */
    async listModels(cancellable = null) {
        const key = await this._key();
        const json = await this._http.requestJson('GET', `${API}/models?pageSize=1000`, {
            headers: {'x-goog-api-key': key},
            cancellable,
        });
        const ids = (json?.models ?? [])
            .filter(m => (m.supportedGenerationMethods ?? []).includes('generateContent'))
            .map(m => m.name.replace(/^models\//, ''))
            .filter(id => id.startsWith('gemini'));
        return ids.length ? ids.sort() : FALLBACK_MODELS;
    }

    /**
     * Stream a reply.
     *
     * @param {object} p
     * @param {Array} p.messages conversation so far, last one is the user's
     * @param {string} p.systemPrompt
     * @param {string} p.model
     * @param {boolean} p.webSearch
     * @param {(text: string) => void} p.onDelta called with each new piece of text
     * @param {object} [p.cancellable] Gio.Cancellable
     * @returns {Promise<string>} the full reply
     */
    async send({messages, systemPrompt, model, webSearch, onDelta, cancellable = null}) {
        const key = await this._key();
        let full = '';
        let blocked = null;
        await this._http.streamSse(`${API}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
            headers: {'x-goog-api-key': key},
            body: buildRequest({messages, systemPrompt, webSearch}),
            cancellable,
            onEvent: chunk => {
                const text = chunkText(chunk);
                if (text) {
                    full += text;
                    onDelta(text);
                }
                blocked = chunk?.promptFeedback?.blockReason ?? blocked;
            },
        });
        if (!full && blocked)
            throw new Error(`Gemini blocked the request (${blocked}).`);
        return full;
    }
}
