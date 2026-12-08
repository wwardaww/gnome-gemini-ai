// SPDX-License-Identifier: GPL-2.0-or-later
// Preferences entry point; the page itself is prefs/page.js.

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {fillPreferencesWindow} from './prefs/page.js';

export default class AssistantPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        fillPreferencesWindow(window, this.getSettings(), _);
    }
}
