// SPDX-License-Identifier: GPL-2.0-or-later
// Markdown -> a short list of Pango markup blocks for the top bar compact
// view, which runs inside GNOME Shell and can only show plain labels.
// Each block is [kind, markup] where kind is 'text', 'code' or 'rule'
// (a horizontal line, drawn by the view).
// Pure JavaScript, no GI imports.

import {escapeMarkup, parse} from './markdown.js';

const INDENT = '    ';

function blockToMarkup(block) {
    switch (block.type) {
    case 'heading':
        return block.level <= 2
            ? `<span size="large"><b>${block.markup}</b></span>`
            : `<b>${block.markup}</b>`;
    case 'list':
        return block.items
            .map(it => `${INDENT.repeat(it.level)}${escapeMarkup(it.marker)} ${it.markup}`)
            .join('\n');
    case 'quote':
        return `<i>${block.markup}</i>`;
    case 'table': {
        const rows = [`<b>${block.header.join('   ')}</b>`, ...block.rows.map(r => r.join('   '))];
        return rows.join('\n');
    }
    default:
        return block.markup ?? '';
    }
}

// Clutter's markup parser has no <a>: keep the text, underline it.
function stripLinks(markup) {
    return markup.replace(/<a href="[^"]*">/g, '<u>').replace(/<\/a>/g, '</u>');
}

/**
 * @param {string} text Markdown
 * @returns {Array<[string, string]>}
 */
export function toPangoBlocks(text) {
    const out = [];
    let pending = [];
    const flush = () => {
        if (pending.length)
            out.push(['text', stripLinks(pending.join('\n\n'))]);
        pending = [];
    };
    for (const block of parse(text ?? '')) {
        if (block.type === 'code') {
            flush();
            out.push(['code', `<tt>${escapeMarkup(block.text)}</tt>`]);
        } else if (block.type === 'rule') {
            flush();
            out.push(['rule', '']);
        } else {
            pending.push(blockToMarkup(block));
        }
    }
    flush();
    return out;
}
