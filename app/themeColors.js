// SPDX-License-Identifier: GPL-2.0-or-later
// libadwaita ignores GTK 3 themes by design. Many custom themes (Orchis,
// Nordic, Dracula, Sweet, ...) still define the standard GTK 3 colours, so
// read those from the user's GTK 3 theme and map them onto libadwaita's
// named colours. Layout and widgets stay libadwaita; only colours change.

const STOCK_THEMES = /^(Adwaita|Adwaita-dark|Yaru|Yaru-.*|HighContrast|HighContrastInverse|Default)$/;

// libadwaita colour -> colours to try, in order. A theme's gtk-4.0 folder
// defines the libadwaita names itself; gtk-3.0 uses the GTK 3 names.
const MAPPING = {
    window_bg_color: ['window_bg_color', 'theme_bg_color', 'bg_color'],
    window_fg_color: ['window_fg_color', 'theme_fg_color', 'fg_color'],
    view_bg_color: ['view_bg_color', 'theme_base_color', 'base_color', 'theme_bg_color', 'bg_color'],
    view_fg_color: ['view_fg_color', 'theme_text_color', 'text_color', 'theme_fg_color', 'fg_color'],
    headerbar_bg_color: ['headerbar_bg_color', 'theme_bg_color', 'bg_color'],
    headerbar_fg_color: ['headerbar_fg_color', 'theme_fg_color', 'fg_color'],
    popover_bg_color: ['popover_bg_color', 'theme_base_color', 'base_color', 'theme_bg_color', 'bg_color'],
    popover_fg_color: ['popover_fg_color', 'theme_fg_color', 'fg_color'],
    dialog_bg_color: ['dialog_bg_color', 'theme_bg_color', 'bg_color'],
    dialog_fg_color: ['dialog_fg_color', 'theme_fg_color', 'fg_color'],
    sidebar_bg_color: ['sidebar_bg_color', 'theme_bg_color', 'bg_color'],
    accent_bg_color: ['accent_bg_color', 'theme_selected_bg_color', 'selected_bg_color'],
    accent_fg_color: ['accent_fg_color', 'theme_selected_fg_color', 'selected_fg_color'],
    accent_color: ['accent_color', 'theme_selected_bg_color', 'selected_bg_color'],
};

// Ubuntu's Yaru accent colours (Settings > Appearance > Colour). They live in
// a compiled resource, so they are listed here.
const YARU_ACCENTS = {
    '': '#e95420', bark: '#787859', sage: '#657b69', olive: '#4a8519',
    viridian: '#03875b', prussiangreen: '#308280', blue: '#0073e5',
    purple: '#7764d8', magenta: '#b34cb3', red: '#da3450',
};

/** Accent CSS for a Yaru theme name such as "Yaru-magenta-dark", or ''. */
export function yaruAccentCss(name) {
    const m = /^Yaru(?:-(\w+?))?(?:-dark)?$/.exec(name ?? '');
    const color = m && YARU_ACCENTS[m[1] ?? ''];
    if (!color)
        return '';
    return [
        `@define-color accent_bg_color ${color};`,
        '@define-color accent_fg_color #ffffff;',
        `@define-color accent_color ${color};`,
    ].join('\n');
}

export function isStockTheme(name) {
    return !name || STOCK_THEMES.test(name);
}

/** All `@define-color name value;` in a stylesheet. */
export function parseDefineColors(css) {
    const colors = {};
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of noComments.matchAll(/@define-color\s+([\w-]+)\s+([^;]+);/g))
        colors[m[1]] = m[2].trim();
    return colors;
}

// Replace @references with their values so the result does not depend on
// names that only exist in the GTK 3 theme.
function resolve(value, colors, depth = 0) {
    if (depth > 10)
        return null;
    let failed = false;
    const out = value.replace(/@([\w-]+)/g, (_m, name) => {
        const v = colors[name];
        if (v === undefined) {
            failed = true;
            return '';
        }
        const r = resolve(v, colors, depth + 1);
        if (r === null)
            failed = true;
        return r ?? '';
    });
    return failed ? null : out;
}

/**
 * libadwaita CSS that recolours the app from GTK 3 theme colours, or ''
 * when the theme does not define enough of them.
 *
 * @param {object} colors from parseDefineColors
 */
export function adwaitaCss(colors) {
    const lines = [];
    for (const [adw, candidates] of Object.entries(MAPPING)) {
        for (const name of candidates) {
            if (colors[name] === undefined)
                continue;
            const value = resolve(colors[name], colors);
            if (value) {
                lines.push(`@define-color ${adw} ${value};`);
                break;
            }
        }
    }
    // Without the window colours there is nothing coherent to show.
    if (!lines.some(l => l.startsWith('@define-color window_bg_color')))
        return '';
    // Cards and other light-on-dark surfaces in libadwaita are tints of the
    // foreground colour; keep them that way so they work on any theme.
    const card = colors.card_bg_color && resolve(colors.card_bg_color, colors);
    lines.push(`@define-color card_bg_color ${card || 'alpha(@window_fg_color, 0.06)'};`);
    lines.push('@define-color card_fg_color @window_fg_color;');
    lines.push('@define-color headerbar_backdrop_color @headerbar_bg_color;');
    return lines.join('\n');
}
