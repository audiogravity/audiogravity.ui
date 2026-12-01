/**
 * A tab change is a View Transition that animates `.main-content` alone (js/common.js).
 * On a phone that box fills the screen and runs under the app's fixed controls — the top
 * bar, the mini-player, the two side tabs and the panels they open — and a named element
 * is drawn above the rest of the page while a transition runs: the tab sliding out and
 * the one sliding in covered them, and they faded away until the animation was over
 * (user's report on the mini-player, 2026-12-01; measured in Chromium at 375×812 the same
 * day for all of them — each stayed in the page throughout, only its picture was
 * covered). With a side tab named and not its panel, the tab stayed sharp on a faded
 * panel: the tab column, which closes as the page changes once a tab is chosen in it.
 * The offline banner, the toasts and the install banner sit over the content the same
 * way (read in the code, not measured).
 *
 * Each control carries a name of its own, so the browser draws it above the content,
 * live and still. These cases read the sources: a transition does not run in a unit test,
 * and the defect was a declaration missing, which the source shows.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const LAYOUT = read('css/layout.css');
const PULL_TAB = 'js/components/organisms/ag-pull-tab.js';

/**
 * The controls kept above the content: where each name is declared, the class that
 * carries it, and every place that gives an element that class — exactly these, once
 * each. Two elements under one name make the browser skip the whole transition.
 */
const CHROME = [
    { name: 'topbar', css: 'css/layout.css', selector: '.topbar', token: 'topbar',
        sites: ['js/components/organisms/ag-top-bar.js'] },
    // One element: index.html writes the class and ag-tabs adds it to itself again.
    { name: 'main-tabs', css: 'css/layout.css', selector: '.tabs', token: 'tabs',
        sites: ['index.html', 'js/components/molecules/ag-tabs.js'] },
    { name: 'tab-sidebar-toggle', css: 'css/layout.css', selector: '.tab-sidebar-toggle',
        token: 'tab-sidebar-toggle', sites: ['js/components/molecules/ag-tabs.js'] },
    { name: 'config-panel', css: 'css/components/config-sidebar.css', selector: '.config-modal',
        token: 'config-modal', sites: ['js/components/organisms/ag-config-panel.js'] },
    { name: 'config-panel-toggle', css: 'css/components/config-sidebar.css', selector: '.config-panel-toggle',
        token: 'config-panel-toggle', sites: ['js/components/organisms/ag-config-panel.js'] },
    { name: 'now-playing-bar', css: 'css/components/now-playing.css', selector: '.now-playing-bar',
        token: 'now-playing-bar', sites: ['js/components/organisms/ag-now-playing.js'] },
    { name: 'offline-banner', css: 'css/layout.css', selector: '.offline-banner',
        token: 'offline-banner', sites: ['index.html'] },
    { name: 'toast-container', css: 'css/components/toast.css', selector: '.toast-container',
        token: 'toast-container', sites: ['index.html'] },
    // Built on demand, and never twice: pwa-install-prompt.js returns if its id exists.
    { name: 'pwa-install-banner', css: 'css/components/pwa-install.css', selector: '.pwa-install-banner',
        token: 'pwa-install-banner', sites: ['js/pwa-install-prompt.js'] },
    // Named in their inline styles, checked on their own below.
    { name: 'now-playing-pull-tab' },
    { name: 'now-playing-restore' },
];

/**
 * Every rule of a stylesheet as [selectors, body], comments removed. Rules nested in an
 * at-rule are returned too; the at-rule itself is not.
 *
 * @param {string} css
 * @returns {Array<[string[], string]>}
 */
function rules(css) {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .map(([, sel, body]) => [sel.split(',').map((s) => s.trim()), body]);
}

/**
 * The declarations that apply to one exact selector, from every rule that lists it.
 *
 * @param {string} css
 * @param {string} selector
 * @returns {string}
 */
function bodyOf(css, selector) {
    return rules(css).filter(([sels]) => sels.includes(selector)).map(([, body]) => body).join('\n');
}

/** Every source file under a folder of the repo, tests and stories left out. */
function sources(dir, ext) {
    const out = [];
    const walk = (d) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith(ext) && !/\.(test|stories)\.js$/.test(entry.name)) {
                out.push([path.relative(ROOT, full), fs.readFileSync(full, 'utf8')]);
            }
        }
    };
    walk(path.join(ROOT, dir));
    return out;
}

const PAGE = [['index.html', read('index.html')], ...sources('js', '.js')];
const STYLES = sources('css', '.css');

/**
 * Every class a source gives an element, however it is written: a `class="…"`
 * attribute (HTML, or a template), `className = '…'`, `classList.add/toggle('…')`.
 * One entry per occurrence, so a class given twice is counted twice.
 *
 * @param {string} text
 * @returns {string[]}
 */
function classesGiven(text) {
    const out = [];
    for (const m of text.matchAll(/\bclass\s*=\s*"([^"]*)"/g)) out.push(...m[1].split(/\s+/));
    for (const m of text.matchAll(/\bclassName\s*=\s*(['"`])([^'"`]*)\1/g)) out.push(...m[2].split(/\s+/));
    for (const m of text.matchAll(/\bclassList\.(?:add|toggle)\(([^)]*)\)/g)) {
        for (const q of m[1].matchAll(/(['"`])([^'"`]+)\1/g)) out.push(q[2]);
    }
    return out;
}

/** The files that give an element this class, with how many times each does. */
function sitesOf(token) {
    return PAGE.map(([file, text]) => [file, classesGiven(text).filter((c) => c === token).length])
        .filter(([, n]) => n > 0);
}

describe('the fixed controls stay above the content while a tab changes', () => {
    it('animates the content as a named element, which is why the controls need names too', () => {
        // If this stops being true, the rest of this file guards a cause that has gone:
        // look again at what the transition captures before keeping or dropping it.
        expect(bodyOf(LAYOUT, '.main-content')).toMatch(/view-transition-name:\s*main-content\s*;/);
    });

    it.each(CHROME.filter((c) => c.css))('names $name in the rule of $selector', ({ name, css, selector }) => {
        expect(bodyOf(read(css), selector)).toMatch(new RegExp(`view-transition-name:\\s*${name}\\s*;`));
    });

    it('names both buttons that stand for the folded mini-player', () => {
        // Each fixed button of ag-pull-tab is styled inline; each must carry its own name.
        const fixed = read(PULL_TAB).match(/style="position:fixed;[^"]*"/g) ?? [];
        expect(fixed).toHaveLength(2);
        expect(fixed.map((s) => s.match(/view-transition-name:([\w-]+)/)?.[1]))
            .toEqual(['now-playing-pull-tab', 'now-playing-restore']);
    });

    it.each(CHROME)('shows $name live and still, with no picture from before the change', ({ name }) => {
        // The new picture is live; the old one, cross-faded over it at the default, would
        // freeze the control for the length of the change and blend two of them.
        expect(bodyOf(LAYOUT, `::view-transition-old(${name})`)).toMatch(/display:\s*none\s*;/);
        expect(bodyOf(LAYOUT, `::view-transition-new(${name})`)).toMatch(/animation:\s*none\s*;/);
        expect(bodyOf(LAYOUT, `::view-transition-group(${name})`)).toMatch(/animation:\s*none\s*;/);
    });

    it.each(CHROME.filter((c) => c.token))('gives the class of $name to one element only', ({ token, sites }) => {
        expect(sitesOf(token)).toEqual(sites.map((file) => [file, 1]));
    });

    it('draws each component that holds one of them once', () => {
        const index = read('index.html');
        for (const host of ['<ag-top-bar>', '<ag-tabs ', '<ag-config-panel>', '<ag-now-playing>', '<ag-pull-tab>']) {
            expect(index.split(host).length - 1, `${host} in index.html`).toBe(1);
        }
    });

    it('gives no two declarations the same name, anywhere in the app', () => {
        const declared = [...STYLES, ...PAGE].flatMap(([file, text]) =>
            [...text.matchAll(/view-transition-name:\s*([\w-]+)/g)]
                .map((m) => m[1])
                .filter((n) => n !== 'none' && n !== 'auto')
                .map((n) => [n, file]));
        const seen = new Map();
        for (const [name, file] of declared) {
            expect(seen.has(name), `${name} is declared in ${seen.get(name)} and again in ${file}`).toBe(false);
            seen.set(name, file);
        }
        for (const { name } of CHROME) expect(seen.has(name), `${name} is not declared`).toBe(true);
    });
});
