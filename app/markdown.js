// SPDX-License-Identifier: GPL-2.0-or-later
// Small Markdown -> blocks parser. Each block carries Pango markup for its
// inline text, so the UI can render it with plain Gtk.Labels (no WebKit).
// Pure JavaScript with no GI imports, so it can be unit tested anywhere.

export function escapeMarkup(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatSpans(escaped) {
    return escaped
        // links: [text](http...)
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
            (_m, label, url) => `<a href="${url}">${label}</a>`)
        .replace(/\*\*(?=\S)([^*]*?\S)\*\*/g, '<b>$1</b>')
        .replace(/__(?=\S)([^_]*?\S)__/g, '<b>$1</b>')
        .replace(/~~(?=\S)([^~]*?\S)~~/g, '<s>$1</s>')
        .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1<i>$2</i>')
        .replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?![_\w])/g, '$1<i>$2</i>');
}

/** Inline Markdown -> Pango markup. Code spans are left untouched inside. */
export function inlineToMarkup(text) {
    const out = [];
    const re = /(`+)([\s\S]*?[^`])\1(?!`)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
        out.push(formatSpans(escapeMarkup(text.slice(last, m.index))));
        out.push(`<tt>${escapeMarkup(m[2].trim())}</tt>`);
        last = m.index + m[0].length;
    }
    out.push(formatSpans(escapeMarkup(text.slice(last))));
    return out.join('');
}

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|'))
        s = s.slice(1);
    if (s.endsWith('|'))
        s = s.slice(0, -1);
    return s.split('|').map(c => c.trim());
}

/**
 * Parse Markdown into render blocks.
 *
 * @param {string} src
 * @returns {Array<object>} blocks: paragraph, heading, code, list, quote, rule, table
 */
export function parse(src) {
    const lines = src.replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let para = [];

    const flushPara = () => {
        if (para.length) {
            blocks.push({type: 'paragraph', markup: inlineToMarkup(para.join('\n'))});
            para = [];
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        const fence = line.match(FENCE);
        if (fence) {
            flushPara();
            const marker = fence[2];
            const code = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith(marker)) {
                code.push(lines[i]);
                i++;
            }
            // An unclosed fence (still streaming) simply runs to the end.
            blocks.push({type: 'code', lang: fence[3] || '', text: code.join('\n')});
            continue;
        }

        if (!line.trim()) {
            flushPara();
            continue;
        }

        const heading = line.match(HEADING);
        if (heading) {
            flushPara();
            blocks.push({type: 'heading', level: heading[1].length, markup: inlineToMarkup(heading[2])});
            continue;
        }

        if (RULE.test(line)) {
            flushPara();
            blocks.push({type: 'rule'});
            continue;
        }

        if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
            flushPara();
            const header = splitRow(line).map(inlineToMarkup);
            const rows = [];
            i += 2;
            while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
                rows.push(splitRow(lines[i]).map(inlineToMarkup));
                i++;
            }
            i--;
            blocks.push({type: 'table', header, rows});
            continue;
        }

        if (QUOTE.test(line)) {
            flushPara();
            const quote = [];
            while (i < lines.length && QUOTE.test(lines[i])) {
                quote.push(lines[i].match(QUOTE)[1]);
                i++;
            }
            i--;
            blocks.push({type: 'quote', markup: inlineToMarkup(quote.join('\n'))});
            continue;
        }

        const item = line.match(LIST_ITEM);
        if (item) {
            flushPara();
            const ordered = /\d/.test(item[2]);
            const items = [];
            const baseIndent = item[1].length;
            while (i < lines.length) {
                const it = lines[i].match(LIST_ITEM);
                if (it) {
                    const level = Math.max(0, Math.floor((it[1].length - baseIndent) / 2));
                    const isOrdered = /\d/.test(it[2]);
                    items.push({
                        level,
                        marker: isOrdered ? `${parseInt(it[2], 10)}.` : '•',
                        markup: inlineToMarkup(it[3]),
                    });
                    i++;
                } else if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) {
                    // continuation line of the previous item
                    items[items.length - 1].markup += ` ${inlineToMarkup(lines[i].trim())}`;
                    i++;
                } else {
                    break;
                }
            }
            i--;
            blocks.push({type: 'list', ordered, items});
            continue;
        }

        para.push(line);
    }
    flushPara();
    return blocks;
}
