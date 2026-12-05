// SPDX-License-Identifier: GPL-2.0-or-later
// Main chat window.

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import {APP_NAME, getSystemPrompt} from './config.js';
import {MODEL_KEY} from './backends/index.js';
import {fromPath, fromPngBytes, rehydrate} from './attachments.js';
import {AttachmentBar} from './attachmentBar.js';
import {takeScreenshot} from './screenshot.js';
import {MessageView} from './messageView.js';
import * as History from './history.js';
import {_} from './i18n.js';

const RENDER_INTERVAL_MS = 60;
function providerLabel(id) {
    return {'gemini': 'Gemini', 'anthropic': 'Claude API', 'claude-code': 'Claude Code', 'local': _('Local')}[id] ?? id;
}

function mimeTypes(formats) {
    const result = formats.get_mime_types();
    // Some GJS versions return [array, length].
    return (Array.isArray(result?.[0]) ? result[0] : result) ?? [];
}

export const ChatWindow = GObject.registerClass(
class ChatWindow extends Adw.ApplicationWindow {
    _init({application, settings, backends}) {
        super._init({
            application,
            title: APP_NAME,
            default_width: settings.get_int('window-width'),
            default_height: settings.get_int('window-height'),
            width_request: 360,
            height_request: 360,
        });
        // add_css_class keeps the default 'background' class of the window.
        this.add_css_class('ai-chat');
        this._settings = settings;
        this._backends = backends;
        this._conversation = History.newConversation();
        this._cancellable = null;
        // Set by the D-Bus service to mirror the chat in the compact view.
        this.observer = null;

        this._buildUi();
        this._updateSubtitle();
        this._settingsId = this._settings.connect('changed', (_s, key) => {
            if (key === 'backend' || Object.values(MODEL_KEY).includes(key)) {
                this._updateSubtitle();
                this.refreshSetupState();
            }
        });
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

        this._setupButton = new Gtk.Button({
            halign: Gtk.Align.CENTER,
            css_classes: ['pill', 'suggested-action'],
        });
        this._setupPage = new Adw.StatusPage({child: this._setupButton});
        this._stack.add_named(this._setupPage, 'setup');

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

        this._attachmentBar = new AttachmentBar();
        this._input.connect('paste-clipboard', view => {
            if (this._pasteFromClipboard({onlyIfNotText: true}))
                GObject.signal_stop_emission_by_name(view, 'paste-clipboard');
        });

        const attachMenu = new Gio.Menu();
        attachMenu.append(_('Attach Files…'), 'win.attach-files');
        attachMenu.append(_('Take Screenshot…'), 'win.attach-screenshot');
        attachMenu.append(_('Paste Image'), 'win.paste-image');
        const attachButton = new Gtk.MenuButton({
            icon_name: 'mail-attachment-symbolic',
            tooltip_text: _('Attach'),
            menu_model: attachMenu,
            css_classes: ['flat', 'circular'],
            valign: Gtk.Align.END,
            margin_bottom: 4,
            direction: Gtk.ArrowType.UP,
        });
        this._addAttachActions();
        this._setupDrop();

        const inputRow = new Gtk.Box({spacing: 6});
        inputRow.append(attachButton);
        inputRow.append(inputScroller);
        inputRow.append(this._sendButton);
        const inputBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            css_classes: ['card', 'input-box'],
        });
        inputBox.append(this._attachmentBar);
        inputBox.append(inputRow);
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

    _addAttachActions() {
        const add = (name, callback) => {
            const action = new Gio.SimpleAction({name});
            action.connect('activate', () => callback());
            this.add_action(action);
        };
        add('attach-files', () => this._chooseFiles());
        add('attach-screenshot', () => this._attachScreenshot());
        add('paste-image', () => {
            if (!this._pasteFromClipboard({onlyIfNotText: false}))
                this.toast(_('There is no image or file on the clipboard'));
        });
    }

    _setupDrop() {
        const target = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        target.connect('drop', (_t, value) => {
            const files = value?.get_files?.() ?? [];
            this._attachFiles(files);
            return files.length > 0;
        });
        this.add_controller(target);
    }

    _attachFiles(files) {
        for (const file of files) {
            const path = file.get_path();
            if (!path)
                continue;
            try {
                if (GLib.file_test(path, GLib.FileTest.IS_DIR)) {
                    this.toast(_('Folders cannot be attached'));
                    continue;
                }
                this._attachmentBar.add(fromPath(path));
            } catch (e) {
                logError(e, `Could not attach ${path}`);
                this.toast(_('Could not attach %s').format(file.get_basename()));
            }
        }
    }

    _chooseFiles() {
        if (Gtk.FileDialog) {
            const dialog = new Gtk.FileDialog({title: _('Attach Files'), modal: true});
            dialog.open_multiple(this, null, (_d, res) => {
                try {
                    const list = dialog.open_multiple_finish(res);
                    const files = [];
                    for (let i = 0; i < list.get_n_items(); i++)
                        files.push(list.get_item(i));
                    this._attachFiles(files);
                } catch (e) {
                    if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                        logError(e);
                }
            });
            return;
        }
        // GTK < 4.10 (Ubuntu 22.04)
        const chooser = new Gtk.FileChooserNative({
            title: _('Attach Files'),
            transient_for: this,
            modal: true,
            action: Gtk.FileChooserAction.OPEN,
            select_multiple: true,
        });
        chooser.connect('response', (_c, response) => {
            if (response === Gtk.ResponseType.ACCEPT) {
                const list = chooser.get_files();
                const files = [];
                for (let i = 0; i < list.get_n_items(); i++)
                    files.push(list.get_item(i));
                this._attachFiles(files);
            }
            chooser.destroy();
        });
        chooser.show();
    }

    async _attachScreenshot() {
        // Hide the window so it is not in the way of the picture.
        this.hide();
        try {
            const path = await takeScreenshot({interactive: true});
            this._attachmentBar.add(fromPath(path));
        } catch (e) {
            if (e.code !== 'CANCELLED') {
                logError(e, 'Screenshot failed');
                this.toast(_('Could not take a screenshot'));
            }
        } finally {
            this.present();
            this._input.grab_focus();
        }
    }

    /**
     * Ask a question in a new conversation, from the top bar quick ask
     * popup. With `withScreenshot` the whole screen is captured first,
     * through the portal, while this window is hidden.
     *
     * @param {string} text
     * @param {boolean} withScreenshot
     */
    async quickAsk(text, withScreenshot) {
        this.newConversation();
        await this._waitUntilIdle();
        if (withScreenshot) {
            this.hide();
            // Give the shell's popup time to fade out.
            await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => r() ?? GLib.SOURCE_REMOVE));
            try {
                this._attachmentBar.add(fromPath(await takeScreenshot({interactive: false})));
            } catch (e) {
                if (e.code !== 'CANCELLED')
                    logError(e, 'Screenshot failed');
                this.toast(_('Could not take a screenshot'));
            }
        }
        this.present();
        this.focusInput();
        this._input.buffer.text = text;
        await this._send();
    }

    _waitUntilIdle() {
        return new Promise(resolve => {
            let tries = 0;
            const check = () => {
                if (!this._cancellable || tries++ > 100) {
                    resolve();
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            };
            if (check() === GLib.SOURCE_CONTINUE)
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, check);
        });
    }

    /**
     * Attach files or an image from the clipboard.
     *
     * @param {object} options
     * @param {boolean} options.onlyIfNotText leave plain text to the normal paste
     * @returns {boolean} true if the clipboard is being handled here
     */
    _pasteFromClipboard({onlyIfNotText}) {
        const clipboard = this.get_clipboard();
        const formats = clipboard.get_formats();
        const hasFiles = formats.contain_gtype(Gdk.FileList.$gtype) ||
            formats.contain_mime_type('text/uri-list');
        const hasImage = formats.contain_gtype(Gdk.Texture.$gtype) ||
            mimeTypes(formats).some(m => m.startsWith('image/'));
        const hasText = formats.contain_mime_type('text/plain') ||
            formats.contain_mime_type('text/plain;charset=utf-8');

        if (hasFiles) {
            clipboard.read_value_async(Gdk.FileList.$gtype, GLib.PRIORITY_DEFAULT, null, (_c, res) => {
                try {
                    const value = clipboard.read_value_finish(res);
                    this._attachFiles(value?.get_files?.() ?? []);
                } catch (e) {
                    logError(e, 'Could not paste files');
                }
            });
            return true;
        }
        if (hasImage && !(onlyIfNotText && hasText)) {
            clipboard.read_texture_async(null, (_c, res) => {
                try {
                    const texture = clipboard.read_texture_finish(res);
                    this._attachmentBar.add(fromPngBytes(texture.save_to_png_bytes(), 'pasted'));
                } catch (e) {
                    logError(e, 'Could not paste image');
                    this.toast(_('Could not paste the image'));
                }
            });
            return true;
        }
        return false;
    }

    _takeAttachments() {
        return this._attachmentBar.take();
    }

    _restoreAttachments(attachments) {
        for (const a of attachments)
            this._attachmentBar.add(a);
    }

    _updateSubtitle() {
        const id = this._backends.currentId;
        const model = this._backends.currentModel() || _('default model');
        this._title.subtitle = `${providerLabel(id)} · ${model}`;
    }

    _showSetup({icon, title, description, button, action}) {
        this._setupPage.icon_name = icon;
        this._setupPage.title = title;
        this._setupPage.description = description;
        this._setupButton.label = button;
        this._setupButton.action_name = action;
        this._stack.visible_child_name = 'setup';
    }

    async refreshSetupState() {
        await this._backends.ready;
        const id = this._backends.currentId;
        let ready = false;
        try {
            ready = await this._backends.current.isReady();
        } catch (e) {
            logError(e);
        }
        this._ready = ready;
        if (ready) {
            this._stack.visible_child_name = this._conversation.messages.length ? 'chat' : 'empty';
            return;
        }
        if (id === 'claude-code') {
            const status = await this._backends.get('claude-code').status();
            if (!status.installed) {
                this._showSetup({
                    icon: 'system-software-install-symbolic',
                    title: _('Install Claude Code'),
                    description: _('This option uses your own Claude Code installation and your own Claude login. Install Claude Code first, or pick another provider in Preferences.'),
                    button: _('How to install'),
                    action: 'app.claude-install-help',
                });
            } else {
                this._showSetup({
                    icon: 'system-users-symbolic',
                    title: _('Sign in to Claude Code'),
                    description: _('Claude Code will open in a terminal and ask you to sign in with your Claude account in the browser. This app never sees your login.'),
                    button: _('Sign in'),
                    action: 'app.claude-login',
                });
            }
            return;
        }
        this._showSetup({
            icon: 'dialog-password-symbolic',
            title: _('Add your API key'),
            description: id === 'anthropic'
                ? _('Paste an Anthropic API key in Preferences to start chatting.')
                : _('Paste a Gemini API key in Preferences to start chatting.'),
            button: _('Open Preferences'),
            action: 'app.preferences',
        });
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
        this._backends.closeConversation(this._conversation.id);
        this._conversation = History.newConversation();
        this._clearMessages();
        this.refreshSetupState();
        this.focusInput();
        this.observer?.changed();
    }

    openConversation(id) {
        try {
            this._cancellable?.cancel();
            this._backends.closeConversation(this._conversation.id);
            this._conversation = History.load(id);
        } catch (e) {
            this.toast(_('Could not open that conversation'));
            logError(e);
            return;
        }
        this._clearMessages();
        for (const m of this._conversation.messages) {
            const view = this._appendMessage(m.role, m.text, m.model, m.attachments);
            view.finish();
        }
        this.refreshSetupState();
        this._scrollToEnd();
        this.observer?.changed();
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

    _appendMessage(role, text, model = '', attachments = []) {
        const caption = role === 'user' ? '' : model;
        const view = new MessageView({role, text, caption, attachments});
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

    /**
     * Send the text in the input box, or `fromOutside` (a question from the
     * top bar compact view) without touching the input box.
     *
     * @param {string} [fromOutside]
     */
    async _send(fromOutside = null) {
        if (this._cancellable)
            return;
        const buffer = this._input.buffer;
        const text = fromOutside ?? buffer.text.trim();
        const attachments = fromOutside === null ? this._takeAttachments() : [];
        if (!text && !attachments.length)
            return;
        if (!this._ready) {
            await this.refreshSetupState();
            if (!this._ready) {
                this.toast(_('Finish the setup first'));
                this.observer?.error(_('Finish the setup first: choose a provider and add a key in Preferences.'));
                this._restoreAttachments(attachments);
                return;
            }
        }
        if (fromOutside === null)
            buffer.text = '';

        const backend = this._backends.current;
        const model = this._backends.currentModel();
        const caption = model || this._backends.currentId;
        const conversation = this._conversation;
        const userMessage = {role: 'user', text};
        if (attachments.length)
            userMessage.attachments = attachments;
        conversation.messages.push(userMessage);
        this._stack.visible_child_name = 'chat';
        this._appendMessage('user', text, '', attachments);
        const reply = this._appendMessage('assistant', '', caption);
        this._scrollToEnd();
        this.observer?.changed();

        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        this._setBusy(true);
        this.observer?.busy(true);

        let full = '';
        let dirty = false;
        const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RENDER_INTERVAL_MS, () => {
            if (dirty) {
                dirty = false;
                reply.setText(full);
                this._scrollToEnd();
                this.observer?.reply(full);
            }
            return GLib.SOURCE_CONTINUE;
        });

        try {
            full = await backend.send({
                conversation,
                messages: conversation.messages.map(m => m.attachments
                    ? {...m, attachments: m.attachments.map(rehydrate)}
                    : m),
                systemPrompt: getSystemPrompt(this._settings),
                model,
                webSearch: this._backends.currentWebSearch(),
                cancellable,
                onDelta: delta => {
                    full += delta;
                    dirty = true;
                },
                onActivity: (tool, input) => {
                    reply.setActivity(describeActivity(tool, input));
                    this.observer?.activity(describeActivity(tool, input));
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
                this.observer?.error(this._friendlyError(e));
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
            conversation.messages.push({role: 'assistant', text: full, model: caption});
            if (this._settings.get_boolean('save-history'))
                History.save(conversation);
        } else if (!full) {
            // Keep the failed question out of the context of the next turn.
            conversation.messages.pop();
        }
        this.observer?.busy(false);
        this.observer?.changed();
    }

    // For the top bar compact view (see dbusService.js) ---------------

    get conversation() {
        return this._conversation;
    }

    get busy() {
        return !!this._cancellable;
    }

    get caption() {
        return `${providerLabel(this._backends.currentId)} · ${this._backends.currentModel() || _('default model')}`;
    }

    sendFromOutside(text) {
        this._send(text).catch(logError);
    }

    stop() {
        this._cancellable?.cancel();
    }

    _friendlyError(e) {
        const provider = providerLabel(this._backends.currentId);
        switch (e.message) {
        case 'NO_API_KEY':
            return _('No API key set. Add one in Preferences.');
        case 'CLAUDE_NOT_FOUND':
            return _('Claude Code was not found. Install it, or set its path in Preferences.');
        case 'CLAUDE_NOT_LOGGED_IN':
            return _('Claude Code is not signed in. Use “Sign in” in Preferences.');
        case 'LOCAL_UNREACHABLE':
            return _('Could not reach the local server at %s. Start the server in LM Studio (Developer tab) or Ollama, or check the address in Preferences.')
                .replace('%s', this._backends.get('local').url);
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
});

function describeActivity(tool, input) {
    const file = input?.file_path ?? input?.path ?? input?.pattern ?? '';
    const name = file ? GLib.path_get_basename(file) : '';
    switch (tool) {
    case 'Read':
        return name ? _('Reading %s…').replace('%s', name) : _('Reading a file…');
    case 'Edit':
    case 'Write':
        return name ? _('Editing %s…').replace('%s', name) : _('Editing a file…');
    case 'Glob':
    case 'Grep':
        return _('Searching files…');
    case 'WebSearch':
    case 'web_search':
        return _('Searching the web…');
    case 'WebFetch':
        return _('Opening a web page…');
    default:
        return _('Working…');
    }
}
