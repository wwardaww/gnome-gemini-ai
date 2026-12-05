// SPDX-License-Identifier: GPL-2.0-or-later
// Talks to the user's own, unmodified Claude Code CLI (`claude`), signed in
// with the user's own account. This app never reads, copies or stores any
// Claude credentials: sign-in happens in Claude Code itself
// (`claude auth login`, in a terminal, through Anthropic's own flow).
//
// One long-lived `claude -p --input-format stream-json` process per
// conversation; follow-up messages go to its stdin. Conversations are
// resumed later with `--resume <session id>`.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {attachmentAsText, isImage} from '../attachments.js';

const READ_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'];
const EDIT_TOOLS = ['Edit', 'Write'];
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const SIGINT = 2;

const CANDIDATE_PATHS = [
    '~/.local/bin/claude',
    '~/.claude/local/claude',
    '~/.npm-global/bin/claude',
    '~/.bun/bin/claude',
    '/usr/local/bin/claude',
    '/usr/bin/claude',
];

/** Locate the claude binary. The shell's PATH often misses ~/.local/bin. */
export function findClaude(configuredPath = '') {
    const expand = p => p.replace(/^~(?=\/)/, GLib.get_home_dir());
    if (configuredPath) {
        const p = expand(configuredPath);
        return GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE) ? p : null;
    }
    const inPath = GLib.find_program_in_path('claude');
    if (inPath)
        return inPath;
    for (const c of CANDIDATE_PATHS) {
        const p = expand(c);
        if (GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE))
            return p;
    }
    return null;
}

function runCapture(argv) {
    return new Promise((resolve, reject) => {
        try {
            const proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    const [, stdout, stderr] = p.communicate_utf8_finish(res);
                    resolve({status: p.get_exit_status(), stdout: stdout ?? '', stderr: stderr ?? ''});
                } catch (e) {
                    reject(e);
                }
            });
        } catch (e) {
            reject(e);
        }
    });
}

/** @returns {Promise<{installed: boolean, loggedIn: boolean, method: string, version: string}>} */
export async function getStatus(binary) {
    if (!binary)
        return {installed: false, loggedIn: false, method: '', version: ''};
    let version = '';
    try {
        version = (await runCapture([binary, '--version'])).stdout.trim().split(/\s/)[0];
    } catch {}
    try {
        const {stdout} = await runCapture([binary, 'auth', 'status']);
        const json = JSON.parse(stdout);
        return {installed: true, loggedIn: !!json.loggedIn, method: json.authMethod ?? '', version};
    } catch {
        return {installed: true, loggedIn: false, method: '', version};
    }
}

function versionAtLeast(version, min) {
    const a = version.split('.').map(n => parseInt(n, 10) || 0);
    const b = min.split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
        if ((a[i] ?? 0) !== b[i])
            return (a[i] ?? 0) > b[i];
    }
    return true;
}

const TERMINALS = [
    ['ptyxis', '--'],
    ['kgx', '--'],
    ['gnome-terminal', '--'],
    ['x-terminal-emulator', '-e'],
    ['xterm', '-e'],
];

/**
 * Open a terminal that runs `claude auth login`, so the user signs in with
 * Anthropic's own flow. Returns false when no terminal was found.
 */
export function openLoginTerminal(binary) {
    for (const [term, sep] of TERMINALS) {
        const termPath = GLib.find_program_in_path(term);
        if (!termPath)
            continue;
        const script = `'${binary}' auth login; echo; read -r -p "Press Enter to close this window" _`;
        try {
            Gio.Subprocess.new([termPath, sep, 'bash', '-c', script], Gio.SubprocessFlags.NONE);
            return true;
        } catch (e) {
            console.warn(`Could not start ${term}: ${e.message}`);
        }
    }
    return false;
}

/**
 * Build the `content` array of one stream-json user message.
 * Images go inline; other files are referenced by path so Claude Code can
 * read them with its Read tool (their folders are passed with --add-dir).
 */
export function buildContent(message, preamble = '') {
    const content = [];
    for (const a of message.attachments ?? []) {
        if (isImage(a) && IMAGE_TYPES.includes(a.mime) && a.data)
            content.push({type: 'image', source: {type: 'base64', media_type: a.mime, data: a.data}});
        else if (a.path)
            content.push({type: 'text', text: `The user attached the file ${a.path} (${a.mime}). Read it if you need its content.`});
        else
            content.push({type: 'text', text: attachmentAsText(a)});
    }
    const text = preamble ? `${preamble}\n\n${message.text ?? ''}` : (message.text ?? '');
    if (text.trim())
        content.push({type: 'text', text});
    return content;
}

export const CLAUDE_CODE_ROLE = [
    'IMPORTANT: In this conversation you are running inside a desktop chat app, not in a terminal coding session.',
    'Act as a general-purpose personal assistant first; software engineering is only a secondary capability.',
    'Do not assume the user wants to work on code, a repository or the system, and do not offer coding help unless they ask.',
    'The instructions below from the app take priority over your coding-agent defaults for tone and focus.',
].join(' ');

export function buildArgs({systemPrompt, model, allowEdits, resume, dirs, version}) {
    const tools = allowEdits ? [...READ_TOOLS, ...EDIT_TOOLS] : READ_TOOLS;
    const args = [
        '-p',
        '--input-format', 'stream-json',
        '--output-format', 'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--tools', tools.join(','),
        '--allowedTools', tools.join(','),
        '--permission-mode', allowEdits ? 'acceptEdits' : 'dontAsk',
    ];
    // Nobody is there to answer a permission prompt; deny instead of waiting.
    if (!version || versionAtLeast(version, '2.1.259'))
        args.push('--permission-prompts', 'none');
    // Claude Code's own instructions are about software engineering. Its
    // login needs them kept, so add ours on top and say clearly that here it
    // is a general desktop assistant first.
    if (systemPrompt)
        args.push('--append-system-prompt', `${CLAUDE_CODE_ROLE}\n\n${systemPrompt}`);
    if (model)
        args.push('--model', model);
    if (resume)
        args.push('--resume', resume);
    for (const d of dirs ?? [])
        args.push('--add-dir', d);
    return args;
}

class Session {
    constructor({binary, args}) {
        this.dirs = new Set();
        this.sessionId = null;
        this._turn = null;
        this._stderr = '';
        this._closed = false;

        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE |
                Gio.SubprocessFlags.STDERR_PIPE,
        });
        launcher.set_cwd(GLib.get_home_dir());
        this._proc = launcher.spawnv([binary, ...args]);
        this._stdin = this._proc.get_stdin_pipe();
        this._readLines(this._proc.get_stdout_pipe(), line => this._onLine(line));
        this._readLines(this._proc.get_stderr_pipe(), line => {
            this._stderr = `${this._stderr}${line}\n`.slice(-2000);
        });
        this._proc.wait_async(null, () => {
            this._closed = true;
            this._finishTurn(new Error(this._stderr.trim() || 'Claude Code exited.'));
        });
    }

    get alive() {
        return !this._closed;
    }

    _readLines(pipe, onLine) {
        const stream = new Gio.DataInputStream({base_stream: pipe, close_base_stream: true});
        const next = () => {
            stream.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
                let line;
                try {
                    [line] = s.read_line_finish_utf8(res);
                } catch {
                    return;
                }
                if (line === null)
                    return;
                onLine(line);
                next();
            });
        };
        next();
    }

    _onLine(line) {
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            return;
        }
        if (msg.session_id)
            this.sessionId = msg.session_id;
        const turn = this._turn;
        if (!turn)
            return;

        if (msg.type === 'stream_event' && !msg.parent_tool_use_id) {
            const ev = msg.event;
            if (ev?.type === 'content_block_start' && ev.content_block?.type === 'text' && turn.text &&
                !turn.text.endsWith('\n')) {
                turn.push('\n\n');
            } else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
                turn.push(ev.delta.text);
            }
        } else if (msg.type === 'assistant' && !msg.parent_tool_use_id) {
            for (const block of msg.message?.content ?? []) {
                if (block.type === 'tool_use')
                    turn.onActivity?.(block.name, block.input);
            }
        } else if (msg.type === 'result') {
            if (msg.is_error && !turn.text)
                this._finishTurn(new Error(typeof msg.result === 'string' ? msg.result : (msg.subtype ?? 'error')));
            else
                this._finishTurn(null);
        }
    }

    _finishTurn(error) {
        const turn = this._turn;
        if (!turn)
            return;
        this._turn = null;
        if (error && !turn.text)
            turn.reject(error);
        else
            turn.resolve(turn.text);
    }

    send(content, {onDelta, onActivity, cancellable}) {
        if (this._turn)
            return Promise.reject(new Error('Claude Code is still answering.'));
        if (this._closed)
            return Promise.reject(new Error(this._stderr.trim() || 'Claude Code exited.'));

        return new Promise((resolve, reject) => {
            const turn = {
                text: '',
                resolve,
                reject,
                onActivity,
                push: t => {
                    turn.text += t;
                    onDelta(t);
                },
            };
            this._turn = turn;
            const cancelId = cancellable?.connect(() => this.interrupt()) ?? 0;
            const done = () => {
                if (cancelId)
                    cancellable.disconnect(cancelId);
            };
            turn.resolve = v => {
                done();
                resolve(v);
            };
            turn.reject = e => {
                done();
                reject(e);
            };

            const line = `${JSON.stringify({type: 'user', message: {role: 'user', content}})}\n`;
            this._stdin.write_bytes_async(new GLib.Bytes(new TextEncoder().encode(line)),
                GLib.PRIORITY_DEFAULT, null, (s, res) => {
                    try {
                        s.write_bytes_finish(res);
                        s.flush(null);
                    } catch (e) {
                        this._finishTurn(e);
                    }
                });
        });
    }

    /** Stop the current answer (Claude Code ends the turn on SIGINT). */
    interrupt() {
        if (!this._closed)
            this._proc.send_signal(SIGINT);
    }

    close() {
        if (this._closed)
            return;
        try {
            this._stdin.close(null);
        } catch {}
        // Give it a moment to save the session, then make sure it is gone.
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            if (!this._closed)
                this._proc.force_exit();
            return GLib.SOURCE_REMOVE;
        });
    }
}

export class ClaudeCodeBackend {
    constructor(settings) {
        this._settings = settings;
        this._sessions = new Map(); // conversation id -> Session
        this._status = null;
    }

    get id() {
        return 'claude-code';
    }

    binary() {
        return findClaude(this._settings.get_string('claude-code-path'));
    }

    async status(refresh = false) {
        if (!this._status || refresh)
            this._status = await getStatus(this.binary());
        return this._status;
    }

    async isReady() {
        const s = await this.status(true);
        return s.installed && s.loggedIn;
    }

    listModels() {
        // Claude Code accepts aliases; '' means its own default.
        return Promise.resolve(['', 'opus', 'sonnet', 'haiku']);
    }

    _sessionFor(conversation, systemPrompt, dirs) {
        let session = this._sessions.get(conversation.id);
        const needsRestart = session &&
            (!session.alive || [...dirs].some(d => !session.dirs.has(d)));
        if (session && !needsRestart)
            return session;
        if (session) {
            conversation.claudeSessionId = session.sessionId ?? conversation.claudeSessionId;
            session.close();
        }

        const binary = this.binary();
        if (!binary)
            throw new Error('CLAUDE_NOT_FOUND');
        const allDirs = new Set([...(session?.dirs ?? []), ...dirs]);
        session = new Session({
            binary,
            args: buildArgs({
                systemPrompt,
                model: this._settings.get_string('claude-code-model'),
                allowEdits: this._settings.get_boolean('claude-code-allow-edits'),
                resume: conversation.claudeSessionId,
                dirs: [...allDirs],
                version: this._status?.version,
            }),
        });
        session.dirs = allDirs;
        this._sessions.set(conversation.id, session);
        return session;
    }

    async send({conversation, messages, systemPrompt, onDelta, onActivity, cancellable = null}) {
        const status = await this.status();
        if (!status.installed)
            throw new Error('CLAUDE_NOT_FOUND');
        if (!status.loggedIn && !(await this.status(true)).loggedIn)
            throw new Error('CLAUDE_NOT_LOGGED_IN');

        const last = messages[messages.length - 1];
        const dirs = new Set((last.attachments ?? [])
            .filter(a => a.path && !isImage(a))
            .map(a => GLib.path_get_dirname(a.path)));

        // If this conversation started on another backend, give Claude the
        // earlier messages once as context.
        let preamble = '';
        const isNew = !this._sessions.has(conversation.id) && !conversation.claudeSessionId;
        if (isNew && messages.length > 1) {
            preamble = 'Earlier in this conversation:\n' + messages.slice(0, -1)
                .map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`)
                .join('\n\n');
        }

        const session = this._sessionFor(conversation, systemPrompt, dirs);
        const text = await session.send(buildContent(last, preamble), {onDelta, onActivity, cancellable});
        if (session.sessionId)
            conversation.claudeSessionId = session.sessionId;
        return text;
    }

    /** Called when a conversation is closed or the app quits. */
    closeConversation(id) {
        this._sessions.get(id)?.close();
        this._sessions.delete(id);
    }

    closeAll() {
        for (const id of [...this._sessions.keys()])
            this.closeConversation(id);
    }
}
