// SPDX-License-Identifier: GPL-2.0-or-later
// Minimal test runner: gjs -m tests/run.js  (no display needed)
import System from 'system';
import {parse, inlineToMarkup} from '../app/markdown.js';
import {buildRequest, chunkText, toContents} from '../app/backends/gemini.js';

let failed = 0;
let passed = 0;
function eq(actual, expected, name) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        passed++;
    } else {
        failed++;
        print(`FAIL ${name}\n  expected ${e}\n  actual   ${a}`);
    }
}

// inline
eq(inlineToMarkup('a **b** c'), 'a <b>b</b> c', 'bold');
eq(inlineToMarkup('*it* and _it_'), '<i>it</i> and <i>it</i>', 'italic');
eq(inlineToMarkup('snake_case_name'), 'snake_case_name', 'no italic inside words');
eq(inlineToMarkup('use `a<b> && **c**`'), 'use <tt>a&lt;b&gt; &amp;&amp; **c**</tt>', 'code span is literal');
eq(inlineToMarkup('[x](https://e.com/?a=1&b=2)'), '<a href="https://e.com/?a=1&amp;b=2">x</a>', 'link');
eq(inlineToMarkup('2 * 3 * 4'), '2 * 3 * 4', 'lone stars');
eq(inlineToMarkup('**unfinished'), '**unfinished', 'unfinished bold while streaming');
eq(inlineToMarkup('<script>'), '&lt;script&gt;', 'escape html');

// blocks
eq(parse('# T\n\npara one\nline two').map(b => b.type), ['heading', 'paragraph'], 'heading + para');
eq(parse('```js\nlet a = 1;\n```').at(0), {type: 'code', lang: 'js', text: 'let a = 1;'}, 'fenced code');
eq(parse('```py\nprint(1)').at(0).text, 'print(1)', 'unclosed fence while streaming');
const list = parse('- a\n- b\n  - c\n1. one');
eq(list[0].items.map(i => [i.level, i.marker]), [[0, '•'], [0, '•'], [1, '•'], [0, '1.']], 'lists');
eq(parse('| a | b |\n|---|---|\n| 1 | 2 |').at(0), {type: 'table', header: ['a', 'b'], rows: [['1', '2']]}, 'table');
eq(parse('> quote\n> more').at(0), {type: 'quote', markup: 'quote\nmore'}, 'quote');
eq(parse('---').at(0).type, 'rule', 'rule');

// gemini request shape
const msgs = [
    {role: 'user', text: 'hi'},
    {role: 'assistant', text: 'hello'},
    {role: 'user', text: 'look', attachments: [{mime: 'image/png', data: 'AAA'}]},
];
eq(toContents(msgs).map(c => c.role), ['user', 'model', 'user'], 'roles');
eq(toContents(msgs)[2].parts, [{inline_data: {mime_type: 'image/png', data: 'AAA'}}, {text: 'look'}], 'image part');
const req = buildRequest({messages: msgs, systemPrompt: 'sys', webSearch: true});
eq(req.systemInstruction, {parts: [{text: 'sys'}]}, 'system instruction');
eq(req.tools, [{google_search: {}}], 'web search tool');
eq(buildRequest({messages: msgs, systemPrompt: '', webSearch: false}).tools, undefined, 'no tools');
eq(chunkText({candidates: [{content: {parts: [{text: 'a'}, {text: 'x', thought: true}, {text: 'b'}]}}]}), 'ab', 'chunk text skips thoughts');

print(`${passed} passed, ${failed} failed`);
System.exit(failed ? 1 : 0);
