// SPDX-License-Identifier: GPL-2.0-or-later
// Main chat window.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {APP_NAME, getSystemPrompt} from './config.js';
import {GeminiBackend} from './backends/gemini.js';
import {FakeBackend} from './backends/fake.js';
import {getKey} from './secrets.js';
import {MessageView} from './messageView.js';
import * as History from './history.js';
import {_} from './i18n.js';

const RENDER_INTERVAL_MS = 60;

export const ChatWindow = GObject.registerClass(
class ChatWindow extends Adw.ApplicationWindow {
    _init({application, settings}) {
        super._init({
            application,
            title: APP_NAME,
            default_width: settings.get_int('window-width'),
            default_height: settings.get_int('window-height'),
            width_request: 360,
            height_request: 360,
        });
        this._settings = settings;
        this._fake = !!GLib.getenv('AI_ASSISTANT_FAKE_BACKEND');
        this._backend = this._fake ? new FakeBackend() : new GeminiBackend();
        this._conversation = History.newConversation();
        this._cancellable = null;

        this._buildUi();
        this._updateSubtitle();
        this._settingsId = this._settings.connect('changed::gemini-model', () => this._updateSubtitle());
        this.connect('destroy', () => this._settings.disconnect(this._settingsId));

        this.connect('close-request', () => this._onCloseRequest());
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_c, keyval) => {
            if (keyval === Gdk.KEY_Escape) {
                this.close();
                return Gdk.EVENT_STOP;
            }
            return Gdk.EVENT_PROPAGATE;
        });
        this.add_controller(keys);

        this.refreshSetupState();
    }

    _buildUi() {
        this._toasts = new Adw.ToastOverlay();
        const root = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        this._toasts.child = root;
        this.set_content(this._toasts);

        // Header bar
        const header = new Adw.HeaderBar();
        this._title = new Adw.WindowTitle({title: APP_NAME});
        header.title_widget = this._title;

        const newChat = new Gtk.Button({icon_name: 'list-add-symbolic', tooltip_text: _('New conversation')});
        newChat.action_name = 'app.new-chat';
        header.pack_start(newChat);

        this._historyList = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['navigation-sidebar']});
        this._historyList.connect('row-activated', (_l, row) => {
            this._historyPopover.popdown();
            this.openConversation(row._chatId);
        });
        const historyScroller = new Gtk.ScrolledWindow({
            child: this._historyList,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true,
            max_content_height: 420,
            min_content_width: 300,
        });
        this._historyPopover = new Gtk.Popover({child: historyScroller});
        this._historyPopover.connect('show', () => this.refreshHistory());
        this._historyButton = new Gtk.MenuButton({
            icon_name: 'document-open-recent-symbolic',
            tooltip_text: _('Previous conversations'),
            popover: this._historyPopover,
        });
        header.pack_start(this._historyButton);

        const menu = new Gio.Menu();
        menu.append(_('Preferences'), 'app.preferences');
        menu.append(_('About'), 'app.about');
        menu.append(_('Quit'), 'app.quit');
        header.pack_end(new Gtk.MenuButton({
            icon_name: 'open-menu-symbolic',
            menu_model: menu,
            tooltip_text: _('Main menu'),
        }));
        root.append(header);

        // Body: setup page, empty page or the conversation
        this._stack = new Gtk.Stack({vexpand: true, transition_type: Gtk.StackTransitionType.CROSSFADE});

        const setupButton = new Gtk.Button({
            label: _('Open Preferences'),
            halign: Gtk.Align.CENTER,
            css_classes: ['pill', 'suggested-action'],
            action_name: 'app.preferences',
        });
        this._stack.add_named(new Adw.StatusPage({
            icon_name: 'dialog-password-symbolic',
            title: _('Add your API key'),
            description: _('Paste a Gemini API key in Preferences to start chatting.'),
            child: setupButton,
        }), 'setup');

        this._stack.add_named(new Adw.StatusPage({
            icon_name: 'ai-assistant-symbolic',
            title: _('How can I help?'),
            description: _('Ask anything. Press Enter to send and Shift+Enter for a new line.'),
        }), 'empty');

        this._messages = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 18,
            margin_top: 18,
            margin_bottom: 18,
            margin_start: 12,
            margin_end: 12,
        });
        this._scroller = new Gtk.ScrolledWindow({
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            child: new Adw.Clamp({maximum_size: 820, child: this._messages}),
        });
        this._stack.add_named(this._scroller, 'chat');
        root.append(this._stack);

        // Input area
        this._input = new Gtk.TextView({
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            accepts_tab: false,
            top_margin: 10,
            bottom_margin: 10,
            left_margin: 12,
            right_margin: 12,
            hexpand: true,
        });
        const inputKeys = new Gtk.EventControllerKey();
        inputKeys.connect('key-pressed', (_c, keyval, _code, state) => {
            const enter = keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter;
            if (enter && !(state & Gdk.ModifierType.SHIFT_MASK)) {
                this._send();
                return Gdk.EVENT_STOP;
            }
            return Gdk.EVENT_PROPAGATE;
        });
        this._input.add_controller(inputKeys);

        const inputScroller = new Gtk.ScrolledWindow({
            child: this._input,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true,
            max_content_height: 200,
            hexpand: true,
            valign: Gtk.Align.CENTER,
        });

        this._sendButton = new Gtk.Button({
            icon_name: 'go-up-symbolic',
            tooltip_text: _('Send'),
            css_classes: ['circular', 'suggested-action'],
            valign: Gtk.Align.END,
            margin_bottom: 4,
        });
        this._sendButton.connect('clicked', () => {
            if (this._cancellable)
                this._cancellable.cancel();
            else
                this._send();
        });

        const inputBox = new Gtk.Box({spacing: 6, css_classes: ['card', 'input-box']});
        inputBox.append(inputScroller);
        inputBox.append(this._sendButton);
        const inputBar = new Adw.Clamp({
            maximum_size: 820,
            child: inputBox,
            margin_start: 12,
            margin_end: 12,
            margin_bottom: 12,
            margin_top: 6,
        });
        root.append(inputBar);
    }

    _updateSubtitle() {
        this._title.subtitle = this._settings.get_string('gemini-model');
    }

    async refreshSetupState() {
        let hasKey = false;
        try {
            hasKey = this._fake || !!(await getKey('gemini'));
        } catch (e) {
            logError(e);
        }
        if (!hasKey)
            this._stack.visible_child_name = 'setup';
        else
            this._stack.visible_child_name = this._conversation.messages.length ? 'chat' : 'empty';
        this._hasKey = hasKey;
    }

    focusInput() {
        this._input.grab_focus();
    }

    toast(text) {
        this._toasts.add_toast(new Adw.Toast({title: text, timeout: 4}));
    }

    _onCloseRequest() {
        const [w, h] = this.get_default_size();
        if (w > 0 && h > 0) {
            this._settings.set_int('window-width', w);
            this._settings.set_int('window-height', h);
        }
        if (this._settings.get_boolean('keep-running')) {
            this.set_visible(false);
            return true; // keep the window, just hide it
        }
        this._cancellable?.cancel();
        return false;
    }

    // Conversations ---------------------------------------------------

    _clearMessages() {
        let child;
        while ((child = this._messages.get_first_child()))
            this._messages.remove(child);
    }

    newConversation() {
        this._cancellable?.cancel();
        this._conversation = History.newConversation();
        this._clearMessages();
        this.refreshSetupState();
        this.focusInput();
    }

    openConversation(id) {
        try {
            this._cancellable?.cancel();
            this._conversation = History.load(id);
        } catch (e) {
            this.toast(_('Could not open that conversation'));
            logError(e);
            return;
        }
        this._clearMessages();
        for (const m of this._conversation.messages) {
            const view = this._appendMessage(m.role, m.text, m.model);
            view.finish();
        }
        this.refreshSetupState();
        this._scrollToEnd();
    }

    refreshHistory() {
        let child;
        while ((child = this._historyList.get_first_child()))
            this._historyList.remove(child);

        const chats = History.list();
        if (!chats.length) {
            this._historyList.append(new Gtk.Label({
                label: _('No saved conversations yet'),
                margin_top: 12,
                margin_bottom: 12,
                css_classes: ['dim-label'],
            }));
            return;
        }
        for (const chat of chats) {
            const row = new Gtk.ListBoxRow();
            row._chatId = chat.id;
            const box = new Gtk.Box({spacing: 6});
            box.append(new Gtk.Label({
                label: chat.title || _('Untitled'),
                xalign: 0,
                hexpand: true,
                ellipsize: 3, // Pango.EllipsizeMode.END
                max_width_chars: 40,
            }));
            const del = new Gtk.Button({
                icon_name: 'user-trash-symbolic',
                tooltip_text: _('Delete'),
                css_classes: ['flat', 'circular'],
            });
            del.connect('clicked', () => {
                History.remove(chat.id);
                if (this._conversation.id === chat.id)
                    this.newConversation();
                this.refreshHistory();
            });
            box.append(del);
            row.child = box;
            this._historyList.append(row);
        }
    }

    _appendMessage(role, text, model = '') {
        const caption = role === 'user' ? '' : model;
        const view = new MessageView({role, text, caption});
        this._messages.append(view);
        return view;
    }

    _scrollToEnd() {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            const adj = this._scroller.vadjustment;
            adj.value = adj.upper - adj.page_size;
            return GLib.SOURCE_REMOVE;
        });
    }

    _setBusy(busy) {
        this._sendButton.icon_name = busy ? 'media-playback-stop-symbolic' : 'go-up-symbolic';
        this._sendButton.tooltip_text = busy ? _('Stop') : _('Send');
        this._sendButton.css_classes = busy ? ['circular', 'destructive-action'] : ['circular', 'suggested-action'];
    }

    async _send() {
        if (this._cancellable)
            return;
        const buffer = this._input.buffer;
        const text = buffer.text.trim();
        if (!text)
            return;
        if (!this._hasKey) {
            await this.refreshSetupState();
            if (!this._hasKey) {
                this.toast(_('Add your Gemini API key in Preferences first'));
                return;
            }
        }
        buffer.text = '';

        const model = this._settings.get_string('gemini-model');
        const conversation = this._conversation;
        conversation.messages.push({role: 'user', text});
        this._stack.visible_child_name = 'chat';
        this._appendMessage('user', text);
        const reply = this._appendMessage('assistant', '', model);
        this._scrollToEnd();

        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        this._setBusy(true);

        let full = '';
        let dirty = false;
        const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RENDER_INTERVAL_MS, () => {
            if (dirty) {
                dirty = false;
                reply.setText(full);
                this._scrollToEnd();
            }
            return GLib.SOURCE_CONTINUE;
        });

        try {
            full = await this._backend.send({
                messages: conversation.messages,
                systemPrompt: getSystemPrompt(this._settings),
                model,
                webSearch: this._settings.get_boolean('gemini-web-search'),
                cancellable,
                onDelta: delta => {
                    full += delta;
                    dirty = true;
                },
            });
            reply.setText(full);
        } catch (e) {
            if (cancellable.is_cancelled()) {
                reply.setText(full);
                if (!full)
                    reply.showError(_('Stopped.'));
            } else {
                reply.showError(this._friendlyError(e));
                logError(e);
            }
        } finally {
            GLib.source_remove(timer);
            reply.finish();
            if (this._cancellable === cancellable)
                this._cancellable = null;
            this._setBusy(false);
            this._scrollToEnd();
        }

        if (full && conversation === this._conversation) {
            conversation.messages.push({role: 'assistant', text: full, model});
            if (this._settings.get_boolean('save-history'))
                History.save(conversation);
        } else if (!full) {
            // Keep the failed question out of the context of the next turn.
            conversation.messages.pop();
        }
    }

    _friendlyError(e) {
        if (e.message === 'NO_API_KEY')
            return _('No API key set. Add one in Preferences.');
        if (e.status === 400 || e.status === 403)
            return `${_('Gemini rejected the request. Check your API key and model in Preferences.')}\n${e.message}`;
        if (e.status === 404)
            return `${_('This model is not available. Pick another one in Preferences.')}\n${e.message}`;
        if (e.status === 429)
            return `${_('Rate limit reached. Wait a moment and try again.')}\n${e.message}`;
        return `${_('Something went wrong:')} ${e.message}`;
    }
});
