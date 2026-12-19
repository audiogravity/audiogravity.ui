/**
 * Unit tests for ag-lib-tabbar — tab selection and keeping the active tab in view.
 *
 * The scroll matters because the bar can be wider than its room: seven labelled tabs
 * share the library top bar with a source badge and an action button, so it scrolls
 * sideways. The tab can change without anyone touching the bar — the global content
 * swipe (js/gestures.js) switches tabs, and so do links deeper in the page — and the
 * bar would otherwise keep showing wherever it was last dragged, with the selected
 * tab off-screen.
 *
 * jsdom implements no layout, so the shared keep-in-view helper is mocked and the
 * DELEGATION is asserted: which element, and whether the scroll is the instant
 * first-positioning kind or animated feedback. The helper's own geometry — which
 * container scrolls, and which must never be touched — is pinned in
 * js/core/keep-in-view.test.js.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../../core/keep-in-view.js', () => ({ keepInView: vi.fn() }));
import { keepInView } from '../../core/keep-in-view.js';
import './ag-lib-tabbar.js';

const PAGE = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..', 'organisms', 'ag-library-page.js',
);

/**
 * Mount a bar on a given tab. Calls made while mounting are cleared, so each
 * test starts from zero.
 *
 * @param {string} tab - The tab to start on.
 * @returns {Promise<HTMLElement>} the mounted element
 */
async function mount(tab = 'browse', tabs = null) {
    const el = document.createElement('ag-lib-tabbar');
    el.tab = tab;
    el.tabs = tabs;
    document.body.appendChild(el);
    await el.updateComplete;
    keepInView.mockClear();
    return el;
}

/**
 * @param {HTMLElement} el - A mounted bar.
 * @returns {Array<string>} The labels it renders, in order.
 */
function labels(el) {
    return [...el.querySelectorAll('.lib-tab span')].map(n => n.textContent);
}

describe('ag-lib-tabbar — a source is only offered what it can serve', () => {
    it('shows the seven tabs when no restriction is given', async () => {
        const el = await mount('browse');
        expect(labels(el)).toEqual(['Browse', 'Search', 'Queue', 'Sources', 'Outputs', 'Radio', 'Stats']);
        el.remove();
    });

    it('drops the tabs a radio cannot answer', async () => {
        // Stations are neither albums nor artists: Browse returned an empty grid
        // and /library/search?source_id=src_radio answers 400. The radio's own
        // catalogue is on its own screen, with its own filters.
        const el = await mount('radio', ['queue', 'library', 'outputs', 'radio', 'stats']);
        expect(labels(el)).toEqual(['Queue', 'Sources', 'Outputs', 'Radio', 'Stats']);
        el.remove();
    });

    it('keeps the declared order, not the order it was asked in', async () => {
        const el = await mount('radio', ['radio', 'queue']);
        expect(labels(el)).toEqual(['Queue', 'Radio']);
        el.remove();
    });
});

describe('ag-lib-tabbar — a bar whose tabs ran onto a new line says so', () => {
    /** Put each tab at a given height, as a layout would: jsdom lays nothing out. */
    function placeTabs(el, tops) {
        el.querySelectorAll('.lib-tab').forEach((tab, i) => {
            Object.defineProperty(tab, 'offsetTop', { configurable: true, value: tops[i] ?? 0 });
        });
    }

    it('marks the bar when its last tab sits below its first', async () => {
        const el = await mount('browse');
        placeTabs(el, [0, 0, 0, 0, 0, 0, 48]);
        el._markWrap();
        expect(el.querySelector('.lib-nav').classList).toContain('lib-nav--wrapped');
        el.remove();
    });

    it('leaves a bar that fits on one line unmarked, and unmarks one that fits again', async () => {
        const el = await mount('browse');
        placeTabs(el, [0, 0, 0, 0, 0, 0, 48]);
        el._markWrap();
        placeTabs(el, [0, 0, 0, 0, 0, 0, 0]);
        el._markWrap();
        expect(el.querySelector('.lib-nav').classList).not.toContain('lib-nav--wrapped');
        el.remove();
    });

    it('only the copy in the tab menu watches its size: the page\'s bars never wrap', async () => {
        const watched = [];
        const original = globalThis.ResizeObserver;
        globalThis.ResizeObserver = class { observe(el) { watched.push(el); } disconnect() {} };
        try {
            const pageBar = await mount('browse');
            const menuCopy = document.createElement('ag-lib-tabbar');
            menuCopy.className = 'lib-menu';
            document.body.appendChild(menuCopy);
            await menuCopy.updateComplete;
            expect(watched).toEqual([menuCopy]);
            pageBar.remove();
            menuCopy.remove();
        } finally {
            globalThis.ResizeObserver = original;
        }
    });

    it('looks again when its tabs change — the radio offers five', async () => {
        const el = await mount('browse');
        const spy = vi.spyOn(el, '_markWrap');
        el.tabs = ['queue', 'library', 'outputs', 'radio', 'stats'];
        await el.updateComplete;
        expect(spy).toHaveBeenCalled();
        el.remove();
    });
});

describe('ag-lib-tabbar', () => {
    let el;

    beforeEach(() => {
        document.body.innerHTML = '';
        keepInView.mockClear();
    });
    afterEach(() => { el?.remove(); });

    it('renders one labelled tab per destination, radio and the history included', async () => {
        el = await mount();
        const labels = [...el.querySelectorAll('.lib-tab span')].map(s => s.textContent);
        expect(labels).toEqual(['Browse', 'Search', 'Queue', 'Sources', 'Outputs', 'Radio', 'Stats']);
    });

    it('names the sources view Sources — Library is the tab it lives in', async () => {
        // Called Library, it read twice in the tab menu, right under the Library entry.
        el = await mount('library');
        expect(el.querySelector('.lib-tab.on').textContent.trim()).toBe('Sources');
        expect(labels(el)).not.toContain('Library');
    });

    it('sizes its icons by attributes, which a stylesheet can override', async () => {
        // An inline style outranks every stylesheet: the tab menu could not draw them
        // smaller, and the page's own size would have been written twice.
        el = await mount();
        const svg = el.querySelector('.lib-tab svg');
        expect(svg.getAttribute('style')).toBeNull();
        expect(svg.getAttribute('width')).toBe('22');
        expect(svg.getAttribute('height')).toBe('22');
    });

    it('tells a screen reader which view is shown, and only that one', async () => {
        // The mark is drawn; this is the same thing said aloud.
        el = await mount('queue');
        const current = [...el.querySelectorAll('.lib-tab')].filter(b => b.getAttribute('aria-current') === 'page');
        expect(current.map(b => b.textContent.trim())).toEqual(['Queue']);
        el.tab = '';
        await el.updateComplete;
        expect(el.querySelector('.lib-tab[aria-current]')).toBeNull();
    });

    it('marks only the active tab', async () => {
        el = await mount('radio');
        const on = el.querySelectorAll('.lib-tab.on');
        expect(on).toHaveLength(1);
        expect(on[0].textContent).toContain('Radio');
    });

    it('announces every tap, including one on the tab already highlighted', async () => {
        // Several views map onto a tab they are not — the artist / Roon / UPnP browsers
        // all show Browse. Tapping the highlighted tab is how you get back out of them, so
        // the tap has to be announced even when the key has not changed. Swallowing it
        // left a named, selected, dead control.
        el = await mount('browse');
        const seen = [];
        el.addEventListener('lib-tab-change', e => seen.push(e.detail.tab));

        el.querySelectorAll('.lib-tab')[5].click();   // Radio
        await el.updateComplete;
        el.querySelector('.lib-tab.on').click();      // Radio again
        await el.updateComplete;

        expect(seen).toEqual(['radio', 'radio']);
    });

    it('keeps the newly active tab in view, animated after the first render', async () => {
        el = await mount('browse');
        el.tab = 'radio';
        await el.updateComplete;

        const active = el.querySelector('.lib-tab.on');
        expect(keepInView).toHaveBeenCalledTimes(1);
        expect(keepInView).toHaveBeenCalledWith(active, { first: false });
    });

    it('does not scroll when a re-render is not a tab change', async () => {
        el = await mount('browse');
        el.requestUpdate();
        await el.updateComplete;
        expect(keepInView).not.toHaveBeenCalled();
    });

    it('syncScroll repositions instantly — for a bar that just became visible', async () => {
        // The page renders one bar per view inside display:none containers, and
        // several views share a highlighted tab: switching between them changes
        // no attribute, and a scroll run while display:none had no layout box.
        // The page calls syncScroll on every view switch to repair that.
        el = await mount('radio');
        el.syncScroll();
        expect(keepInView).toHaveBeenCalledWith(
            el.querySelector('.lib-tab.on'), { first: true },
        );
    });

    it('is wired: the page resyncs the visible bar on every view switch', () => {
        // Source-level, like the flex assertion below: no jsdom test can see a
        // display:none bar fail to position itself.
        const page = fs.readFileSync(PAGE, 'utf8');
        expect(page).toMatch(/changed\.has\('_view'\)/);
        expect(page).toMatch(/\.lib-view\.active ag-lib-tabbar.*syncScroll/);
    });

    /**
     * The bar can only scroll if it is allowed to be narrower than its content, and
     * this component renders into the LIGHT DOM: the box its container lays out is
     * <ag-lib-tabbar>, not the .lib-nav inside it. Putting the flex properties on
     * .lib-nav alone left them inert — the element kept its content width, nothing
     * ever overflowed, and the sideways drag did nothing at all. Asserted against the
     * stylesheet source because no rendering test can see a rule that applies to the
     * wrong box, and jsdom does no layout.
     */
    it('gives the custom element itself the flex properties, not just .lib-nav', () => {
        const css = fs.readFileSync(PAGE, 'utf8');
        const rule = css.match(/\bag-lib-tabbar\s*\{([^}]*)\}/);
        expect(rule, 'no rule targets the ag-lib-tabbar element').not.toBeNull();
        expect(rule[1]).toMatch(/min-width:\s*0/);
        expect(rule[1]).toMatch(/flex:\s*1/);

        const nav = css.match(/\.lib-nav\s*\{([^}]*)\}/);
        expect(nav[1]).toMatch(/overflow-x:\s*auto/);
        expect(nav[1]).toMatch(/min-width:\s*0/);
    });

});
