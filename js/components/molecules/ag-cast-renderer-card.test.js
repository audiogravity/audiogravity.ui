/**
 * Unit tests for ag-cast-renderer-card.js.
 *
 * Covers:
 * - _load(): the Cast speakers out of GET /player/outputs
 * - _select() / _disconnect(): the requests sent, and the change announced; Disconnect
 *   enables no output of the box, which plays again on the one it had
 * - _onStatusEvent(): the selected speaker's state, kept in the list
 * - a swiped speaker is removed only once confirmed
 * - render: rows, as the card's mode wants them (Outputs tab or Manage), search results,
 *   nothing found; the line under the name, known or found: "Google Cast" and the address
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} addController() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));
vi.mock('../../ag-icons.js', () => ({ iconWifi: '', iconSpeaker: '' }));
vi.mock('../atoms/ag-status-indicator.js', () => ({}));
vi.mock('./ag-volume-popover.js', () => ({}));
vi.mock('../../library-store.js', () => ({ subscribeCastRendererStatus: vi.fn(() => vi.fn()) }));
vi.mock('../../ui-helpers.js', () => ({ confirmRemoval: vi.fn(async () => false), showToast: vi.fn() }));

import { apiGet, apiPut, apiDelete } from '../../api.js';
import { confirmRemoval, showToast } from '../../ui-helpers.js';
import { AgCastRendererCard } from './ag-cast-renderer-card.js';
import { AUDIO_OUTPUT_CHANGED, announceOutputChange } from './network-speaker-rows.js';

const SALON = { id: 'cast-1', type: 'cast_renderer', name: 'Salon', friendly_name: 'Salon',
                model_name: 'Google Nest Mini', host: '192.0.2.30', port: 8009,
                reachable: true, active: false };
const DAC = { id: 'mpd_0', type: 'mpd_output', name: 'Abacus', output_id: 0, active: true };

/** A bare instance, no constructor: the swipe controller is stubbed. */
function makeEl(overrides = {}) {
    const el = Object.create(AgCastRendererCard.prototype);
    Object.assign(el, {
        _known: [], _status: null, _volume: null, _loading: false,
        _loaded: true, _scanning: false, _discovered: null, _switching: null,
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

beforeEach(() => {
    vi.clearAllMocks();
});

describe('AgCastRendererCard._load', () => {
    it('keeps the Cast speakers, and reads the selected one', async () => {
        apiGet.mockImplementation(async (url) => url === '/player/outputs'
            ? [DAC, { ...SALON, active: true }, { id: 'uuid:r', type: 'upnp_renderer' }]
            : { volume: 42, transport_state: 'PLAYING' });
        const el = makeEl();
        await el._load();
        expect(el._known.map(s => s.id)).toEqual(['cast-1']);
        expect(apiGet).toHaveBeenCalledWith('/cast-renderer/cast-1/status');
        expect(el._volume).toBe(42);
        expect(el._loading).toBe(false);
    });

    it('forgets a stale status when no speaker is selected', async () => {
        apiGet.mockResolvedValue([DAC, SALON]);
        const el = makeEl({ _status: { volume: 3 }, _volume: 3 });
        await el._load();
        expect(el._status).toBeNull();
        expect(el._volume).toBeNull();
    });

    it('a failed load leaves empty lists', async () => {
        apiGet.mockRejectedValue(new Error('down'));
        const el = makeEl({ _known: [SALON] });
        await el._load();
        expect(el._known).toEqual([]);
        expect(el._loading).toBe(false);
    });
});

// Manage stays mounted once opened, and asks its cards to read again when shown again —
// through the base every speaker card shares (network-speaker-card.js).
describe('AgCastRendererCard.reload — Manage shown again', () => {
    it('reads the speakers again, the rows and the last search kept on screen', async () => {
        const found = [{ id: 'cast-2', friendly_name: 'Kitchen' }];
        let rowsShown;
        apiGet.mockImplementation(async () => { rowsShown = el._loaded; return [DAC]; });
        const el = makeEl({ _known: [SALON], _discovered: found });
        await el.reload();
        expect(apiGet).toHaveBeenCalledWith('/player/outputs');
        expect(rowsShown).toBe(true);           // no blank card while it reads
        expect(el._known).toEqual([]);          // Salon forgotten from another device
        expect(el._discovered).toBe(found);
    });
});

describe('AgCastRendererCard selection', () => {
    it('selecting sends what the core connects with, and announces the change', async () => {
        apiGet.mockResolvedValue([]);
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        const el = makeEl();
        await el._select(SALON);
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(apiPut).toHaveBeenCalledWith('/cast-renderer/cast-1/connection', {
            id: 'cast-1', friendly_name: 'Salon', model_name: 'Google Nest Mini',
            host: '192.0.2.30', port: 8009,
        });
        expect(heard).toHaveBeenCalledTimes(1);
        expect(el._switching).toBeNull();
    });

    it('the tracks that did not follow are told', async () => {
        apiGet.mockResolvedValue([]);
        apiPut.mockResolvedValueOnce({ id: 'cast-1',
            left_behind: { moved: 100, left: 367, in_box_queue: true } });
        await makeEl()._select(SALON);
        expect(showToast.mock.calls).toEqual([
            ['info', '100 tracks moved', "367 more stay in the box's queue.", 6000]]);
    });

    it('selecting the selected speaker sends nothing', async () => {
        const el = makeEl({ _known: [{ ...SALON, active: true }] });
        await el._select(SALON);
        expect(apiPut).not.toHaveBeenCalled();
    });

    it('a failed selection announces nothing', async () => {
        apiPut.mockRejectedValue(new Error('503'));
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        const el = makeEl();
        await el._select(SALON);
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(heard).not.toHaveBeenCalled();
        expect(el._switching).toBeNull();
    });

    it('a refusal is shown as the core words it: the music could not move there', async () => {
        // The core carries what plays to the speaker chosen; refused, the output that
        // played plays on, and the 503 says why.
        const reason = 'The music could not move there: Google Cast speakers do not play DSD.';
        apiPut.mockRejectedValueOnce(Object.assign(new Error(reason), { status: 503, detail: reason }));
        const el = makeEl();
        await el._select(SALON);
        expect(showToast).toHaveBeenCalledWith('error', 'Not selected', reason);
    });

    it('a refusal without words names the speaker', async () => {
        apiPut.mockRejectedValueOnce(Object.assign(new Error(''), { status: 503, detail: null }));
        const el = makeEl();
        await el._select(SALON);
        expect(showToast).toHaveBeenCalledWith('error', 'Not selected', 'Salon could not be selected.');
    });

    it('disconnect deselects the speaker through its own route, and enables no output of the box', async () => {
        // The box plays again on the output it had, the one the Outputs tab marks. The
        // first of MPD's outputs, enabled here until 2026-12-19, was not that one on a
        // box set up with one output per connector.
        apiGet.mockResolvedValue([{ ...DAC, name: 'analog', active: false },
                                  { ...DAC, id: 'mpd_1', output_id: 1, active: false }]);
        const el = makeEl({ _known: [{ ...SALON, active: true }] });
        await el._disconnect('cast-1');
        expect(apiDelete).toHaveBeenCalledWith('/cast-renderer/cast-1/connection');
        expect(apiPut).not.toHaveBeenCalled();
    });

    it('disconnect reads the list again and tells the other cards', async () => {
        apiGet.mockResolvedValue([SALON]);
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        const el = makeEl({ _known: [{ ...SALON, active: true }], _status: { volume: 30 }, _volume: 30 });
        await el._disconnect('cast-1');
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(heard).toHaveBeenCalledTimes(1);
        expect(el._known[0].active).toBe(false);
        expect([el._status, el._volume, el._switching]).toEqual([null, null, null]);
    });

    it('a failed disconnect announces nothing, and lets the button go', async () => {
        apiDelete.mockRejectedValueOnce(new Error('404'));
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        const el = makeEl({ _known: [{ ...SALON, active: true }] });
        await el._disconnect('cast-1');
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(apiDelete).toHaveBeenCalledWith('/cast-renderer/cast-1/connection');   // the refusal was its
        expect(heard).not.toHaveBeenCalled();
        expect(el._switching).toBeNull();
    });

    it('skips its own announcement, never the other card\'s', () => {
        const el = makeEl();
        el._load = vi.fn();
        el.connectedCallback();
        el._load.mockClear();                       // the load on connecting
        announceOutputChange(el);                   // its own: it has just reloaded
        expect(el._load).not.toHaveBeenCalled();
        el._switching = 'cast-1';                   // even while switching itself
        announceOutputChange({});                   // the UPnP card's
        expect(el._load).toHaveBeenCalledTimes(1);
        el.disconnectedCallback();
    });
});

describe('AgCastRendererCard removal', () => {
    it('a swipe removes nothing unless confirmed', async () => {
        const el = makeEl({ _known: [SALON] });
        await el._onSwipeRemove('cast-1');
        expect(confirmRemoval).toHaveBeenCalledWith('Remove speaker', 'Salon', 'Network speakers');
        expect(apiDelete).not.toHaveBeenCalled();
    });

    it('confirmed, the speaker is forgotten', async () => {
        confirmRemoval.mockResolvedValueOnce(true);
        const el = makeEl({ _known: [SALON] });
        await el._onSwipeRemove('cast-1');
        expect(apiDelete).toHaveBeenCalledWith('/cast-renderer/cast-1');
        expect(el._known).toEqual([]);
    });

    it('forgotten in Manage, the other cards are told: the Outputs tab drops it too', async () => {
        confirmRemoval.mockResolvedValueOnce(true);
        const el = makeEl({ _known: [SALON] });
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        try {
            await el._onSwipeRemove('cast-1');
        } finally {
            window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        }
        expect(heard).toHaveBeenCalledOnce();
        expect(heard.mock.calls[0][0].detail.sender).toBe(el);
    });

    it('refused by the core, tells no one and reads the list back', async () => {
        confirmRemoval.mockResolvedValueOnce(true);
        apiDelete.mockRejectedValueOnce(new Error('boom'));
        const el = makeEl({ _known: [SALON] });
        el._load = vi.fn(async () => {});
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        try {
            await el._onSwipeRemove('cast-1');
        } finally {
            window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        }
        expect(heard).not.toHaveBeenCalled();
        expect(el._load).toHaveBeenCalledOnce();
    });
});

describe('AgCastRendererCard._onStatusEvent', () => {
    it('keeps the state and the volume, and the reachability in the list', () => {
        const el = makeEl({ _known: [{ ...SALON, active: true }] });
        el._onStatusEvent({ renderer_udn: 'cast-1', connected: true, volume: 55, reachable: false });
        expect(el._volume).toBe(55);
        expect(el._known[0].reachable).toBe(false);
    });

    it('a speaker selected from another phone becomes the selected one here', () => {
        const el = makeEl({ _known: [{ ...SALON }, { ...SALON, id: 'cast-2', active: true }] });
        el._onStatusEvent({ renderer_udn: 'cast-1', connected: true, reachable: true });
        expect(el._known.map(s => [s.id, s.active])).toEqual([['cast-1', true], ['cast-2', false]]);
    });

    it('a speaker it does not know yet reloads the list', () => {
        const el = makeEl();
        el._load = vi.fn();
        el._onStatusEvent({ renderer_udn: 'cast-2' });
        expect(el._load).toHaveBeenCalled();
    });

    it('no speaker any more while one is shown selected reloads the list', () => {
        const el = makeEl({ _known: [{ ...SALON, active: true }] });
        el._load = vi.fn();
        el._onStatusEvent({ renderer_udn: null, connected: false });
        expect(el._load).toHaveBeenCalled();
    });

    it('the volume slider sends the selected speaker its volume', async () => {
        const el = makeEl({ _known: [{ ...SALON, active: true }] });
        await el._onVolumeChange({ detail: { volume: 30 } });
        expect(apiPut).toHaveBeenCalledWith('/cast-renderer/cast-1/volume', { volume: 30 });
    });
});

describe('AgCastRendererCard render', () => {
    it('nothing before the first load ends', () => {
        expect(makeEl({ _loading: true, _loaded: false }).render()).toBeNull();
    });

    it('a reload keeps the rows and, in Manage, the search button in place', () => {
        const out = str(makeEl({ mode: 'manage', _loading: true, _known: [SALON] }).render());
        expect(out).toContain('Salon');
        expect(out).toContain('Scan Cast speakers');
    });

    it('in the Outputs tab: the selected speaker shows Disconnect, a tap on another plays there', () => {
        const el = makeEl({ mode: 'choose',
                            _known: [{ ...SALON, active: true }, { ...SALON, id: 'cast-2', friendly_name: 'Bureau' }],
                            _status: { transport_state: 'PLAYING' }, _volume: 20 });
        const out = str(el.render());
        expect(out).toContain('Salon');
        // The selected speaker's word, and no longer its transport again under its name.
        expect(out).toContain('Playing');
        expect(out).not.toContain('playing');
        expect(out).toContain('Disconnect');
        expect(out).toContain('Bureau');
        expect(out).toContain('lib-rdr-row');
        // Nothing is forgotten or searched for here: that is Manage's.
        expect(out).not.toContain('ag-swipe-wrap');
        expect(out).not.toContain('Scan Cast speakers');
        // Whether Bureau is on, the box does not know: nothing is said of it.
        expect(out).not.toMatch(/available|offline/);
    });

    it('the Outputs tab is the default, for a card mounted without a mode', () => {
        const el = new AgCastRendererCard();
        expect(el.mode).toBe('choose');
        expect(el._manages).toBe(false);
    });

    it('in Manage: the selected speaker is only shown, the others are swipeable, and searched for', () => {
        const el = makeEl({ mode: 'manage',
                            _known: [{ ...SALON, active: true }, { ...SALON, id: 'cast-2', friendly_name: 'Bureau' }],
                            _status: { transport_state: 'PLAYING' }, _volume: 20 });
        const out = str(el.render());
        expect(out).toContain('Salon');
        expect(out).toContain('Bureau');
        expect(out).not.toContain('Disconnect');
        expect(out).toContain('ag-swipe-wrap');
        expect(out).toContain('Scan Cast speakers');
        expect(out).not.toMatch(/available|offline/);
    });

    it('a search lists only the speakers not known yet', () => {
        const el = makeEl({ _known: [SALON],
                            _discovered: [SALON, { id: 'cast-3', friendly_name: 'Cuisine', model_name: '' }] });
        const out = str(el._renderScanSection());
        expect(out).toContain('Cuisine');
        expect(out.match(/Salon/g)).toBeNull();
    });

    it('says "Google Cast" and its address under its name, selected or not, as the other speakers do', () => {
        // The UPnP and Cast rows said nothing there, beside AirPlay's "AirPlay 2".
        const line = '<div class="lib-hqp-desc">Google Cast\u00A0· 192.0.2.30</div>';
        expect(str(makeEl({ _known: [SALON] }).render())).toContain(line);
        expect(str(makeEl({ _known: [{ ...SALON, active: true }], _status: { transport_state: 'PLAYING' } })
            .render())).toContain(line);
    });

    it('says of one found what it says of one known: "Google Cast" and its address, not its model', () => {
        const el = makeEl({ _discovered: [{ id: 'cast-3', friendly_name: 'Cuisine',
                                            model_name: 'Google Nest Audio', host: '192.0.2.31', port: 8009 }] });
        const out = str(el._renderScanSection());
        expect(out).toContain('<div class="lib-hqp-desc">Google Cast\u00A0· 192.0.2.31</div>');
        expect(out).not.toContain('Nest Audio');
    });

    it('says "Google Cast" alone when the core holds no address for it', () => {
        const out = str(makeEl({ _discovered: [{ id: 'cast-3', friendly_name: 'Cuisine', model_name: '' }] })
            ._renderScanSection());
        expect(out).toContain('<div class="lib-hqp-desc">Google Cast</div>');
    });

    it('a search that found nothing new says so', () => {
        expect(str(makeEl({ _discovered: [] })._renderScanSection()))
            .toContain('No Cast speaker found on the network');
        expect(str(makeEl({ _known: [SALON], _discovered: [SALON] })._renderScanSection()))
            .toContain('No new Cast speaker found');
    });

    it('a search that failed says why, not that nothing was found', async () => {
        const reason = 'The search failed: avahi, which the box searches with, does not answer';
        apiGet.mockRejectedValueOnce(Object.assign(new Error(reason), { status: 503, detail: reason }));
        const el = makeEl({ _known: [SALON], _discovered: [] });
        await el._scan();
        expect(apiGet.mock.calls[0][0]).toMatch(/^\/cast-renderer\/discover\?timeout=/);
        const out = str(el._renderScanSection());
        expect(out).toContain(reason);
        expect(out).not.toContain('No Cast speaker found');
        expect(out).not.toContain('No new Cast speaker found');
        expect(out).toContain('Scan Cast speakers');
    });

    it('a search that works again no longer shows the failure', async () => {
        apiGet.mockResolvedValueOnce([]);
        const el = makeEl({ _scanError: 'The search failed, please try again' });
        const search = el._scan();
        expect(str(el._renderScanSection())).not.toContain('The search failed');
        await search;
        const out = str(el._renderScanSection());
        expect(out).not.toContain('The search failed');
        expect(out).toContain('No Cast speaker found');
    });
});
