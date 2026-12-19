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

import { AgLibrarySourceCard } from './ag-library-source-card.js';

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

    it('reads "Off" when its software is stopped, with an empty ring and a faded card', () => {
        // Told apart twice (chosen on mock-ups): the indicator's 'off' state draws the
        // ring, the header's 'off' class fades the icon and the name.
        const values = rendered(input({ running: false }));
        expect(values).toContain('Off');
        // Twice: once the indicator's state (the ring), once the header's class (the fade).
        expect(values.filter(v => v === 'off')).toHaveLength(2);
        expect(values).not.toContain('Idle');
        expect(values).not.toContain('down');
    });

    it.each([
        ['running', true],
        ['state unknown', null],
        ['a core that does not send it', undefined],
    ])('reads "Idle" when %s, with the filled grey dot and nothing faded', (_name, running) => {
        const values = rendered(input({ running }));
        expect(values).toContain('Idle');
        expect(values).toContain('down');
        expect(values).not.toContain('Off');
        expect(values).not.toContain('off');
    });

    it('reads "Active" while it plays, whatever an old reading says', () => {
        const values = rendered(input({ status: 'active', running: false }));
        expect(values).toContain('Active');
        expect(values).not.toContain('off');
    });

    it('never says "Off" of a catalogue', () => {
        // Only an input can be switched off from this screen's point of view.
        const values = rendered({ id: 'src_mpd', name: 'Local Library', kind: 'library', status: '', running: false });
        expect(values).not.toContain('Off');
        expect(values).not.toContain('off');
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
            const body = cssRules(lib).find(r => r.selectors.includes(`.lib-src-card-hd.off ${part}`))?.body;
            expect(declared(body, 'opacity')).toBe(declared(unavailable, 'opacity'));
            expect(declared(body, 'filter')).toBe(declared(unavailable, 'filter'));
        }
        // The ring and the word must stay readable: nothing fades the indicator.
        expect(lib).not.toMatch(/\.lib-src-card-hd\.off[^{]*(ag-status-indicator|service-state)/);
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

    it('shows its state when it is not locked', () => {
        const drawn = markup(card(false).render());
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
        expect(drawn).toContain('<ag-status-indicator');
    });
});
