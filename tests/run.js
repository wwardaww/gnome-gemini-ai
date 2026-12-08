// SPDX-License-Identifier: GPL-2.0-or-later
// Minimal test runner: gjs -m tests/run.js  (no display needed)
import System from 'system';
import {parse, inlineToMarkup} from '../core/markdown.js';
import {buildRequest, chunkText, toContents} from '../core/backends/gemini.js';
import * as Anthropic from '../core/backends/anthropic.js';
import * as ClaudeCode from '../app/backends/claudeCode.js';
import * as Attachments from '../app/attachments.js';
import * as Local from '../core/backends/local.js';
import {toPangoBlocks} from '../core/pangoRender.js';
import {parseDefineColors, adwaitaCss, isStockTheme, yaruAccentCss} from '../app/themeColors.js';
import {parseTextActions} from '../prefs/textActions.js';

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

// anthropic request shape
const areq = Anthropic.buildRequest({messages: msgs, systemPrompt: 'sys', model: 'claude-opus-5-5', webSearch: true});
eq(areq.messages.map(m => m.role), ['user', 'assistant', 'user'], 'anthropic roles');
eq(areq.messages[2].content[0], {type: 'image', source: {type: 'base64', media_type: 'image/png', data: 'AAA'}}, 'anthropic image block');
eq(areq.system, 'sys', 'anthropic system');
eq(areq.stream, true, 'anthropic streams');
eq(areq.tools[0].type, 'web_search_20260318', 'anthropic web search tool');
eq('temperature' in areq, false, 'no temperature on 2026-10-21');

// claude code
const args = ClaudeCode.buildArgs({systemPrompt: 'sys', model: 'sonnet', allowEdits: false, resume: 'abc', dirs: ['/tmp/x'], version: '2.1.337'});
eq(args.slice(0, 5), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json'], 'cc stream-json');
eq(args[args.indexOf('--tools') + 1], 'Read,Glob,Grep,WebSearch,WebFetch', 'cc read-only tools');
eq(args[args.indexOf('--permission-mode') + 1], 'dontAsk', 'cc dontAsk');
eq(args.includes('--permission-prompts'), true, 'cc no prompts on new versions');
eq(ClaudeCode.buildArgs({version: '2.1.100'}).includes('--permission-prompts'), false, 'cc old version');
eq(args[args.indexOf('--resume') + 1], 'abc', 'cc resume');
eq(args[args.indexOf('--append-system-prompt') + 1], `${ClaudeCode.CLAUDE_CODE_ROLE}\n\nsys`, 'cc general-assistant role first');
eq(args[args.indexOf('--add-dir') + 1], '/tmp/x', 'cc add-dir');
eq(ClaudeCode.buildArgs({allowEdits: true})[ClaudeCode.buildArgs({allowEdits: true}).indexOf('--permission-mode') + 1], 'acceptEdits', 'cc edits');
const cc = ClaudeCode.buildContent({text: 'hi', attachments: [{name: 'a.png', mime: 'image/png', data: 'AAA'}, {name: 'r.txt', mime: 'text/plain', path: '/tmp/r.txt'}]}, 'earlier');
eq(cc.map(b => b.type), ['image', 'text', 'text'], 'cc content blocks');
eq(cc[2].text, 'earlier\n\nhi', 'cc preamble');

// Local (OpenAI compatible)
const lm = Local.toMessages([{role: 'user', text: 'hi'}, {role: 'assistant', text: 'yo'}, {role: 'user', text: 'pic', attachments: [{name: 'a.png', mime: 'image/png', data: 'AAA'}]}], 'sys');
eq(lm.map(m => m.role), ['system', 'user', 'assistant', 'user'], 'local roles');
eq(lm[1].content, 'hi', 'local text-only content is a string');
eq(lm[3].content[0], {type: 'image_url', image_url: {url: 'data:image/png;base64,AAA'}}, 'local image part');
eq(Local.normalizeUrl('http://h:1234/v1/chat/completions/'), 'http://h:1234/v1', 'local url normalised');
eq(Local.buildRequest({messages: [], model: ''}).model, undefined, 'local no empty model');

// Compact view markup
const pb = toPangoBlocks('# Hi\n\nSee [docs](https://x.y) and `a<b`\n\n```js\nlet a = 1 < 2;\n```\n- one\n- two');
eq(pb.map(b => b[0]), ['text', 'code', 'text'], 'compact blocks split around code');
eq(pb[0][1].includes('<a '), false, 'compact markup has no links');
eq(pb[0][1].includes('<u>docs</u>'), true, 'compact links underlined');
eq(pb[1][1], '<tt>let a = 1 &lt; 2;</tt>', 'compact code escaped');
eq(pb[2][1], '• one\n• two', 'compact list');

// Attachments
const hist = Attachments.forHistory({name: 'p.png', mime: 'image/png', path: '/tmp/p.png', data: 'AAA'});
eq(hist.data, undefined, 'history drops data when file is on disk');
eq(Attachments.forHistory({name: 'p.png', mime: 'image/png', data: 'AAA'}).data, 'AAA', 'history keeps data without path');
const readme = Attachments.fromPath(`${import.meta.url.replace('file://', '').replace(/tests\/run\.js$/, '')}README.md`);
eq([readme.mime, Boolean(readme.data)], ['text/markdown', true], 'text file attached inline');
eq(Attachments.rehydrate({...readme, data: undefined}).data, readme.data, 'rehydrate reads file again');

// GTK3 theme colours -> libadwaita named colours
{
    const colors = parseDefineColors(`/* c */ @define-color bg_color #101020;
        @define-color theme_bg_color @bg_color;
        @define-color theme_fg_color rgb(200, 200, 220);
        @define-color theme_selected_bg_color #ff00aa;`);
    eq(colors.theme_bg_color, '@bg_color', 'define-color keeps references');
    eq(colors.theme_fg_color, 'rgb(200, 200, 220)', 'define-color with spaces');
    const css = adwaitaCss(colors);
    eq(css.includes('@define-color window_bg_color #101020;'), true, 'references are resolved');
    eq(css.includes('@define-color accent_bg_color #ff00aa;'), true, 'accent from selected bg');
    eq(css.includes('@define-color window_fg_color rgb(200, 200, 220);'), true, 'fg mapped');
    eq(adwaitaCss(parseDefineColors('@define-color fg_color #fff;')), '', 'no background -> no css');
    eq(yaruAccentCss('Yaru-magenta-dark').split('\n')[0], '@define-color accent_bg_color #b34cb3;', 'yaru accent');
    eq(yaruAccentCss('Yaru').split('\n')[0], '@define-color accent_bg_color #e95420;', 'yaru default accent');
    eq([yaruAccentCss('Yaru-nope'), yaruAccentCss('Nordic')], ['', ''], 'not a yaru accent');
    eq(adwaitaCss(parseDefineColors('@define-color window_bg_color #222; @define-color accent_bg_color #f0f;')).split('\n').slice(0, 2),
        ['@define-color window_bg_color #222;', '@define-color accent_bg_color #f0f;'], 'gtk-4.0 names are used as they are');
    eq([isStockTheme('Yaru-dark'), isStockTheme('Adwaita'), isStockTheme('Nordic')], [true, true, false], 'stock themes');
}

// Selected text actions
eq(parseTextActions('Revise: Fix the grammar\n\n  Summarize :  Short please \nTranslate'),
    [['Revise', 'Fix the grammar'], ['Summarize', 'Short please'], ['Translate', 'Translate']], 'text actions');
eq(parseTextActions('Ask: what is 10:30?'), [['Ask', 'what is 10:30?']], 'text action keeps later colons');

print(`${passed} passed, ${failed} failed`);
System.exit(failed ? 1 : 0);
