// SPDX-License-Identifier: GPL-2.0-or-later
// Anthropic Messages API with the user's own API key (Claude Console).

import {getKey} from '../secrets.js';
import {attachmentAsText, isImage, isPdf} from '../attachmentText.js';

const API = 'https://api.anthropic.com/v1';
const API_VERSION = '2026-10-21';
const MAX_TOKENS = 16000;

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

function userContent(message) {
    const content = [];
    for (const a of message.attachments ?? []) {
        if (isImage(a) && IMAGE_TYPES.includes(a.mime) && a.data)
            content.push({type: 'image', source: {type: 'base64', media_type: a.mime, data: a.data}});
        else if (isPdf(a) && a.data)
            content.push({type: 'document', source: {type: 'base64', media_type: 'application/pdf', data: a.data}});
        else
            content.push({type: 'text', text: attachmentAsText(a)});
    }
    if (message.text)
        content.push({type: 'text', text: message.text});
    return content;
}

/** Our chat messages -> Messages API `messages`. */
export function toMessages(messages) {
    return messages
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .map(m => m.role === 'user'
            ? {role: 'user', content: userContent(m)}
            : {role: 'assistant', content: [{type: 'text', text: m.text}]})
        .filter(m => m.content.length > 0);
}

export function buildRequest({messages, systemPrompt, model, webSearch}) {
    const body = {
        model,
        max_tokens: MAX_TOKENS,
        stream: true,
        messages: toMessages(messages),
        // If the model declines, let the API retry on a suitable fallback model.
        fallbacks: 'default',
    };
    if (systemPrompt)
        body.system = systemPrompt;
    if (webSearch)
        body.tools = [{type: 'web_search_20260318', name: 'web_search', max_uses: 5}];
    return body;
}

export class AnthropicBackend {
    /** @param {HttpClient} http */
    constructor(http) {
        this._http = http;
    }

    get id() {
        return 'anthropic';
    }

    async _headers() {
        const key = await getKey('anthropic');
        if (!key)
            throw new Error('NO_API_KEY');
        return {
            'x-api-key': key,
            'anthropic-version': API_VERSION,
            'anthropic-beta': 'server-side-fallback-2026-07-01',
        };
    }

    async isReady() {
        return !!(await getKey('anthropic'));
    }

    async listModels(cancellable = null) {
        const headers = await this._headers();
        delete headers['anthropic-beta'];
        const json = await this._http.requestJson('GET', `${API}/models?limit=100`, {headers, cancellable});
        const ids = (json?.data ?? []).map(m => m.id).filter(id => id.startsWith('claude'));
        return ids.length ? ids : FALLBACK_MODELS;
    }

    async send({messages, systemPrompt, model, webSearch, onDelta, cancellable = null}) {
        const headers = await this._headers();
        let full = '';
        let stopReason = null;
        let streamError = null;
        await this._http.streamSse(`${API}/messages`, {
            headers,
            body: buildRequest({messages, systemPrompt, model, webSearch}),
            cancellable,
            onEvent: event => {
                if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
                    full += event.delta.text;
                    onDelta(event.delta.text);
                } else if (event.type === 'message_delta') {
                    stopReason = event.delta?.stop_reason ?? stopReason;
                } else if (event.type === 'error') {
                    streamError = event.error?.message ?? 'Unknown error';
                }
            },
        });
        if (streamError)
            throw new Error(streamError);
        if (stopReason === 'refusal' && !full)
            throw new Error('REFUSED');
        if (stopReason === 'max_tokens') {
            const note = '\n\n_(The answer was cut off because it reached the length limit.)_';
            full += note;
            onDelta(note);
        }
        return full;
    }
}
