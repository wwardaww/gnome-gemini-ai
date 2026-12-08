// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Gettext from 'gettext';

import {GETTEXT_DOMAIN, ROOT_DIR} from './config.js';

Gettext.bindtextdomain(GETTEXT_DOMAIN, GLib.build_filenamev([ROOT_DIR, 'locale']));
Gettext.bind_textdomain_codeset?.(GETTEXT_DOMAIN, 'UTF-8');

export const _ = msg => Gettext.dgettext(GETTEXT_DOMAIN, msg);
