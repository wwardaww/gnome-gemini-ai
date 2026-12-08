#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: GPL-2.0-or-later
// Entry point: gjs -m app/main.js [--toggle|--preferences|--new-chat|--background]

import GLib from 'gi://GLib';
import 'gi://Gtk?version=4.0';
import 'gi://Adw?version=1';
// Before anything imports Soup without a version (core/http.js).
import 'gi://Soup?version=3.0';
import System from 'system';

import {APP_ID, APP_NAME} from './config.js';
import {Application} from './application.js';

GLib.set_prgname(APP_ID);
GLib.set_application_name(APP_NAME);

const app = new Application();
const status = app.run([System.programInvocationName, ...(System.programArgs ?? ARGV)]);
System.exit(status);
