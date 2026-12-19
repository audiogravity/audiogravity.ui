/**
 * Unit tests for ag-roon-zone-list.js — Roon's zones, in the Outputs tab.
 *
 * Pinned: the zone the player shows is checked and a tap on it does nothing; a tap on
 * another names it, by id and name; the rows are real buttons; no zone gives the Roon
 * status panel, which reads the zones again once Roon answers, and stays in place while
 * they are — replaced by "Loading zones…", it was mounted again, said "connected" again,
 * and the zones were read in a loop; the zones are read again, past the store's cache,
 * when the list comes back on screen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    // The icon library builds its glyphs with the svg tag at import time.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
const getRoonZones = vi.fn();
vi.mock('../../library-store.js', () => ({ getRoonZones: (...a) => getRoonZones(...a) }));
vi.mock('./ag-roon-status.js', () => ({}));

import { AgRoonZoneList, zoneStateWord } from './ag-roon-zone-list.js';
import { flat, readStylesheet, cssRuleBody } from '../../test-utils.js';

const ZONES = [
    { zone_id: 'z1', display_name: 'Living room', state: 'playing' },
    { zone_id: 'z2', display_name: 'Office', state: 'paused' },
];

function makeEl(overrides = {}) {
    const el = Object.create(AgRoonZoneList.prototype);
    Object.assign(el, { zoneId: '', visible: false, _zones: [], _loaded: false, ...overrides });
    el.dispatchEvent = vi.fn();
    return el;
}

beforeEach(() => getRoonZones.mockReset());

describe('the zones', () => {
    it('checks the zone the player shows, and only it', () => {
        const rows = flat(makeEl({ _zones: ZONES, zoneId: 'z2' }).render()).split('<button').slice(1);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toContain('Living room');
        expect(rows[0]).not.toContain('active');
        expect(rows[1]).toContain('Office');
        expect(rows[1]).toMatch(/class="lib-zone-row plain-btn active"/);
        expect(rows[1]).toContain('aria-current=true');
    });

    it('says the state of each zone in the library\'s words', () => {
        const out = flat(makeEl({ _zones: ZONES }).render());
        expect(out).toMatch(/<span class="lib-zone-state[^"]*">Playing<\/span>/);
        expect(out).toMatch(/<span class="lib-zone-state[^"]*">Paused<\/span>/);
    });

    it('marks only the zone the sound goes through as playing, for its green', () => {
        const out = flat(makeEl({ _zones: [...ZONES,
            { zone_id: 'z4', display_name: 'Kitchen', state: 'loading' }] }).render());
        expect(out).toContain('<span class="lib-zone-state playing">Playing</span>');
        expect(out).toMatch(/<span class="lib-zone-state\s*">Paused<\/span>/);
        expect(out).toMatch(/<span class="lib-zone-state\s*">Loading…<\/span>/);
    });

    it('says nothing of a stopped zone: the check mark says which one is chosen', () => {
        const out = flat(makeEl({ _zones: [{ zone_id: 'z3', display_name: 'Bedroom', state: 'stopped' }] }).render());
        expect(out).toMatch(/<span class="lib-zone-state\s*"><\/span>/);
        expect(out).not.toMatch(/stopped/i);
    });

    it('paints Playing green and leaves the other words grey', () => {
        const css = readStylesheet('css', 'components', 'library-outputs.css');
        expect(cssRuleBody(css, '.lib-zone-state.playing')).toMatch(/color:\s*var\(--color-success-text\)/);
        expect(cssRuleBody(css, '.lib-zone-state')).toMatch(/color:\s*var\(--text-tertiary\)/);
    });

    it('draws each zone as a real button', () => {
        expect(flat(makeEl({ _zones: ZONES }).render())).toContain('<button type="button" class="lib-zone-row plain-btn');
    });

    it('names the zone tapped, by id and name', () => {
        const el = makeEl({ _zones: ZONES, zoneId: 'z1' });
        el._select(ZONES[1]);
        const sent = el.dispatchEvent.mock.calls[0][0];
        expect(sent.type).toBe('zone-select');
        expect(sent.bubbles).toBe(true);
        expect(sent.detail).toEqual({ zoneId: 'z2', zoneDisplayName: 'Office' });
    });

    it('does nothing on the zone already chosen', () => {
        const el = makeEl({ _zones: ZONES, zoneId: 'z1' });
        el._select(ZONES[0]);
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });
});

/**
 * A reading of the zones that has not answered yet.
 *
 * @returns {{answer: (zones: Array<object>) => void}} Answers it.
 */
function pendingReading() {
    let answer;
    getRoonZones.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    return { answer: (zones) => answer(zones) };
}

describe('no zone', () => {
    it('says "Loading zones…" while the first reading runs', () => {
        const out = flat(makeEl().render());
        expect(out).toContain('Loading zones…');
        expect(out).not.toContain('<ag-roon-status');
    });

    it('gives the Roon status panel the place, not a dead end', () => {
        const out = flat(makeEl({ _loaded: true }).render());
        expect(out).toContain('<ag-roon-status');
        expect(out).not.toContain('No zones');
    });

    it('keeps the status panel in place while the zones are read again', async () => {
        const el = makeEl();
        getRoonZones.mockResolvedValueOnce([]);
        await el.load();
        const before = el.render();
        expect(flat(before)).toContain('<ag-roon-status');

        // What the panel's "connected" asks for: the same template, so Lit keeps the
        // element — mounted afresh, it said "connected" again, and so on.
        const reading = pendingReading();
        const done = el.load({ force: true });
        const during = el.render();
        expect(flat(during)).not.toContain('Loading zones…');
        expect(during.strings).toBe(before.strings);
        reading.answer([]);
        await done;
        expect(el.render().strings).toBe(before.strings);
        expect(getRoonZones).toHaveBeenLastCalledWith({ force: true });
    });

    it('keeps the zones on screen while they are read again', () => {
        const el = makeEl({ _zones: ZONES, _loaded: true });
        pendingReading();
        el.load({ force: true });
        const out = flat(el.render());
        expect(out).not.toContain('Loading zones…');
        expect(out).toContain('Living room');
    });

    it('answers a status panel that says "connected" by reading the zones past the cache', () => {
        const el = makeEl({ _loaded: true });
        el.load = vi.fn();
        const tpl = el.render();
        const onConnected = tpl.values.find((v) => typeof v === 'function');
        onConnected();
        expect(el.load).toHaveBeenCalledWith({ force: true });
    });
});

describe('reading them', () => {
    it('takes what Roon lists, and nothing from a failed reading', async () => {
        const el = makeEl();
        getRoonZones.mockResolvedValueOnce(ZONES);
        await el.load();
        expect(el._zones).toEqual(ZONES);
        expect(el._loaded).toBe(true);
        getRoonZones.mockRejectedValueOnce(new Error('down'));
        await el.load();
        expect(el._zones).toEqual([]);
    });

    it('counts a failed first reading as read: the status panel says why', async () => {
        const el = makeEl();
        getRoonZones.mockRejectedValueOnce(new Error('down'));
        await el.load();
        expect(el._loaded).toBe(true);
        expect(flat(el.render())).toContain('<ag-roon-status');
    });

    it('reads past the cache when the list comes back on screen, not at its first render', () => {
        const el = makeEl({ visible: true });
        el.load = vi.fn();
        el.updated(new Map([['visible', undefined]]));
        expect(el.load).not.toHaveBeenCalled();
        el.updated(new Map([['visible', false]]));
        expect(el.load).toHaveBeenCalledWith({ force: true });
    });

    it('reads them on mount', () => {
        const el = makeEl();
        el.load = vi.fn();
        el.connectedCallback();
        expect(el.load).toHaveBeenCalledTimes(1);
    });
});

describe('zoneStateWord', () => {
    // Roon's own states were shown raw: STOPPED, UNKNOWN, any state Roon may add.
    it.each([
        ['playing', 'Playing'], ['paused', 'Paused'], ['loading', 'Loading…'],
        ['PLAYING', 'Playing'], ['stopped', ''], ['unknown', ''], ['buffering', ''],
        [null, ''], [undefined, ''], ['', ''],
    ])('%s reads as "%s"', (state, word) => {
        expect(zoneStateWord(state)).toBe(word);
    });
});
