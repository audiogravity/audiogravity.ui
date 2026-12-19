/**
 * Unit tests for ag-library-manage.js — the library's Manage screen.
 *
 * Covers:
 * - its sections, in order, on each edition: the Pro ones behind their padlocks on a
 *   Starter box (no card that calls the core), nothing of them before the licence is read;
 *   the speakers' cards in their `manage` mode
 * - the back arrow
 * - the section asked for brought under the library's bar, and kept there while the
 *   cards above it fill in — until the reader takes the page, or SETTLE_MS; placed again
 *   each time Manage comes back on screen, never while it is off screen
 * - kept mounted once opened: its cards read their state again each time it comes back
 *   on screen, not on its first showing (that each card has reload(): reload-cards.test.js)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    // The icon library builds its glyphs with the svg tag at import time.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
// library-constants reaches the API to refresh the origin labels at startup.
vi.mock('../../api.js', () => ({ apiGet: vi.fn(async () => ({})) }));
vi.mock('../../core/keep-in-view.js', () => ({ scrollParent: vi.fn() }));
vi.mock('../molecules/ag-library-browser-topbar.js', () => ({}));
vi.mock('../molecules/ag-pro-lock-card.js', () => ({}));
vi.mock('../molecules/ag-qobuz-connection.js', () => ({}));
vi.mock('../molecules/ag-tidal-connection.js', () => ({}));
vi.mock('../molecules/ag-highresaudio-connection.js', () => ({}));
vi.mock('../molecules/ag-upnp-servers-card.js', () => ({}));
vi.mock('../molecules/ag-hqplayer-connection.js', () => ({}));
vi.mock('../molecules/ag-upnp-renderer-card.js', () => ({}));
vi.mock('../molecules/ag-cast-renderer-card.js', () => ({}));
vi.mock('../molecules/ag-airplay-renderer-card.js', () => ({}));

import { AgLibraryManage } from './ag-library-manage.js';
import { scrollParent } from '../../core/keep-in-view.js';
import { flat, readStylesheet, cssRuleBody } from '../../test-utils.js';

const STARTER = { status: 'starter', pro: false };
const PRO = { status: 'lifetime', pro: true };

/** A bare screen, no constructor, on a licence and a section. */
function screen(license = PRO, section = '') {
    const el = Object.create(AgLibraryManage.prototype);
    Object.assign(el, { _license: license, section, _settle: null });
    el.dispatchEvent = vi.fn();
    return el;
}

/** The `data-manage` keys of the sections, in the order they are drawn. */
const sectionsOf = (drawn) => [...drawn.matchAll(/<section class="lib-manage-section" data-manage="([^"]+)"/g)]
    .map(m => m[1]);

describe('AgLibraryManage — its sections on each edition', () => {
    it('with Pro: the accounts, the media servers, HQPlayer and the speakers, in that order', () => {
        const drawn = flat(screen(PRO).render());
        expect(sectionsOf(drawn)).toEqual(['accounts', 'upnp', 'hqplayer', 'speakers']);
        for (const card of ['<ag-qobuz-connection>', '<ag-tidal-connection>', '<ag-highresaudio-connection>',
                            '<ag-upnp-servers-card>', '<ag-hqplayer-connection>']) {
            expect(drawn).toContain(card);
        }
        expect(drawn).not.toContain('<ag-pro-lock-card');
    });

    it('wraps each account in the key a "Sign in" card opens Manage on', () => {
        const drawn = flat(screen(PRO).render());
        expect(drawn).toContain('<div data-manage="src_qobuz"><ag-qobuz-connection>');
        expect(drawn).toContain('<div data-manage="src_tidal"><ag-tidal-connection>');
        expect(drawn).toContain('<div data-manage="src_highresaudio"><ag-highresaudio-connection>');
    });

    it('on a Starter box: the same sections, the Pro ones behind padlocks, no card that calls the core', () => {
        const drawn = flat(screen(STARTER).render());
        expect(sectionsOf(drawn)).toEqual(['accounts', 'upnp', 'hqplayer', 'speakers']);
        expect(drawn.match(/<ag-pro-lock-card/g)).toHaveLength(5);   // 3 accounts, servers, HQPlayer
        for (const card of ['ag-qobuz-connection', 'ag-tidal-connection', 'ag-highresaudio-connection',
                            'ag-upnp-servers-card', 'ag-hqplayer-connection']) {
            expect(drawn).not.toContain(card);
        }
        // The speakers are not Pro.
        expect(drawn).toContain('<ag-upnp-renderer-card mode="manage">');
    });

    it("gives the accounts' padlocks the services' own marks", () => {
        // Tidal's black image vanished on a dark theme; its mark follows the theme
        // (2026-10-15). Read off the bindings: each card is handed a drawn mark, not a path.
        const tpl = screen(STARTER)._renderAccounts('locked');
        const accounts = tpl.values.find(v => v?.strings?.some(s => s.includes('ag-pro-lock-card')));
        const icons = accounts.strings
            .map((s, i) => (/\.icon=$/.test(s.trimEnd()) ? accounts.values[i] : undefined))
            .filter((v) => v !== undefined);
        expect(icons).toHaveLength(3);
        for (const icon of icons) expect(typeof icon).not.toBe('string');
        expect(flat(icons)).toContain('lib-src-logo-tidal');
    });

    it('shows nothing of the Pro sections until the licence is read, the speakers at once', () => {
        const drawn = flat(screen(null).render());
        expect(sectionsOf(drawn)).toEqual(['speakers']);
        expect(drawn).not.toContain('ag-pro-lock-card');
    });

    it('lists the speakers the box knows in their Manage mode: found and forgotten here', () => {
        const drawn = flat(screen(PRO).render());
        for (const card of ['ag-upnp-renderer-card', 'ag-cast-renderer-card', 'ag-airplay-renderer-card']) {
            expect(drawn).toContain(`<${card} mode="manage">`);
        }
    });

    it('has no section for the connector of each engine: Outputs and Config set it', () => {
        const drawn = flat(screen(PRO).render());
        expect(drawn).not.toMatch(/connector/i);
        expect(drawn).not.toContain('Audio output');
    });
});

describe('AgLibraryManage — its head', () => {
    it('is titled Manage, with nothing to refresh', () => {
        const drawn = flat(screen().render());
        expect(drawn).toMatch(/<ag-library-browser-topbar heading="Manage" no-refresh/);
    });

    it('its back arrow asks the page to return to the tab it came from', () => {
        const el = screen();
        el._back();
        const [event] = el.dispatchEvent.mock.calls[0];
        expect(event.type).toBe('lib-manage-back');
        expect(event.bubbles).toBe(true);
    });
});

describe('AgLibraryManage._align — the section asked for, under the bar', () => {
    let scroller;
    let target;

    /** A screen whose section stands `top` px down the viewport, under a bar ending at 100. */
    function placed(section, { top = 400, bar = true } = {}) {
        const el = screen(PRO, section);
        target = document.createElement('div');
        target.getBoundingClientRect = () => ({ top });
        el.querySelector = vi.fn((sel) => (sel === `[data-manage="${section}"]` ? target : null));
        const barEl = { getBoundingClientRect: () => ({ bottom: 100 }) };
        el.closest = vi.fn(() => (bar ? { querySelector: () => barEl } : null));
        return el;
    }

    beforeEach(() => {
        scroller = { scrollTop: 50, getBoundingClientRect: () => ({ top: 20 }) };
        scrollParent.mockReturnValue(scroller);
        vi.spyOn(window, 'getComputedStyle').mockReturnValue({ scrollMarginTop: '12px' });
    });

    afterEach(() => vi.restoreAllMocks());

    it("scrolls the section to the bar's bottom, less its own margin", () => {
        placed('upnp')._align();
        expect(scroller.scrollTop).toBe(50 + 400 - 100 - 12);
    });

    it('goes by the scroller\'s top when there is no bar', () => {
        placed('upnp', { bar: false })._align();
        expect(scroller.scrollTop).toBe(50 + 400 - 20 - 12);
    });

    it('scrolls back to the top when no section is asked for', () => {
        const el = placed('');
        el._align();
        expect(scroller.scrollTop).toBe(0);
        expect(el.querySelector).not.toHaveBeenCalled();
    });

    it('scrolls back to the top for a section not drawn — a Pro one before the licence is read', () => {
        const el = placed('upnp');
        el.querySelector = vi.fn(() => null);
        el._align();
        expect(scroller.scrollTop).toBe(0);
    });

    it('does nothing when nothing scrolls', () => {
        scrollParent.mockReturnValue(null);
        expect(() => placed('upnp')._align()).not.toThrow();
    });
});

describe('AgLibraryManage._place — kept there while the cards above fill in', () => {
    let observers;

    beforeEach(() => {
        vi.useFakeTimers();
        observers = [];
        globalThis.ResizeObserver = class {
            constructor(cb) { this.cb = cb; this.disconnect = vi.fn(); observers.push(this); }
            observe(target) { this.target = target; }
        };
    });

    afterEach(() => {
        vi.useRealTimers();
        delete globalThis.ResizeObserver;
    });

    /** A screen whose alignments are counted. */
    function counting() {
        const el = screen(PRO, 'speakers');
        el._align = vi.fn();
        return el;
    }

    it('aligns at once, and again each time the screen grows', () => {
        const el = counting();
        el._place();
        expect(el._align).toHaveBeenCalledTimes(1);
        expect(observers[0].target).toBe(el);
        observers[0].cb();
        observers[0].cb();
        expect(el._align).toHaveBeenCalledTimes(3);
    });

    it('is a block, whose growth the observer can see', () => {
        // An inline box reports no size to a ResizeObserver: the screen, a custom
        // element and inline by default, never told it grew, and the section asked for
        // stayed 765 px under the bar (Chromium, 2026-12-19). jsdom lays nothing out:
        // the rule is read from the stylesheet.
        const body = cssRuleBody(readStylesheet('css', 'components', 'library-manage.css'), 'ag-library-manage');
        expect(body).toMatch(/display:\s*block/);
    });

    it('lets go once the reader takes the page', () => {
        for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
            const el = counting();
            el._place();
            const observer = observers.at(-1);
            window.dispatchEvent(new Event(type));
            expect(observer.disconnect, type).toHaveBeenCalledTimes(1);
            expect(el._settle.signal.aborted, type).toBe(true);
        }
    });

    it('lets go after SETTLE_MS, by itself', () => {
        const el = counting();
        el._place();
        vi.advanceTimersByTime(AgLibraryManage.SETTLE_MS - 1);
        expect(observers[0].disconnect).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
    });

    it('drops the previous placing when another section is asked for', () => {
        const el = counting();
        el._place();
        el._place();
        expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
        expect(observers[1].disconnect).not.toHaveBeenCalled();
    });

    it('lets go when the screen closes', () => {
        const el = counting();
        el._place();
        el.disconnectedCallback();
        expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
        expect(el._settle).toBeNull();
    });

    it('still aligns once where there is no ResizeObserver', () => {
        delete globalThis.ResizeObserver;
        const el = counting();
        el._place();
        expect(el._align).toHaveBeenCalledTimes(1);
    });

    it('places on opening and when the section changes, not on every update', () => {
        const el = counting();
        el.visible = true;
        el._place = vi.fn();
        el._reloadCards = vi.fn();
        el.updated(new Map([['_license', null]]));
        expect(el._place).not.toHaveBeenCalled();
        el.updated(new Map([['section', '']]));
        expect(el._place).toHaveBeenCalledTimes(1);
    });

    it('places again each time it comes back on screen, on the same section too', () => {
        // Kept mounted, it is shown again with the section it had: the page scrolled
        // meanwhile, on another tab.
        const el = counting();
        el.visible = true;
        el._place = vi.fn();
        el._reloadCards = vi.fn();
        el.updated(new Map([['visible', false]]));
        expect(el._place).toHaveBeenCalledTimes(1);
    });

    it('places nothing off screen, and lets go when it leaves the screen', () => {
        const el = counting();
        el.visible = true;
        el._place();
        el.visible = false;
        el.updated(new Map([['visible', true]]));
        expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
        expect(el._settle).toBeNull();
        el._place = vi.fn();
        el.updated(new Map([['section', 'speakers']]));
        expect(el._place).not.toHaveBeenCalled();
    });
});

describe('AgLibraryManage — kept mounted once opened, its cards read again when shown again', () => {
    /** A screen on screen, its placing left out. */
    function shown() {
        const el = screen(PRO, '');
        el.visible = true;
        el._place = vi.fn();
        el._reloadCards = vi.fn();
        return el;
    }

    it('has its cards read their state again each time it comes back on screen', () => {
        const el = shown();
        el.updated(new Map([['visible', false]]));
        expect(el._reloadCards).toHaveBeenCalledTimes(1);
    });

    it('not on its first showing, when mounting them has just read it', () => {
        // Lit's first update: `visible` had no value before.
        const el = shown();
        el.updated(new Map([['section', ''], ['visible', undefined]]));
        expect(el._reloadCards).not.toHaveBeenCalled();
    });

    it('nor when another section is asked for while it is on screen', () => {
        const el = shown();
        el.updated(new Map([['section', 'speakers']]));
        expect(el._reloadCards).not.toHaveBeenCalled();
    });

    it('nor when it leaves the screen', () => {
        const el = shown();
        el.visible = false;
        el.updated(new Map([['visible', true]]));
        expect(el._reloadCards).not.toHaveBeenCalled();
    });

    it('asks each card it holds that reads the core', () => {
        const el = screen(PRO, '');
        const cards = [{ reload: vi.fn() }, { reload: vi.fn() }];
        el.querySelectorAll = vi.fn(() => cards);
        el._reloadCards();
        expect(el.querySelectorAll).toHaveBeenCalledWith(AgLibraryManage.CARDS);
        for (const card of cards) expect(card.reload).toHaveBeenCalledTimes(1);
    });

    it('names every card it draws that reads the core, and only those', () => {
        // A card drawn but left out would keep, for good, what it read on mounting.
        const drawn = flat(screen(PRO).render());
        const tags = new Set([...drawn.matchAll(/<(ag-[a-z-]+)/g)].map(m => m[1]));
        tags.delete('ag-library-browser-topbar');      // the head: reads nothing
        const named = AgLibraryManage.CARDS.split(',').map(t => t.trim());
        expect([...tags].sort()).toEqual([...named].sort());
    });
});
