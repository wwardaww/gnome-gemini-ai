// SPDX-License-Identifier: GPL-2.0-or-later
// Backend registry. Every backend implements:
//   id, isReady(), listModels(), send({conversation, messages, systemPrompt,
//   model, webSearch, onDelta, onActivity, cancellable}) -> full reply text

import GLib from 'gi://GLib';

import {GeminiBackend} from '../../core/backends/gemini.js';
import {AnthropicBackend} from '../../core/backends/anthropic.js';
import {ClaudeCodeBackend} from './claudeCode.js';
import {LocalBackend} from '../../core/backends/local.js';
import {HttpClient} from '../../core/http.js';

export const BACKEND_IDS = ['gemini', 'anthropic', 'claude-code', 'local'];

/** Settings keys for the model and web search toggle of each backend. */
export const MODEL_KEY = {
    'gemini': 'gemini-model',
    'anthropic': 'anthropic-model',
    'claude-code': 'claude-code-model',
    'local': 'local-model',
};
export const WEB_SEARCH_KEY = {
    'gemini': 'gemini-web-search',
    'anthropic': 'anthropic-web-search',
};

export class BackendRegistry {
    constructor(settings) {
        this._settings = settings;
        this._fake = null;
        this.ready = Promise.resolve();
        // Development only; fake.js is not part of the released zips.
        if (GLib.getenv('AI_ASSISTANT_FAKE_BACKEND')) {
            this.ready = import('./fake.js').then(m => {
                this._fake = new m.FakeBackend();
            }).catch(logError);
        }
        this._http = new HttpClient();
        this._backends = {
            'gemini': new GeminiBackend(this._http),
            'anthropic': new AnthropicBackend(this._http),
            'claude-code': new ClaudeCodeBackend(settings),
            'local': new LocalBackend(settings, this._http),
        };
    }

    get currentId() {
        return this._settings.get_string('backend');
    }

    get current() {
        return this._fake ?? this._backends[this.currentId] ?? this._backends.gemini;
    }

    get(id) {
        return this._backends[id];
    }

    currentModel() {
        const key = MODEL_KEY[this.currentId];
        return key ? this._settings.get_string(key) : '';
    }

    currentWebSearch() {
        const key = WEB_SEARCH_KEY[this.currentId];
        return key ? this._settings.get_boolean(key) : false;
    }

    closeConversation(id) {
        this._backends['claude-code'].closeConversation(id);
    }

    closeAll() {
        this._backends['claude-code'].closeAll();
        this._http.destroy();
    }
}
