/**
 * Unit tests for ag-airplay-renderer-card.js.
 *
 * Covers:
 * - needsAccess() / asksFor() / airplayLine(): what a speaker asks for, and the line under
 *   its name — its AirPlay, what it asks for, its address
 * - _load(): the AirPlay speakers out of GET /player/outputs, the selected one's state
 * - _select(): the id alone sent; a code or a password asked for first, then selected
 * - a refusal of the core shown as it words it
 * - _disconnect(): the music back to the box, on the output it had (the base class's)
 * - render: rows as the card's mode wants them (Outputs tab or Manage), Pair / Password on
 *   the selected speaker in the Outputs tab, search results (Manage), the address on every row
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} addController() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
    render: vi.fn(),
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn(), apiPost: vi.fn() }));
vi.mock('../../ag-icons.js', () => ({ iconWifi: '', iconAirplay: '' }));
vi.mock('../atoms/ag-status-indicator.js', () => ({}));
vi.mock('./ag-volume-popover.js', () => ({}));
vi.mock('./ag-airplay-access-dialog.js', () => ({}));
vi.mock('../../library-store.js', () => ({ subscribeAirPlayRendererStatus: vi.fn(() => vi.fn()) }));
vi.mock('../../ui-helpers.js', () => ({ confirmRemoval: vi.fn(async () => false), showToast: vi.fn() }));

import { apiGet, apiPut, apiDelete } from '../../api.js';
import { showToast } from '../../ui-helpers.js';
import { subscribeAirPlayRendererStatus } from '../../library-store.js';
import {
    AgAirPlayRendererCard, airplayVersion, needsAccess, asksFor, airplayLine,
} from './ag-airplay-renderer-card.js';
import { AUDIO_OUTPUT_CHANGED } from './network-speaker-rows.js';

// Not selected, so unreachable as the core reports it, whether on or not.
const HOMEPOD = { id: '4AB9FE9F3492', type: 'airplay_renderer', name: 'Kitchen HomePod',
                  friendly_name: 'Kitchen HomePod', host: '192.0.2.65', airplay2: true, access: 'open',
                  access_granted: true, reachable: false, active: false };
const TV = { ...HOMEPOD, id: 'D2C23D4888AD', name: 'AD TV', friendly_name: 'AD TV',
             host: '192.0.2.46', access: 'pin', access_granted: false };
const BOX = { ...HOMEPOD, id: 'B827EB000001', name: 'audiogravity', friendly_name: 'audiogravity',
              host: '192.0.2.88', airplay2: false, access: 'password', access_granted: false };
const DAC = { id: 'mpd_0', type: 'mpd_output', name: 'Abacus', output_id: 0, active: true };

/** A bare instance, no constructor: the swipe controller is stubbed. */
function makeEl(overrides = {}) {
    const el = Object.create(AgAirPlayRendererCard.prototype);
    Object.assign(el, {
        _known: [], _status: null, _volume: null, _loading: false,
        _loaded: true, _scanning: false, _discovered: null, _switching: null, _asking: null,
        _swipe: { styleFor: () => '', swiping: false, start() {}, move() {}, end() {} },
    }, overrides);
    return el;
}

/** Recursively stringify a Lit template tree. */
function str(tpl) {
    if (tpl == null) return '';
    if (Array.isArray(tpl)) return tpl.map(str).join('');
    if (typeof tpl !== 'object') return String(tpl);
    const parts = tpl.strings ?? [];
    const vals  = tpl.values ?? [];
    let out = '';
    parts.forEach((s, i) => { out += s; if (i < vals.length) out += str(vals[i]); });
    return out;
}

/** The template values that are functions, in order: the listeners a template binds. */
function listeners(tpl, out = []) {
    if (tpl == null || typeof tpl !== 'object') return out;
    if (Array.isArray(tpl)) { tpl.forEach(t => listeners(t, out)); return out; }
    for (const v of tpl.values ?? []) {
        if (typeof v === 'function') out.push(v);
        else listeners(v, out);
    }
    return out;
}

beforeEach(() => {
    vi.clearAllMocks();
    apiPut.mockResolvedValue({});
    apiGet.mockResolvedValue([]);
});

describe('what a speaker asks for', () => {
    it.each([
        [{ access: 'open', access_granted: true }, false],
        [{ access: 'pin', access_granted: false }, true],
        [{ access: 'pin', access_granted: true }, false],
        [{ access: 'password', access_granted: false }, true],
        [{ access: 'password', access_granted: true }, false],
        [{ access: 'unsupported', access_granted: false }, false],  // nothing to give: the core says no
        [null, false],
    ])('%o needs access: %s', (speaker, expected) => {
        expect(needsAccess(speaker)).toBe(expected);
    });

    it('the line says its AirPlay, what it asks for that the box does not hold, then its address', () => {
        expect(airplayLine(TV)).toBe('AirPlay 2\u00A0· asks for a code\u00A0· 192.0.2.46');
        expect(airplayLine({ ...TV, access_granted: true })).toBe('AirPlay 2\u00A0· 192.0.2.46');
        expect(airplayLine(BOX)).toBe('AirPlay\u00A0· asks for a password\u00A0· 192.0.2.88');
        expect(airplayLine({ access: 'unsupported' })).toBe('AirPlay\u00A0· not supported');
        expect(airplayLine(HOMEPOD)).toBe('AirPlay 2\u00A0· 192.0.2.65');
    });

    it('says nothing of what the box already holds', () => {
        expect(asksFor(TV)).toBe('asks for a code');
        expect(asksFor({ ...TV, access_granted: true })).toBe('');
        expect(asksFor({ access: 'unsupported', access_granted: false })).toBe('not supported');
        expect(asksFor(HOMEPOD)).toBe('');
        expect(asksFor(null)).toBe('');
    });

    it('a speaker\'s AirPlay: AirPlay 2, or the first version', () => {
        expect(airplayVersion(HOMEPOD)).toBe('AirPlay 2');
        expect(airplayVersion(BOX)).toBe('AirPlay');
        expect(airplayVersion({})).toBe('AirPlay');
        expect(airplayVersion(null)).toBe('AirPlay');
    });
});

describe('AgAirPlayRendererCard._load', () => {
    it('keeps the AirPlay speakers, and reads the selected one', async () => {
        apiGet.mockImplementation(async (url) => url === '/player/outputs'
            ? [DAC, { ...HOMEPOD, active: true }, { id: 'cast-1', type: 'cast_renderer' }]
            : { volume: 42, transport_state: 'PLAYING' });
        const el = makeEl();
        await el._load();
        expect(el._known.map(s => s.id)).toEqual(['4AB9FE9F3492']);
        expect(apiGet).toHaveBeenCalledWith('/airplay-renderer/4AB9FE9F3492/status');
        expect(el._volume).toBe(42);
    });

    it('hears its own kind\'s status event', () => {
        expect(AgAirPlayRendererCard.subscribeStatus).toBe(subscribeAirPlayRendererStatus);
    });
});

describe('AgAirPlayRendererCard selection', () => {
    it('an open speaker: its id alone, then the change announced', async () => {
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        const el = makeEl({ _discovered: [HOMEPOD] });
        await el._select(HOMEPOD);
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(apiPut).toHaveBeenCalledWith('/airplay-renderer/4AB9FE9F3492/connection',
            { id: '4AB9FE9F3492' });
        expect(heard).toHaveBeenCalledTimes(1);
        expect(el._switching).toBeNull();
        expect(el._discovered).toBeNull();
        expect(el._asking).toBeNull();
    });

    it('the tracks that did not follow are told', async () => {
        apiPut.mockResolvedValueOnce({ id: HOMEPOD.id,
            left_behind: { moved: 100, left: 40, in_box_queue: false } });
        await makeEl()._select(HOMEPOD);
        expect(showToast.mock.calls).toEqual([
            ['warning', 'Only 100 tracks moved', '40 more did not follow.']]);
    });

    it('the selected speaker: nothing sent', async () => {
        const el = makeEl({ _known: [{ ...HOMEPOD, active: true }] });
        await el._select(HOMEPOD);
        expect(apiPut).not.toHaveBeenCalled();
    });

    it.each([['a code', TV], ['a password', BOX]])('%s the box does not hold: asked for first', async (_, speaker) => {
        const el = makeEl();
        await el._select(speaker);
        expect(apiPut).not.toHaveBeenCalled();
        expect(el._asking).toEqual({ speaker, select: true });
    });

    it('once given, the speaker is selected', async () => {
        const el = makeEl({ _asking: { speaker: TV, select: true } });
        await el._onAccessGranted();
        expect(el._asking).toBeNull();
        expect(apiPut).toHaveBeenCalledWith('/airplay-renderer/D2C23D4888AD/connection',
            { id: 'D2C23D4888AD' });
    });

    it('given from the selected speaker\'s card, the list is read again, nothing selected', async () => {
        const el = makeEl({ _asking: { speaker: TV, select: false } });
        el._load = vi.fn();
        await el._onAccessGranted();
        expect(apiPut).not.toHaveBeenCalled();
        expect(el._load).toHaveBeenCalled();
    });

    it('held already: selected straight away', async () => {
        const el = makeEl();
        await el._select({ ...TV, access_granted: true });
        expect(apiPut).toHaveBeenCalledTimes(1);
        expect(el._asking).toBeNull();
    });

    it('a refusal is shown as the core words it, and announces nothing', async () => {
        const reason = 'This AirPlay speaker asks for the pairing of the first Apple TVs, which is not supported.';
        apiPut.mockRejectedValueOnce(Object.assign(new Error(reason), { status: 422, detail: reason }));
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        const el = makeEl();
        await el._select({ ...HOMEPOD, access: 'unsupported', access_granted: false });
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(showToast).toHaveBeenCalledWith('error', 'Not selected', reason);
        expect(heard).not.toHaveBeenCalled();
        expect(el._switching).toBeNull();
    });

    it('disconnect deselects the speaker through its own route, and enables no output of the box', async () => {
        apiGet.mockResolvedValue([{ ...DAC, name: 'analog', active: false },
                                  { ...DAC, id: 'mpd_1', output_id: 1, active: false }]);
        const el = makeEl({ _known: [{ ...HOMEPOD, active: true, reachable: true }] });
        await el._disconnect('4AB9FE9F3492');
        expect(apiDelete).toHaveBeenCalledWith('/airplay-renderer/4AB9FE9F3492/connection');
        expect(apiPut).not.toHaveBeenCalled();
    });
});

describe('AgAirPlayRendererCard render', () => {
    it('nothing before the first load ends', () => {
        expect(makeEl({ _loading: true, _loaded: false }).render()).toBeNull();
    });

    it('in the Outputs tab: the selected speaker shows Disconnect, a tap on another plays there', () => {
        const el = makeEl({ mode: 'choose', _known: [{ ...HOMEPOD, active: true, reachable: true }, TV],
                            _status: { transport_state: 'PLAYING' }, _volume: 20 });
        const out = str(el.render());
        expect(out).toContain('Kitchen HomePod');
        // The selected speaker's word; its AirPlay and its address stay under its name,
        // where its transport went in lowercase.
        expect(out).toContain('Playing');
        expect(out).not.toContain('playing');
        expect(out).toContain('AirPlay 2\u00A0· 192.0.2.65</div>');
        expect(out).toContain('Disconnect');
        expect(out).toContain('AD TV');
        expect(out).toContain('AirPlay 2\u00A0· asks for a code');
        expect(out).toContain('lib-rdr-row');
        expect(out).not.toContain('ag-swipe-wrap');
        expect(out).not.toContain('Scan AirPlay speakers');
        expect(out).not.toContain('Pair');
        expect(out).not.toContain('Password');
    });

    it('in Manage: the selected speaker is only shown — no Pair there — the others are swipeable', () => {
        const el = makeEl({ mode: 'manage', _known: [{ ...TV, active: true }, HOMEPOD] });
        const out = str(el.render());
        expect(out).toContain('AD TV');
        expect(out).toContain('Kitchen HomePod');
        expect(out).not.toContain('Disconnect');
        // Pairing is the Outputs tab's, beside Disconnect: Manage only finds and forgets.
        expect(out).not.toContain('Pair');
        expect(out).toContain('ag-swipe-wrap');
        expect(out).toContain('Scan AirPlay speakers');
    });

    it('a speaker not selected says its AirPlay, what it asks for and its address, never that it is offline', () => {
        const out = str(makeEl({ _known: [HOMEPOD, BOX] }).render());
        expect(out).toContain('<div class="lib-hqp-desc">AirPlay 2\u00A0· 192.0.2.65</div>');
        expect(out).toContain('<div class="lib-hqp-desc">AirPlay\u00A0· asks for a password\u00A0· 192.0.2.88</div>');
        expect(out).not.toMatch(/available|offline/);
    });

    it('the selected speaker that has lost its pairing offers Pair, which asks for the code', () => {
        const el = makeEl({ _known: [{ ...TV, active: true }] });
        const card = el._renderSpeakerRow(el._known[0]);
        expect(str(card)).toContain('Pair');
        const action = el._renderAccessAction(el._known[0]);
        listeners(action)[0]({ stopPropagation() {} });
        expect(el._asking).toEqual({ speaker: el._known[0], select: false });
    });

    it('a paired one offers nothing more', () => {
        const el = makeEl();
        expect(el._renderAccessAction({ ...TV, active: true, access_granted: true })).toBeNull();
        expect(el._renderAccessAction({ ...HOMEPOD, active: true })).toBeNull();
    });

    it('a password one always offers Password: a wrong one cannot be told from a busy receiver', () => {
        const el = makeEl();
        expect(str(el._renderAccessAction({ ...BOX, active: true, access_granted: true }))).toContain('Password');
        expect(str(el._renderAccessAction({ ...BOX, active: true }))).toContain('Password');
    });

    it('a search lists only the speakers not known yet, with what each is and asks for', () => {
        const el = makeEl({ _known: [HOMEPOD],
                            _discovered: [{ ...HOMEPOD, airplay2: true }, { ...TV, airplay2: true },
                                          { ...BOX, airplay2: false }] });
        const out = str(el._renderScanSection());
        expect(out).toContain('AD TV');
        expect(out).toContain('AirPlay 2\u00A0· asks for a code\u00A0· 192.0.2.46');
        expect(out).toContain('AirPlay\u00A0· asks for a password\u00A0· 192.0.2.88');
        expect(out.match(/Kitchen HomePod/g)).toBeNull();
    });

    it('every speaker says its address: two of one name are told apart, and one alone says it too', () => {
        const other = { ...BOX, id: 'B827EB000002', host: '192.0.2.89', access: 'open', access_granted: true };
        // In Manage, where a search lists what it found beside the speakers known.
        const out = str(makeEl({ mode: 'manage', _known: [BOX], _discovered: [other] }).render());
        expect(out).toContain('AirPlay\u00A0· asks for a password\u00A0· 192.0.2.88');
        expect(out).toContain('AirPlay\u00A0· 192.0.2.89');
        // The address no longer waits for another speaker of the same name.
        expect(str(makeEl({ _known: [HOMEPOD] }).render())).toContain('AirPlay 2\u00A0· 192.0.2.65');
    });

    it('a search that found nothing new says so', () => {
        expect(str(makeEl({ _discovered: [] })._renderScanSection()))
            .toContain('No AirPlay speaker found on the network');
        expect(str(makeEl({ _known: [HOMEPOD], _discovered: [HOMEPOD] })._renderScanSection()))
            .toContain('No new AirPlay speaker found');
    });

    it('a search that failed says why, not that nothing was found', async () => {
        const reason = 'The search failed: avahi, which the box searches with, does not answer';
        apiGet.mockRejectedValueOnce(Object.assign(new Error(reason), { status: 503, detail: reason }));
        const el = makeEl();
        await el._scan();
        const out = str(el._renderScanSection());
        expect(out).toContain(reason);
        expect(out).not.toContain('No AirPlay speaker found');
    });

    it('the dialog opens for the speaker asked about, and closes when dismissed', () => {
        const el = makeEl({ _asking: { speaker: TV, select: true } });
        const dialog = el._renderDialog();
        expect(dialog.values[0]).toBe(TV);
        expect(dialog.values[1]).toBe(true);
        dialog.values[3]();                    // access-close
        expect(el._asking).toBeNull();
        expect(makeEl()._renderDialog().values[1]).toBe(false);
    });
});
