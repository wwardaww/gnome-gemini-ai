// SPDX-License-Identifier: GPL-2.0-or-later
// The compact chat's conversation, run inside GNOME Shell by the extension,
// so it works without the AI Assistant app. It talks to the API providers
// directly (Gemini, Claude API, local servers); Claude Code, files and
// screenshots need the app ("Open in window" hands the conversation over).
//
// Events go to `observer.onEvent(name, args)` with the same names the app's
// D-Bus interface used: Changed, Reply, Activity, Busy, Error.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {getSystemPrompt} from './constants.js';
import {HttpClient} from './http.js';
import {toPangoBlocks} from './pangoRender.js';
import {GeminiBackend} from './backends/gemini.js';
import {AnthropicBackend} from './backends/anthropic.js';
import {LocalBackend} from './backends/local.js';

const RENDER_INTERVAL_MS = 120;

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

/**
 * Providers the extension can use on its own (no app needed).
 *
 * @param {Gio.Settings} settings
 * @param {HttpClient} http
 */
export function shellBackends(settings, http) {
    return {
        'gemini': new GeminiBackend(http),
        'anthropic': new AnthropicBackend(http),
        'local': new LocalBackend(settings, http),
    };
}

export function providerLabel(id, _) {
    return {'gemini': 'Gemini', 'anthropic': 'Claude API', 'claude-code': 'Claude Code', 'local': _('Local')}[id] ?? id;
}

/**
 * A readable message for an error from a provider.
 *
 * @param {Error} e
 * @param {string} backendId
 * @param {Function} _ gettext
 * @param {string} localUrl
 */
export function friendlyError(e, backendId, _, localUrl = '') {
    const provider = providerLabel(backendId, _);
    switch (e.message) {
    case 'NO_API_KEY':
        return _('No API key set. Add one in Preferences.');
    case 'NEEDS_APP':
        return _('Claude Code runs in the AI Assistant app. Use “Open in window”, or pick another provider in Preferences.');
    case 'LOCAL_UNREACHABLE':
        return _('Could not reach the local server at %s. Start the server in LM Studio (Developer tab) or Ollama, or check the address in Preferences.')
            .replace('%s', localUrl);
    case 'REFUSED':
        return _('The model declined to answer this request.');
    }
    if (e.status === 400 || e.status === 401 || e.status === 403)
        return `${provider}: ${_('the request was rejected. Check your API key and model in Preferences.')}\n${e.message}`;
    if (e.status === 404)
        return `${_('This model is not available. Pick another one in Preferences.')}\n${e.message}`;
    if (e.status === 429 || e.status === 529)
        return `${_('Rate limit reached or service busy. Wait a moment and try again.')}\n${e.message}`;
    return `${_('Something went wrong:')} ${e.message}`;
}

export class ChatSession {
    /**
     * @param {object} settings Gio.Settings
     * @param {Function} _ gettext
     */
    constructor(settings, _) {
        this._settings = settings;
        this._ = _;
        this._http = new HttpClient();
        this._backends = shellBackends(settings, this._http);
        this._messages = [];
        this._cancellable = null;
        this._timerId = 0;
        this.observer = null;
    }

    get busy() {
        return this._cancellable !== null;
    }

    get backendId() {
        return this._settings.get_string('backend');
    }

    get model() {
        const key = MODEL_KEY[this.backendId];
        return key ? this._settings.get_string(key) : '';
    }

    get caption() {
        return [providerLabel(this.backendId, this._), this.model].filter(Boolean).join(' · ');
    }

    /** Plain messages [{role, text}], for handing over to the app. */
    get messages() {
        return this._messages.map(m => ({...m}));
    }

    /** Messages as [role, [[kind, markup], ...]] for the compact view. */
    blocks() {
        return this._messages.map(m => [m.role, m.role === 'user'
            ? [['text', GLib.markup_escape_text(m.text, -1)]]
            : toPangoBlocks(m.text)]);
    }

    _emit(name, ...args) {
        this.observer?.onEvent(name, args);
    }

    newChat() {
        this.stop();
        this._messages = [];
        this._emit('Changed');
    }

    stop() {
        this._cancellable?.cancel();
    }

    async send(text) {
        if (this._cancellable || !text)
            return;
        const id = this.backendId;
        const backend = this._backends[id];
        const conversation = this._messages;
        conversation.push({role: 'user', text});
        this._emit('Changed');

        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        this._emit('Busy', true);

        let full = '';
        let dirty = false;
        this._clearTimer();
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RENDER_INTERVAL_MS, () => {
            if (dirty) {
                dirty = false;
                this._emit('Reply', toPangoBlocks(full));
            }
            return GLib.SOURCE_CONTINUE;
        });

        try {
            if (!backend)
                throw new Error('NEEDS_APP');
            const webKey = WEB_SEARCH_KEY[id];
            full = await backend.send({
                messages: conversation.slice(),
                systemPrompt: getSystemPrompt(this._settings),
                model: this.model,
                webSearch: webKey ? this._settings.get_boolean(webKey) : false,
                cancellable,
                onDelta: delta => {
                    full += delta;
                    dirty = true;
                },
            });
        } catch (e) {
            if (!cancellable.is_cancelled()) {
                const localUrl = this._backends.local.url;
                this._emit('Error', friendlyError(e, id, this._, localUrl));
            }
        } finally {
            this._clearTimer();
            if (this._cancellable === cancellable)
                this._cancellable = null;
        }

        if (conversation === this._messages) {
            if (full)
                conversation.push({role: 'assistant', text: full, model: this.model});
            else
                conversation.pop(); // keep a failed question out of the context
        }
        this._emit('Busy', false);
        this._emit('Changed');
    }

    _clearTimer() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }
    }

    destroy() {
        this.observer = null;
        this.stop();
        this._clearTimer();
        this._http.destroy();
        this._http = null;
    }
}
