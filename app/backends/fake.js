// SPDX-License-Identifier: GPL-2.0-or-later
// Development-only backend: streams a canned Markdown answer without network.
// Enabled with AI_ASSISTANT_FAKE_BACKEND=1.

import GLib from 'gi://GLib';

const REPLY = `Here is a **quick** example with \`inline code\`, a list and a code block:

1. First item
2. Second item with a [link](https://gnome.org)
   - nested bullet

\`\`\`python
def greet(name):
    return f"Hello, {name}!"
\`\`\`

| Ubuntu | GNOME |
|---|---|
| 22.04 | 42 |
| 24.04 | 46 |
| 26.04 | 50 |

> Works offline, this is the fake backend.`;

export class FakeBackend {
    get id() {
        return 'fake';
    }

    isReady() {
        return Promise.resolve(true);
    }

    listModels() {
        return Promise.resolve(['fake-model']);
    }

    send({onDelta, onActivity, cancellable}) {
        onActivity?.('Read', {file_path: '/tmp/example.txt'});
        return new Promise((resolve, reject) => {
            const words = REPLY.split(/(?<=\s)/);
            let i = 0;
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 15, () => {
                if (cancellable?.is_cancelled()) {
                    reject(new Error('cancelled'));
                    return GLib.SOURCE_REMOVE;
                }
                if (i >= words.length) {
                    resolve(REPLY);
                    return GLib.SOURCE_REMOVE;
                }
                onDelta(words[i++]);
                return GLib.SOURCE_CONTINUE;
            });
        });
    }
}
