/**
 * Unit tests for ag-library-source-card.
 *
 * What is pinned here is who names a source. The card used to prefer a local
 * table over the name the backend sends, and that override existed for one
 * entry: the core answered "MPD" — the daemon — for the music on the box, while
 * the interface showed "Local Library". The core names the source now, so the
 * card must show what it is given; reintroducing the override could only make
 * the two disagree again, silently.
 */
import { describe, it, expect, vi } from 'vitest';
import { readStylesheet, cssRuleBody, cssRules, flat } from '../../test-utils.js';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    // The icon library builds its glyphs with the svg tag at import time.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
// library-constants reaches the API to refresh the origin labels at startup.
vi.mock('../../api.js', () => ({ apiGet: vi.fn(async () => ({})) }));
vi.mock('../atoms/ag-status-indicator.js', () => ({}));
/** The session's role: a guest has no START on a Services tile. */
const session = { guest: false };
vi.mock('../../auth.js', () => ({ isGuest: () => session.guest }));
vi.mock('../../service-focus.js', () => ({ openServiceTile: vi.fn() }));

import { AgLibrarySourceCard } from './ag-library-source-card.js';
import { openServiceTile } from '../../service-focus.js';

/** Render a card for one source descriptor and collect its template values. */
function rendered(node) {
    const el = Object.create(AgLibrarySourceCard.prototype);
    Object.assign(el, { node, active: false, zoneDisplayName: '' });
    el._isRoon = () => false;
    const out = [];
    const walk = (tpl) => {
        if (!tpl || typeof tpl !== 'object') return;
        for (const v of tpl.values ?? []) {
            if (v && typeof v === 'object') walk(v);
            else if (v != null) out.push(v);
        }
    };
    walk(el.render());
    return out;
}

describe('AgLibrarySourceCard — who names the source', () => {
    it('shows the name the core sends', () => {
        expect(rendered({ id: 'src_mpd', name: 'Local Library', status: 'active' }))
            .toContain('Local Library');
    });

    it('does not substitute a name of its own for a known id', () => {
        // The exact shape of the old defect: were the local table still consulted,
        // this would render "Local Library" and hide what the backend answered.
        const values = rendered({ id: 'src_mpd', name: 'MPD', status: 'idle' });
        expect(values).toContain('MPD');
        expect(values).not.toContain('Local Library');
    });

    it('shows a name for a source the interface has never heard of', () => {
        // A source added backend-side must appear without an interface release —
        // the old table answered `undefined` for anything missing from it.
        expect(rendered({ id: 'src_newthing', name: 'New Thing', status: 'idle' }))
            .toContain('New Thing');
    });
});

describe('AgLibrarySourceCard — an input switched off says so', () => {
    // AirPlay or the UPnP bridge stopped read "Idle", the word of one waiting for a
    // stream, while a phone could not even see the box. One not installed is left
    // out by the core and never reaches the card.
    const input = (extra) => ({ id: 'src_shairport-sync', name: 'AirPlay', kind: 'input', status: '', ...extra });

    it('reads "Off" when its software is stopped, with an empty ring and a faded tile', () => {
        // Told apart twice (chosen on mock-ups): the indicator's 'off' state draws the
        // ring, the tile's 'off' class fades the icon and the name.
        const drawn = flat(tileOf(input({ running: false })).render());
        expect(drawn).toContain('<ag-status-indicator state="off" label="Off">');
        expect(drawn).toMatch(/class="plain-btn lib-src-input\s+off/);
        expect(drawn).not.toContain('Idle');
    });

    it('reads "On" at rest while its software runs, in the filled grey dot, unfaded', () => {
        // It said nothing, and "on" had to be guessed from the absence of "Off" (reported
        // 2026-12-19). Grey, not green: in this tile the green dot is the sound coming out.
        const drawn = flat(tileOf(input({ running: true })).render());
        expect(drawn).toContain('<ag-status-indicator state="down" label="On">');
        expect(drawn).not.toContain('Idle');
        expect(drawn).not.toMatch(/lib-src-input[^"]*\boff\b/);
    });

    it.each([
        ['state unknown', null],
        ['a core that does not send it', undefined],
    ])('says nothing when %s, and nothing is faded', (_name, running) => {
        // Neither "On" nor "Off" can be claimed for software the core does not report on.
        const drawn = flat(tileOf(input({ running })).render());
        expect(drawn).not.toContain('<ag-status-indicator');
        expect(drawn).not.toContain('Idle');
        expect(drawn).not.toMatch(/lib-src-input[^"]*\boff\b/);
    });

    it('never says "On" of a catalogue, nor of an input that diffuses', () => {
        expect(rendered({ id: 'src_qobuz', name: 'Qobuz', kind: 'streaming', status: '', running: true }))
            .not.toContain('On');
        expect(flat(tileOf(input({ status: 'paused', running: true })).render())).not.toContain('label="On"');
    });

    it('reads "Playing" while it plays, whatever an old reading says, and is framed', () => {
        const drawn = flat(tileOf(input({ status: 'active', running: false })).render());
        expect(drawn).toContain('<ag-status-indicator state="up" label="Playing">');
        expect(drawn).toMatch(/class="plain-btn lib-src-input active/);
        expect(drawn).not.toContain('Off');
    });

    it('reads "Paused" in grey while it is paused: the green dot is the sound coming out', () => {
        const drawn = flat(tileOf(input({ status: 'paused' })).render());
        expect(drawn).toContain('<ag-status-indicator state="down" label="Paused">');
    });

    it('never says "Off" of a catalogue', () => {
        // Only an input can be switched off from this screen's point of view.
        const values = rendered({ id: 'src_mpd', name: 'Local Library', kind: 'library', status: '', running: false });
        expect(values).not.toContain('Off');
        expect(values).not.toContain('off');
    });
});

/** A card for one source descriptor, with what a tap sends recorded. */
function tileOf(node) {
    const el = Object.create(AgLibrarySourceCard.prototype);
    Object.assign(el, { node, active: false, locked: false, signIn: false, zoneDisplayName: '' });
    el.dispatchEvent = vi.fn();
    return el;
}

describe('AgLibrarySourceCard — an input, a tile under "Received by the box"', () => {
    const input = (extra) => ({ id: 'src_shairport-sync', name: 'AirPlay', kind: 'input', status: '', ...extra });

    it('is a real button, not a card with a header', () => {
        const drawn = flat(tileOf(input({})).render());
        expect(drawn).toMatch(/^\s*<button type="button"\s+class="plain-btn lib-src-input/);
        expect(drawn).not.toContain('lib-src-card');
    });

    it('switched off, leads to the Services tab on the tile of its service', () => {
        openServiceTile.mockClear();
        const el = tileOf(input({ running: false }));
        expect(flat(el.render())).toContain('lib-src-input-chev');
        el._onTap();
        expect(openServiceTile).toHaveBeenCalledWith('shairport-sync.service');
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });

    it('names the unit after the input\'s id, the UPnP Bridge too', () => {
        expect(tileOf(input({ id: 'src_upmpdcli', name: 'UPnP Bridge' }))._unit()).toBe('upmpdcli.service');
    });

    it('switched off, leads nowhere for a guest, whose tile has no START', () => {
        openServiceTile.mockClear();
        session.guest = true;
        try {
            const el = tileOf(input({ running: false }));
            const drawn = flat(el.render());
            expect(drawn).not.toContain('lib-src-input-chev');
            expect(drawn).toContain('aria-disabled=true');
            el._onTap();
            expect(openServiceTile).not.toHaveBeenCalled();
        } finally {
            session.guest = false;
        }
    });

    it('at rest and on, a tap has nothing to answer', () => {
        openServiceTile.mockClear();
        const el = tileOf(input({ running: true }));
        const drawn = flat(el.render());
        expect(drawn).toMatch(/lib-src-input[^"]*\binert\b/);
        expect(drawn).toContain('aria-disabled=true');
        expect(drawn).not.toContain('lib-src-input-chev');
        const sent = vi.spyOn(window, 'dispatchEvent');
        try {
            el._onTap();
            expect(sent).not.toHaveBeenCalled();
        } finally {
            sent.mockRestore();
        }
        expect(openServiceTile).not.toHaveBeenCalled();
    });

    it.each([['active'], ['paused']])('while it diffuses (%s), a tap opens the player on it', (status) => {
        const el = tileOf(input({ status, running: true }));
        expect(flat(el.render())).toContain('aria-disabled=false');
        const sent = vi.spyOn(window, 'dispatchEvent');
        try {
            el._onTap();
            const [event] = sent.mock.calls[0];
            expect(event.type).toBe('np-expand');
            expect(event.detail).toEqual({ source_id: 'src_shairport-sync', item: null });
        } finally {
            sent.mockRestore();
        }
    });
});

describe('AgLibrarySourceCard — a catalogue says a word only while it diffuses', () => {
    const catalogue = (status) => tileOf({ id: 'src_qobuz', name: 'Qobuz', kind: 'streaming', status });

    it('says nothing at rest: the frame of the card chosen says it is chosen', () => {
        expect(flat(catalogue('').render())).not.toContain('<ag-status-indicator');
    });

    it('says "Playing" while it plays, "Paused" in grey while it is paused', () => {
        expect(flat(catalogue('active').render())).toContain('<ag-status-indicator state="up" label="Playing">');
        expect(flat(catalogue('paused').render())).toContain('<ag-status-indicator state="down" label="Paused">');
    });
});

describe('AgLibrarySourceCard — how "Off" is drawn', () => {
    const lib = readStylesheet('css', 'components', 'library-sources.css');
    const tile = readStylesheet('css', 'components', 'tile.css');
    const dots = readStylesheet('css', 'components', 'status-indicator.css');
    const declared = (body, property) =>
        body?.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`))?.[1].trim();

    it('fades the icon and the name as an unavailable tile, the state left out', () => {
        const unavailable = cssRuleBody(tile, '.config-tile.unavailable > .service-body');
        for (const part of ['.lib-src-ic', '.lib-src-name']) {
            const body = cssRules(lib).find(r => r.selectors.includes(`.lib-src-input.off ${part}`))?.body;
            expect(declared(body, 'opacity')).toBe(declared(unavailable, 'opacity'));
            expect(declared(body, 'filter')).toBe(declared(unavailable, 'filter'));
        }
        // The ring and the word must stay readable: nothing fades the indicator.
        expect(lib).not.toMatch(/\.lib-src-input\.off[^{]*(ag-status-indicator|service-state)/);
    });

    it('hands the row\'s height down to each tile, whatever lines it has', () => {
        // The grid stretched the card, not the tile inside: one with a line less stood
        // shorter than its neighbour. The card must be a grid box to pass it on.
        const host = cssRuleBody(lib, '.lib-src-inputs > ag-library-source-card');
        expect(declared(host, 'display')).toBe('grid');
        // Nothing may undo the stretch on the tile itself, in any of its states.
        const onTile = cssRules(lib).filter(r => r.selectors.some(s => /\.lib-src-input(\.[\w-]+)*$/.test(s)));
        expect(onTile.length).toBeGreaterThan(0);
        for (const { body } of onTile) {
            expect(declared(body, 'align-self')).toBeUndefined();
            expect(declared(body, 'height')).toBeUndefined();
        }
    });

    it('cuts a long name short rather than push its tile out of its cell', () => {
        // The card's one column must be allowed to shrink below the tile's whole name: an
        // implicit `auto` column grew to it, the name was no longer cut short and the tile
        // ran past its cell on a narrow screen.
        const host = cssRuleBody(lib, '.lib-src-inputs > ag-library-source-card');
        expect(declared(host, 'grid-template-columns')).toMatch(/^minmax\(0,\s*1fr\)$/);
    });

    it('draws an empty ring in the grey of the filled dot at rest', () => {
        const ring = cssRuleBody(dots, '.profile-status-dot.off');
        const rest = cssRuleBody(dots, '.profile-status-dot.down');
        expect(declared(ring, 'background')).toBe('transparent');
        expect(declared(ring, 'box-shadow')).toContain(declared(rest, 'background'));
    });
});

describe('AgLibrarySourceCard — a Pro source on a Starter box', () => {
    const markup = flat;

    const card = (locked, node = { id: 'src_qobuz', name: 'Qobuz', kind: 'streaming', status: 'idle' }) => {
        const el = Object.create(AgLibrarySourceCard.prototype);
        Object.assign(el, { node, active: false, locked, zoneDisplayName: '' });
        el.dispatchEvent = vi.fn();
        return el;
    };

    it('shows the Pro padlock in place of its state', () => {
        const drawn = markup(card(true).render());
        expect(drawn).toContain('<ag-pro-lock>');
        expect(drawn).not.toContain('<ag-status-indicator');
    });

    it('shows its state when it is not locked, while it plays', () => {
        const drawn = markup(card(false, { id: 'src_qobuz', name: 'Qobuz', kind: 'streaming', status: 'active' }).render());
        expect(drawn).toContain('<ag-status-indicator');
        expect(drawn).not.toContain('<ag-pro-lock>');
    });

    it('wears the Pro tint when locked, and only then', () => {
        // The tint itself is the brand colour's, pinned in js/pro-tint.test.js.
        expect(markup(card(true).render())).toMatch(/class="lib-src-card[^"]*\blib-src-card--locked\b/);
        expect(markup(card(false).render())).not.toContain('lib-src-card--locked');
    });

    it('opens the licence panel on a tap, and selects nothing', async () => {
        const tabs = document.createElement('ag-tabs');
        tabs.selectTab = vi.fn();
        document.body.appendChild(tabs);
        try {
            const el = card(true);
            el._onTap();
            expect(tabs.selectTab).toHaveBeenCalledWith('admin', { keepOpen: false });
            expect(el.dispatchEvent).not.toHaveBeenCalled();
        } finally {
            tabs.remove();
        }
    });

    it('selects nothing of Roon either: Roon is Pro', () => {
        const el = card(true, { id: 'src_mono-sgen', name: 'Roon', kind: 'roon', status: 'idle' });
        el._onTap();
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });
});

describe('AgLibrarySourceCard — Roon is selected straight away', () => {
    // Its zones unfolded under the card, mixing where to hear with what to hear: they are
    // Roon's outputs, in the Outputs tab (ag-roon-zone-list). The page takes the zone the
    // player shows when Roon is picked without one.
    const roon = (extra = {}) => {
        const el = Object.create(AgLibrarySourceCard.prototype);
        Object.assign(el, {
            node: { id: 'src_mono-sgen', name: 'Roon', kind: 'roon', status: 'idle' },
            active: false, locked: false, zoneDisplayName: '', ...extra,
        });
        el.dispatchEvent = vi.fn();
        return el;
    };

    it('a tap selects Roon, without a zone', () => {
        const el = roon();
        el._onTap();
        const sent = el.dispatchEvent.mock.calls[0][0];
        expect(sent.type).toBe('source-select');
        expect(sent.detail).toEqual({ sourceId: 'src_mono-sgen', zoneId: '', zoneDisplayName: '' });
    });

    it('unfolds nothing: no chevron, no zone', () => {
        const drawn = flat(roon().render());
        expect(drawn).not.toContain('lib-src-chevron');
        expect(drawn).not.toContain('zone');
    });

    it('names the zone the player shows under the active card, the source until it is known', () => {
        expect(flat(roon({ active: true, zoneDisplayName: 'digital' }).render()))
            .toContain('<span class="lib-src-desc">digital</span>');
        expect(flat(roon({ active: true }).render())).toContain('<span class="lib-src-desc">Roon</span>');
    });
});

describe('AgLibrarySourceCard — a streaming service not signed in yet', () => {
    // The box lists Qobuz, Tidal and HIGHRESAUDIO only once signed in: the Sources tab
    // shows the others as cards that lead to their account in Manage.
    const card = (extra = {}) => {
        const el = Object.create(AgLibrarySourceCard.prototype);
        Object.assign(el, {
            node: { id: 'src_tidal', name: 'Tidal', kind: 'streaming', pro: true },
            active: false, locked: false, signIn: true, zoneDisplayName: '', ...extra,
        });
        el.dispatchEvent = vi.fn();
        return el;
    };

    it('says "Sign in" in place of its state', () => {
        const drawn = flat(card().render());
        expect(drawn).toContain('<span class="lib-src-signin">Sign in</span>');
        expect(drawn).not.toContain('<ag-status-indicator');
        expect(drawn).toContain('Tidal');
    });

    it('opens Manage on its account on a tap, and selects nothing', () => {
        const el = card();
        el._onTap();
        expect(el.dispatchEvent).toHaveBeenCalledOnce();
        const sent = el.dispatchEvent.mock.calls[0][0];
        expect(sent.type).toBe('lib-manage');
        expect(sent.bubbles).toBe(true);
        expect(sent.detail).toEqual({ section: 'src_tidal' });
    });

    it('keeps its padlock on a Starter box, which leads to the licence and not to Manage', () => {
        const el = card({ locked: true });
        const drawn = flat(el.render());
        expect(drawn).toContain('<ag-pro-lock>');
        expect(drawn).not.toContain('Sign in');
        el._onTap();
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });

    it('is never said of a source the box lists', () => {
        const drawn = flat(card({ signIn: false }).render());
        expect(drawn).not.toContain('Sign in');
        expect(drawn).not.toContain('lib-src-signin');
        expect(flat(card({ signIn: false, node: { id: 'src_tidal', name: 'Tidal', kind: 'streaming', status: 'active' } })
            .render())).toContain('label="Playing"');
    });
});
