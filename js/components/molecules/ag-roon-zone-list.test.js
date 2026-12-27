/**
 * Unit tests for ag-roon-zone-list.js — Roon's zones, in the Outputs tab.
 *
 * Pinned: the zone chosen is checked; a tap on a zone names it, by id and name, the one
 * chosen too; the rows are real buttons; no zone gives the Roon status panel, which reads
 * the zones again once Roon answers, and stays in place while they are — replaced by
 * "Loading zones…", it was mounted again, said "connected" again, and the zones were read
 * in a loop; the zones are read again, past the store's cache, when the list comes back on
 * screen; while it stays there, what the box sends is shown, with no question. "Move here"
 * moves the music that is heard, to the zone it stands on, which is then chosen, unless
 * another was meanwhile — asked first when that zone plays; refused, the core's reason is
 * told and nothing is chosen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    // The icon library builds its glyphs with the svg tag at import time.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
const getRoonZones = vi.fn();
/** What the box sends reaches the list through `box.send`, null while nobody follows. */
const box = vi.hoisted(() => ({ send: null }));
vi.mock('../../library-store.js', () => ({
    getRoonZones: (...a) => getRoonZones(...a),
    subscribeRoonZones: (cb) => { box.send = cb; return () => { box.send = null; }; },
}));
vi.mock('./ag-roon-status.js', () => ({}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));
vi.mock('../../ui-helpers.js', () => ({ showConfirm: vi.fn(), showToast: vi.fn() }));

import { AgRoonZoneList, zoneStateWord, zoneToMove } from './ag-roon-zone-list.js';
import { apiPost } from '../../api.js';
import { showConfirm, showToast } from '../../ui-helpers.js';
import { flat, readStylesheet, cssRuleBody } from '../../test-utils.js';

const ZONES = [
    { zone_id: 'z1', display_name: 'Living room', state: 'playing' },
    { zone_id: 'z2', display_name: 'Office', state: 'paused' },
];

function makeEl(overrides = {}) {
    const el = Object.create(AgRoonZoneList.prototype);
    Object.assign(el, { zoneId: '', visible: false, _zones: [], _loaded: false, _move: null, ...overrides });
    el.dispatchEvent = vi.fn();
    return el;
}

beforeEach(() => {
    getRoonZones.mockReset();
    vi.clearAllMocks();
});

describe('the zones', () => {
    it('checks the zone chosen, and only it', () => {
        const rows = flat(makeEl({ _zones: ZONES, zoneId: 'z2' }).render()).split('class="lib-zone-row ').slice(1);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toContain('Living room');
        expect(rows[0]).not.toMatch(/^active"|aria-current=true/);
        expect(rows[1]).toContain('Office');
        expect(rows[1]).toMatch(/^active"/);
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
        expect(flat(makeEl({ _zones: ZONES }).render())).toContain('<button type="button" class="lib-zone-choose plain-btn');
    });

    it('names the zone tapped, by id and name', () => {
        const el = makeEl({ _zones: ZONES, zoneId: 'z1' });
        el._select(ZONES[1]);
        const sent = el.dispatchEvent.mock.calls[0][0];
        expect(sent.type).toBe('zone-select');
        expect(sent.bubbles).toBe(true);
        expect(sent.detail).toEqual({ zoneId: 'z2', zoneDisplayName: 'Office' });
    });

    it('names the zone already chosen too: the player may show another since', () => {
        // Music started on this box takes the player back, and that tap did nothing.
        const el = makeEl({ _zones: ZONES, zoneId: 'z1' });
        el._select(ZONES[0]);
        expect(el.dispatchEvent.mock.calls.map(([sent]) => sent.detail.zoneId)).toEqual(['z1']);
    });
});

describe('Move here: the music goes on in another zone', () => {
    const [LIVING, OFFICE] = ZONES;   // the living room plays, the office is paused
    const KITCHEN = { zone_id: 'z3', display_name: 'Kitchen', state: 'stopped' };
    const HOUSE = [LIVING, OFFICE, KITCHEN];

    /** What the buttons on screen say, for a screen reader: the word, then the two zones. */
    const buttons = (el) => [...flat(el.render()).matchAll(/aria-label="([^"]*)"/g)].map(([, label]) => label);

    /** Press the button of a zone, as drawn; its promise ends with the move. */
    function press(el, zone) {
        const from = el._move?.from ?? zoneToMove(el._zones, el.zoneId);
        const button = el._renderMoveButton(zone, from);
        return button.values.find((v) => typeof v === 'function')();
    }

    it('stands on every zone but the one the music is in, beside the button that chooses it', () => {
        const el = makeEl({ _zones: HOUSE, zoneId: 'z1' });
        expect(buttons(el)).toEqual(['Move here: Living room to Office', 'Move here: Living room to Kitchen']);
        expect(flat(el.render())).toMatch(/<\/button>\s*<button type="button" class="action-btn compact secondary lib-zone-move /);
    });

    it('is on none when there is no music to move', () => {
        expect(buttons(makeEl({ _zones: [KITCHEN, { ...OFFICE, state: 'stopped' }], zoneId: 'z3' }))).toEqual([]);
    });

    it('asks the box, then chooses the zone: the check mark and the player go with the music', async () => {
        apiPost.mockResolvedValueOnce({ ok: true, chosen: true });
        const el = makeEl({ _zones: HOUSE, zoneId: 'z1' });
        await press(el, KITCHEN);
        expect(apiPost.mock.calls).toEqual([
            ['/library/roon-transfer', { from_zone_id: 'z1', to_zone_id: 'z3' }, false]]);
        expect(el.dispatchEvent.mock.calls.map(([sent]) => [sent.type, sent.detail])).toEqual([
            ['zone-select', { zoneId: 'z3', zoneDisplayName: 'Kitchen' }]]);
        expect([showConfirm, showToast].map((fn) => fn.mock.calls)).toEqual([[], []]);
    });

    it('says "Moving…" meanwhile, whatever Roon says of the two zones, and nothing else can be asked', async () => {
        let answer;
        apiPost.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        const el = makeEl({ _zones: HOUSE, zoneId: 'z1' });
        const done = press(el, KITCHEN);
        const during = ['Move here: Living room to Office', 'Moving…: Living room to Kitchen'];
        expect(buttons(el)).toEqual(during);
        el._show([{ ...LIVING, state: 'paused' }, OFFICE, { ...KITCHEN, state: 'loading' }]);
        expect(buttons(el)).toEqual(during);
        const out = flat(el.render());
        expect(out.match(/aria-disabled=\w+/g)).toEqual(['aria-disabled=true', 'aria-disabled=true']);
        expect(out.match(/lib-zone-move moving"[^>]*>[^<]*/g)).toEqual([expect.stringMatching(/>Moving…$/)]);
        await press(el, OFFICE);
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(el.dispatchEvent).not.toHaveBeenCalled();

        answer({ ok: true, chosen: true });
        await done;
        expect(buttons(el)).toEqual(['Move here: Kitchen to Living room', 'Move here: Kitchen to Office']);
    });

    it('chooses the zone all the same when the check mark came to it first', async () => {
        // The player says the zone chosen as soon as the music is there: before the answer.
        let answer;
        apiPost.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        const el = makeEl({ _zones: HOUSE, zoneId: 'z1' });
        const done = press(el, KITCHEN);
        el.zoneId = 'z3';
        answer({ ok: true, chosen: true });
        await done;
        expect(el.dispatchEvent.mock.calls.map(([sent]) => sent.detail.zoneId)).toEqual(['z3']);
    });

    // The player went to the zone the music reached, seconds after the reader had left for
    // another one (code review, 2026-12-27).
    it.each([
        ['tapped here, the box not having heard of it yet', 'z2', true],
        ['on another screen, as the box says', 'z1', false],
        ['tapped here, as the box says too', 'z2', false],
    ])('leaves the player where the reader has gone meanwhile: %s', async (_where, zoneId, chosen) => {
        let answer;
        apiPost.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        const el = makeEl({ _zones: HOUSE, zoneId: 'z1' });
        const done = press(el, KITCHEN);
        el.zoneId = zoneId;                 // the page's own, once a zone is tapped
        answer({ ok: true, chosen });
        await done;
        expect(el.dispatchEvent).not.toHaveBeenCalled();
        expect(showToast).not.toHaveBeenCalled();
        expect(flat(el.render())).not.toMatch(/Moving…|aria-disabled=true/);
    });

    it('asks first when the zone plays music of its own, and once', async () => {
        const el = makeEl({ _zones: [LIVING, { ...OFFICE, state: 'playing' }], zoneId: 'z1' });
        let answer;
        showConfirm.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        const [office] = el._zones.slice(1);
        const done = press(el, office);
        await press(el, office);
        expect(showConfirm.mock.calls).toEqual([['Move the music to Office?',
            'Office is already playing: the music from Living room will replace it.',
            { okLabel: 'Move', cancelLabel: 'Cancel' }]]);
        expect(buttons(el)).toEqual(['Move here: Living room to Office']);   // not under way yet
        answer(false);
        await done;
        expect(apiPost).not.toHaveBeenCalled();
        expect(el.dispatchEvent).not.toHaveBeenCalled();

        showConfirm.mockResolvedValueOnce(true);
        apiPost.mockResolvedValueOnce({ ok: true, chosen: true });
        await press(el, office);
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(el.dispatchEvent).toHaveBeenCalledTimes(1);
    });

    it('tells why the music did not move, chooses nothing, and can be pressed again', async () => {
        vi.spyOn(console, 'error').mockImplementationOnce(() => {});
        apiPost.mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { detail: 'Roon refused to move the music' }));
        const el = makeEl({ _zones: HOUSE, zoneId: 'z1' });
        await press(el, KITCHEN);
        expect(showToast.mock.calls).toEqual([['error', 'Move failed', 'Roon refused to move the music']]);
        expect(el.dispatchEvent).not.toHaveBeenCalled();
        expect(flat(el.render())).not.toMatch(/Moving…|aria-disabled=true/);
    });
});

describe('zoneToMove: the music that is heard', () => {
    /** The zone found among zones a, b and c, in the states given, one of them chosen. */
    const found = (states, chosen) => zoneToMove(
        states.map((state, i) => ({ zone_id: 'abc'[i], state })), chosen)?.zone_id ?? null;

    it.each([
        ['the one chosen, while it plays', ['playing', 'playing', 'paused'], 'b', 'b'],
        ['the only one that plays, when it is not the one chosen', ['paused', 'stopped', 'playing'], 'a', 'c'],
        ['one about to play', ['paused', 'loading', 'stopped'], 'a', 'b'],
        ['the one chosen, paused, when nothing plays', ['paused', 'paused', 'stopped'], 'b', 'b'],
        ['none when several play, and not the one chosen', ['playing', 'playing', 'paused'], 'c', null],
        ['none when nothing plays and the one chosen is stopped', ['paused', 'stopped', 'stopped'], 'b', null],
        ['none when nothing plays and none is chosen', ['paused', 'stopped', 'stopped'], '', null],
        ['Roon\'s word whatever its case', ['PLAYING', 'stopped', 'stopped'], '', 'a'],
        ['none without zones', [], 'a', null],
    ])('%s', (_, states, chosen, zone) => {
        expect(found(states, chosen)).toBe(zone);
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

describe('what the box sends', () => {
    /** The list on the page, its first reading answered: the office paused. */
    async function shown(overrides = {}) {
        getRoonZones.mockResolvedValue([ZONES[1]]);
        const el = makeEl({ visible: true, ...overrides });
        el.connectedCallback();
        await vi.waitFor(() => expect(el._loaded).toBe(true));
        return el;
    }

    it('puts a zone started since on "Playing", with no question', async () => {
        const el = await shown();
        expect(flat(el.render())).toMatch(/<span class="lib-zone-state\s*">Paused<\/span>/);
        box.send({ zones: [{ ...ZONES[1], state: 'playing' }] });
        expect(flat(el.render())).toContain('<span class="lib-zone-state playing">Playing</span>');
        expect(getRoonZones).toHaveBeenCalledTimes(1);   // the mount's
    });

    it('gives the place to the status panel once Roon is gone, and back to the zones', async () => {
        const el = await shown();
        box.send({ zones: [] });
        expect(flat(el.render())).toContain('<ag-roon-status');
        box.send({ zones: ZONES });
        const out = flat(el.render());
        expect(out).toContain('Living room');
        expect(out).not.toContain('<ag-roon-status');
    });

    it('stands for the first reading, when it comes first', () => {
        const el = makeEl({ visible: true });
        pendingReading();
        el.connectedCallback();
        box.send({ zones: ZONES });
        expect(flat(el.render())).toContain('Living room');
        expect(el._loaded).toBe(true);
    });

    it('is left while the list is hidden: the status panel would look for Roon for nobody', async () => {
        const el = await shown({ visible: false });
        box.send({ zones: [] });
        expect(flat(el.render())).toContain('Office');
    });

    it('is no longer followed once the list has left the page', async () => {
        const el = await shown();
        el.disconnectedCallback();
        expect(box.send).toBeNull();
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
