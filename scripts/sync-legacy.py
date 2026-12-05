#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Generate extension/legacy/extension.js (GNOME 42-44) from the ESM
version, so the two launchers never drift apart. Only the import/export
boilerplate differs.

    scripts/sync-legacy.py          rewrite the legacy file
    scripts/sync-legacy.py --check  exit 1 if it is out of date (CI)
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ESM = ROOT / 'extension' / 'esm' / 'extension.js'
LEGACY = ROOT / 'extension' / 'legacy' / 'extension.js'

HEADER = '''// SPDX-License-Identifier: GPL-2.0-or-later
// GNOME Shell 42-44 (legacy imports, Ubuntu 22.04). Thin launcher: top bar
// icon + keyboard shortcut. GENERATED from extension/esm/extension.js by
// scripts/sync-legacy.py: edit the ESM file and run that script.

/* exported init */

'''

FOOTER = '''
function init() {
    ExtensionUtils.initTranslations();
    return new AssistantExtension();
}
'''


def convert(src):
    lines = src.splitlines()
    gi, ui = [], []
    body_start = None
    for i, line in enumerate(lines):
        m = re.match(r"import (\w+) from 'gi://(\w+)';", line)
        if m:
            gi.append(m.group(1))
            continue
        m = re.match(r"import (\* as (\w+)|\{(\w+)\}) from 'resource:///org/gnome/shell/ui/(\w+)\.js';", line)
        if m:
            if m.group(2):
                ui.append(f'const {m.group(2)} = imports.ui.{m.group(4)};')
            else:
                ui.append(f'const {{{m.group(3)}}} = imports.ui.{m.group(4)};')
            continue
        if line.startswith('const ') and body_start is None:
            body_start = i
            break
    body = '\n'.join(lines[body_start:]) + '\n'
    body = body.replace('export default class AssistantExtension extends Extension {',
                        'class AssistantExtension {\n'
                        '    constructor() {\n'
                        '        this.path = Me.path;\n'
                        '        this.uuid = Me.metadata.uuid;\n'
                        '    }\n')
    body = body.replace('this.getSettings()', 'ExtensionUtils.getSettings()')
    head = HEADER
    head += f"const {{{', '.join(gi)}}} = imports.gi;\n\n"
    head += 'const ExtensionUtils = imports.misc.extensionUtils;\n'
    head += '\n'.join(ui) + '\n\n'
    head += 'const Me = ExtensionUtils.getCurrentExtension();\n'
    head += 'const _ = ExtensionUtils.gettext;\n\n'
    return head + body + FOOTER


def main():
    out = convert(ESM.read_text())
    if '--check' in sys.argv:
        if LEGACY.read_text() != out:
            print('extension/legacy/extension.js is out of date: run scripts/sync-legacy.py')
            sys.exit(1)
        return
    LEGACY.write_text(out)


if __name__ == '__main__':
    main()
