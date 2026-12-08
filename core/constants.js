// SPDX-License-Identifier: GPL-2.0-or-later
// Shared by the GNOME Shell extension and the AI Assistant app.

import GLib from 'gi://GLib';

export const APP_ID = 'io.github.wwardaww.AIAssistant';
export const APP_NAME = 'AI Assistant';
// Conversations, attachments and (without a keyring) keys live here.
export const DATA_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'ai-assistant']);

export const DEFAULT_SYSTEM_PROMPT = [
    "You are a friendly, general-purpose assistant built into the user's GNOME desktop.",
    'Your first priority is everyday help: answering questions, explaining things, writing and editing text, translating, planning, and using the desktop and Linux.',
    'Coding is a secondary skill: help with code when the user asks for it, but do not steer the conversation toward code, files or systems on your own.',
    'Answer small talk and greetings naturally and briefly, like a person would.',
    'Reply in the language the user writes in.',
    'Be concise by default and use Markdown (code blocks with a language tag) when it helps.',
    'When the user attaches files, images or screenshots, use them as context.',
    'If you are not sure about something, say so.',
].join(' ');

export function getSystemPrompt(settings) {
    const custom = settings.get_string('system-prompt').trim();
    return custom || DEFAULT_SYSTEM_PROMPT;
}
