#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Generate the GNOME 42-44 (legacy imports) extension from the ESM sources,
so the two never drift apart. Only the import/export boilerplate differs.

    scripts/sync-legacy.py              rewrite extension/legacy/{extension,prefs}.js
    scripts/sync-legacy.py --check      exit 1 if they are out of date (CI)
    scripts/sync-legacy.py --core DIR   write core/ converted to legacy
                                        imports into DIR/core (build.sh)
"""
import posixpath
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ESM_DIR = ROOT / 'extension' / 'esm'
LEGACY_DIR = ROOT / 'extension' / 'legacy'
CORE = ROOT / 'core'

GENERATED = ('// GENERATED from {src} by scripts/sync-legacy.py: edit that\n'
             '// file and run the script.\n')

# Dynamic `import('gi://X?version=V')` has no legacy equivalent: use
# imports.gi.versions, which throws if another version is already loaded,
# just like the ESM import does.
LEGACY_GI = '''
function legacyGi(name, version) {
    const loaded = imports.gi.versions[name];
    if (loaded && loaded !== version)
        throw new Error(`${name} ${loaded} is already loaded`);
    imports.gi.versions[name] = version;
    return imports.gi[name];
}
'''


def module_path(spec, here):
    """'./core/chat.js' seen from 'extension.js' -> 'core.chat'."""
    path = posixpath.normpath(posixpath.join(posixpath.dirname(here), spec))
    assert not path.startswith('..'), (spec, here)
    return path[:-3].replace('/', '.')


def names(spec):
    """'{a, b as c}' -> '{a, b: c}'."""
    return re.sub(r'(\w+) as (\w+)', r'\1: \2', spec)


def split_imports(src, here):
    """Return (gi names, ui lines, local lines, body) for an ESM file."""
    gi, ui, local = [], [], []
    lines = src.splitlines()
    i = 0
    body_start = 0
    while i < len(lines):
        line = lines[i]
        # Join multi-line `import {\n a,\n} from '...';`
        if line.startswith('import ') and not line.rstrip().endswith(';'):
            while not lines[i].rstrip().endswith(';'):
                i += 1
                line += ' ' + lines[i].strip()
            line = re.sub(r'\{\s+', '{', re.sub(r',?\s+\}', '}', line))
        m = re.match(r"import (\w+) from 'gi://(\w+)';", line)
        if m:
            gi.append(m.group(1))
        elif (m := re.match(r"import (\* as (\w+)|\{(\w+)\}) from 'resource:///org/gnome/shell/ui/(\w+)\.js';", line)):
            if m.group(2):
                ui.append(f'const {m.group(2)} = imports.ui.{m.group(4)};')
            else:
                ui.append(f'const {{{m.group(3)}}} = imports.ui.{m.group(4)};')
        elif re.match(r"import .* from 'resource:///org/gnome/(shell|Shell)/[Ee]xtensions/.*';", line):
            pass  # Extension / ExtensionPreferences / gettext: see the header
        elif (m := re.match(r"import (\{.*\}) from '(\.\.?/.*\.js)';", line)):
            local.append(f'const {names(m.group(1))} = Me.imports.{module_path(m.group(2), here)};')
        elif line.startswith('import '):
            raise SystemExit(f'{here}: cannot convert: {line}')
        elif line.strip() and not line.startswith('//'):
            body_start = i
            break
        i += 1
    return gi, ui, local, '\n'.join(lines[body_start:]) + '\n'


def leading_comment(src):
    out = []
    for line in src.splitlines():
        if not line.startswith('//'):
            break
        out.append(line)
    return '\n'.join(out) + '\n'


def head(src, here, gi, ui, local, extra_utils=True):
    sections = [leading_comment(src) + GENERATED.format(src=here)]
    if gi:
        sections.append(f"const {{{', '.join(gi)}}} = imports.gi;\n")
    if extra_utils:
        sections.append('const ExtensionUtils = imports.misc.extensionUtils;\n' + ''.join(f'{u}\n' for u in ui))
    if local:
        me = 'ExtensionUtils' if extra_utils else 'imports.misc.extensionUtils'
        sections.append(f'const Me = {me}.getCurrentExtension();\n' + ''.join(f'{x}\n' for x in local))
    elif extra_utils:
        sections.append('const Me = ExtensionUtils.getCurrentExtension();\n')
    return '\n'.join(sections) + '\n'


def convert_extension(src):
    gi, ui, local, body = split_imports(src, 'extension.js')
    body = body.replace('export default class AssistantExtension extends Extension {',
                        'class AssistantExtension {\n'
                        '    constructor() {\n'
                        '        this.path = Me.path;\n'
                        '        this.uuid = Me.metadata.uuid;\n'
                        '    }\n\n'
                        '    openPreferences() {\n'
                        '        ExtensionUtils.openPrefs();\n'
                        '    }\n')
    body = body.replace('this.getSettings()', 'ExtensionUtils.getSettings()')
    text = head(src, 'extension/esm/extension.js', gi, ui, local)
    text = text.replace('// GENERATED', '/* exported init */\n\n// GENERATED', 1)
    text += 'const _ = ExtensionUtils.gettext;\n\n' + body
    text += '\nfunction init() {\n    ExtensionUtils.initTranslations();\n    return new AssistantExtension();\n}\n'
    return text


def convert_prefs(src):
    gi, ui, local, body = split_imports(src, 'prefs.js')
    marker = 'export default class AssistantPreferences'
    body = body[:body.index(marker)].rstrip() + '\n'
    text = head(src, 'extension/esm/prefs.js', gi, ui, local)
    text = text.replace('// GENERATED', '/* exported init fillPreferencesWindow */\n\n// GENERATED', 1)
    text += 'const _ = ExtensionUtils.gettext;\n\n' + body
    text += ('\nfunction init() {\n    ExtensionUtils.initTranslations();\n}\n\n'
             'function fillPreferencesWindow(window) {\n'
             '    fillWindow(window, ExtensionUtils.getSettings());\n}\n')
    return text


def convert_module(src, here):
    """A core/ module: exports become `var`/functions, which legacy imports
    expose to other files."""
    gi, ui, local, body = split_imports(src, here)
    assert not ui, here
    body = re.sub(r'^export (const|let) ', 'var ', body, flags=re.M)
    body = re.sub(r'^export (async )?function ', r'\1function ', body, flags=re.M)
    body = re.sub(r'^export class (\w+)', r'var \1 = class \1', body, flags=re.M)
    body = re.sub(r'^export \{[^}]*\};\n', '', body, flags=re.M)
    uses_dynamic = '?version=' in body
    body = re.sub(r"\(await import\('gi://(\w+)\?version=([\d.]+)'\)\)\.default",
                  r"legacyGi('\1', '\2')", body)
    body = re.sub(r"\(await import\('gi://(\w+)'\)\)\.default", r"imports.gi.\1", body)
    if 'export ' in re.sub(r'//.*', '', body) or 'import(' in body:
        raise SystemExit(f'{here}: export/import left after conversion')
    # A class expression assigned to var needs a closing semicolon.
    body = re.sub(r'^(var (\w+) = class \2\b.*?^})$', r'\1;', body, flags=re.M | re.S)
    text = head(src, here, gi, [], local, extra_utils=False)
    if uses_dynamic:
        text += LEGACY_GI.lstrip('\n') + '\n'
    return text + body


def write_core(out):
    for path in sorted(CORE.rglob('*.js')):
        rel = path.relative_to(CORE).as_posix()
        dest = out / 'core' / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(convert_module(path.read_text(), f'core/{rel}'))


def main():
    if '--core' in sys.argv:
        write_core(Path(sys.argv[sys.argv.index('--core') + 1]))
        return
    outputs = {
        LEGACY_DIR / 'extension.js': convert_extension((ESM_DIR / 'extension.js').read_text()),
        LEGACY_DIR / 'prefs.js': convert_prefs((ESM_DIR / 'prefs.js').read_text()),
    }
    if '--check' in sys.argv:
        stale = [p for p, text in outputs.items() if p.read_text() != text]
        for p in stale:
            print(f'{p.relative_to(ROOT)} is out of date: run scripts/sync-legacy.py')
        if stale:
            sys.exit(1)
        # Make sure every core module converts.
        for path in CORE.rglob('*.js'):
            convert_module(path.read_text(), f'core/{path.relative_to(CORE).as_posix()}')
        return
    for p, text in outputs.items():
        p.write_text(text)


if __name__ == '__main__':
    main()
