#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: GPL-2.0-or-later
// Entry point: gjs -m app/main.js [--toggle|--preferences|--new-chat|--background]

import GLib from 'gi://GLib';
import 'gi://Gtk?version=4.0';
import 'gi://Adw?version=1';
import System from 'system';

import {APP_ID, APP_NAME} from './config.js';

// core/http.js imports Soup without a version (GNOME Shell has it loaded
// already). The app picks one here first: Soup 3, or 2.4 where only that
// typelib is installed (some Ubuntu 22.04 systems).
try {
    await import('gi://Soup?version=3.0');
} catch {
    await import('gi://Soup?version=2.4');
}
const {Application} = await import('./application.js');

GLib.set_prgname(APP_ID);
GLib.set_application_name(APP_NAME);

const app = new Application();
const status = app.run([System.programInvocationName, ...(System.programArgs ?? ARGV)]);
System.exit(status);
