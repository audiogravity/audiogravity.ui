/**
 * Unit tests for ag-library-manage.js — the library's Manage screen.
 *
 * Covers:
 * - its sections, in order, on each edition: the Pro ones behind their padlocks on a
 *   Starter box (no card that calls the core), nothing of them before the licence is read;
 *   the speakers' cards in their `manage` mode
 * - the back arrow
 * - the section asked for brought under the library's bar (SectionInViewController, tested
 *   on its own), again each time Manage comes back on screen, never while it is off screen
 * - kept mounted once opened: its cards read their state again each time it comes back
 *   on screen, not on its first showing (that each card has reload(): reload-cards.test.js)
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    // The icon library builds its glyphs with the svg tag at import time.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
// library-constants reaches the API to refresh the origin labels at startup.
vi.mock('../../api.js', () => ({ apiGet: vi.fn(async () => ({})) }));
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
import { flat, readStylesheet, cssRuleBody } from '../../test-utils.js';

const STARTER = { status: 'starter', pro: false };
const PRO = { status: 'lifetime', pro: true };

/** A bare screen, no constructor, on a licence and a section. */
function screen(license = PRO, section = '') {
    const el = Object.create(AgLibraryManage.prototype);
    Object.assign(el, { _license: license, section, _inView: { place: vi.fn(), stop: vi.fn() } });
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

describe('AgLibraryManage — the section asked for, brought under the bar', () => {
    it('finds it by its key, and none when none is asked for', () => {
        const el = new AgLibraryManage();
        const upnp = {};
        el.querySelector = vi.fn((sel) => (sel === '[data-manage="upnp"]' ? upnp : null));
        expect(el._inView._find()).toBeNull();
        expect(el.querySelector).not.toHaveBeenCalled();
        el.section = 'upnp';
        expect(el._inView._find()).toBe(upnp);
        // A Pro one before the licence is read: not drawn.
        el.section = 'hqplayer';
        expect(el._inView._find()).toBeNull();
    });

    it('is a block, whose growth the observer can see', () => {
        // An inline box reports no size to a ResizeObserver: the screen, a custom
        // element and inline by default, never told it grew, and the section asked for
        // stayed 765 px under the bar (Chromium, 2026-12-19). jsdom lays nothing out:
        // the rule is read from the stylesheet.
        const body = cssRuleBody(readStylesheet('css', 'components', 'library-manage.css'), 'ag-library-manage');
        expect(body).toMatch(/display:\s*block/);
    });

    it('places on opening and when the section changes, not on every update', () => {
        const el = screen(PRO, 'speakers');
        el.visible = true;
        el._reloadCards = vi.fn();
        el.updated(new Map([['_license', null]]));
        expect(el._inView.place).not.toHaveBeenCalled();
        el.updated(new Map([['section', '']]));
        expect(el._inView.place).toHaveBeenCalledTimes(1);
    });

    it('places again each time it comes back on screen, on the same section too', () => {
        // Kept mounted, it is shown again with the section it had: the page scrolled
        // meanwhile, on another tab.
        const el = screen(PRO, 'speakers');
        el.visible = true;
        el._reloadCards = vi.fn();
        el.updated(new Map([['visible', false]]));
        expect(el._inView.place).toHaveBeenCalledTimes(1);
    });

    it('places nothing off screen, and lets go when it leaves the screen', () => {
        const el = screen(PRO, 'speakers');
        el.visible = false;
        el.updated(new Map([['visible', true]]));
        expect(el._inView.stop).toHaveBeenCalledTimes(1);
        el.updated(new Map([['section', 'speakers']]));
        expect(el._inView.place).not.toHaveBeenCalled();
    });
});

describe('AgLibraryManage — kept mounted once opened, its cards read again when shown again', () => {
    /** A screen on screen. */
    function shown() {
        const el = screen(PRO, '');
        el.visible = true;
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
