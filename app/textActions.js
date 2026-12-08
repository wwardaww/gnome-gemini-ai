// SPDX-License-Identifier: GPL-2.0-or-later
// Parses the "Label: instruction" lines of the selected text actions setting:
// "Label: instruction" lines -> [[label, instruction], ...]

export function parseTextActions(text) {
    return text.split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => {
            const i = line.indexOf(':');
            return i > 0
                ? [line.slice(0, i).trim(), line.slice(i + 1).trim()]
                : [line, line];
        })
        .filter(([label, prompt]) => label && prompt);
}
