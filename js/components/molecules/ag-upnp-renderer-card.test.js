/**
 * Unit tests for ag-upnp-renderer-card.js.
 *
 * Covers:
 * - _onStatusEvent(): SSE updates _status and syncs _known list
 * - render(): the renderers, never the box's own outputs; as the card's mode wants them —
 *   the Outputs tab chooses (a tap plays there), Manage finds and forgets (search, swipe)
 * - Disconnect: the renderer deselected through its own route, no output of the box enabled
 * - _renderRendererRow(): Playing / Paused / nothing at rest / Unreachable — a word only while
 *   something happens or something stands in the way
 * - _renderScanSection(): empty / populated / filters out known renderers
 * - the line under the name, known or found, the box's own renderer's too: "UPnP" and the
 *   address (how it is read from `location`: locationHost, in utils-lit.test.js)
 * - _activeId getter
 * - a swiped renderer is removed only once confirmed
 * - a renderer that refuses to be selected: the core's reason shown, nothing announced
 * - a renderer selected: the change announced, the tracks that did not follow told
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    // addController: the constructor hands the swipe controller to its host.
    LitElement: class { connectedCallback() {} addController() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));
vi.mock('../../ag-icons.js', () => ({ iconWifi: '', iconCast: '', iconOutput: '' }));
vi.mock('../atoms/ag-status-indicator.js', () => ({}));
vi.mock('./ag-volume-popover.js', () => ({}));
vi.mock('../../library-store.js', () => ({ subscribeRendererStatus: vi.fn(() => vi.fn()) }));
// The dialog itself is covered in ui-helpers.test.js; here only the answer matters.
vi.mock('../../ui-helpers.js', () => ({ confirmRemoval: vi.fn(async () => false), showToast: vi.fn() }));

import { apiGet, apiPut, apiDelete } from '../../api.js';
import { AgUpnpRendererCard } from './ag-upnp-renderer-card.js';
import { showToast } from '../../ui-helpers.js';
import { AUDIO_OUTPUT_CHANGED } from './network-speaker-rows.js';

/** Build a minimal AgUpnpRendererCard instance without mounting. */
function makeEl(overrides = {}) {
    const el = Object.create(AgUpnpRendererCard?.prototype ?? {});
    el._known      = [];
    el._status     = null;
    el._volume     = null;
    el._loading    = false;
    el._scanning   = false;
    el._discovered = null;
    el._switching  = null;
    // Bare instance (no constructor) → stub the swipe controller the render path uses.
    el._swipe = { styleFor: () => '', swiping: false, start() {}, move() {}, end() {} };
    Object.assign(el, overrides);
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

/** Every event handler bound in a Lit template tree. */
function listeners(tpl, out = []) {
    if (tpl == null || typeof tpl !== 'object') return out;
    if (Array.isArray(tpl)) { tpl.forEach(t => listeners(t, out)); return out; }
    for (const v of tpl.values ?? []) {
        if (typeof v === 'function') out.push(v);
        else listeners(v, out);
    }
    return out;
}

// ---------------------------------------------------------------------------
// _activeId
// ---------------------------------------------------------------------------

describe('AgUpnpRendererCard._activeId', () => {
    it('returns null when no renderer is active', () => {
        const el = makeEl({ _known: [{ udn: 'uuid:r1', active: false }] });
        expect(el._activeId).toBeNull();
    });

    it('returns the UDN of the active renderer', () => {
        const el = makeEl({ _known: [{ udn: 'uuid:r1', active: true }] });
        expect(el._activeId).toBe('uuid:r1');
    });

    it('returns null when _known is empty', () => {
        const el = makeEl({ _known: [] });
        expect(el._activeId).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// _onStatusEvent
// ---------------------------------------------------------------------------

describe('AgUpnpRendererCard._onStatusEvent()', () => {
    it('updates _status from SSE event', () => {
        const el = makeEl();
        el._onStatusEvent({ connected: true, transport_state: 'PLAYING', renderer_udn: 'uuid:r1', volume: 35 });
        expect(el._status.transport_state).toBe('PLAYING');
        expect(el._volume).toBe(35);
    });

    it('does not update _volume when volume is null in event', () => {
        const el = makeEl({ _volume: 50 });
        el._onStatusEvent({ connected: true, volume: null, renderer_udn: 'uuid:r1' });
        expect(el._volume).toBe(50);
    });

    it('ignores null payload', () => {
        const el = makeEl();
        expect(() => el._onStatusEvent(null)).not.toThrow();
    });

    it('syncs reachable in _known list', () => {
        const el = makeEl({ _known: [{ udn: 'uuid:r1', active: true, reachable: false }] });
        el._onStatusEvent({ renderer_udn: 'uuid:r1', connected: true, reachable: true, volume: null });
        expect(el._known[0].reachable).toBe(true);
    });

    it('clears active flag in _known when connected=false', () => {
        const el = makeEl({ _known: [{ udn: 'uuid:r1', active: true, reachable: true }] });
        el._onStatusEvent({ renderer_udn: 'uuid:r1', connected: false, reachable: false, volume: null });
        expect(el._known[0].active).toBe(false);
    });

    it('does not change other renderers reachable when connected=false', () => {
        const el = makeEl({ _known: [
            { udn: 'uuid:r1', active: true,  reachable: true },
            { udn: 'uuid:r2', active: false, reachable: false },
        ]});
        el._onStatusEvent({ renderer_udn: 'uuid:r1', connected: false, reachable: false, volume: null });
        expect(el._known[1].active).toBe(false);
        expect(el._known[1].reachable).toBe(false);
    });

    it('clears active on all other renderers when connected=true (prevents double-active)', () => {
        const el = makeEl({ _known: [
            { udn: 'uuid:r1', active: true,  reachable: true },
            { udn: 'uuid:r2', active: false, reachable: false },
        ]});
        // r2 becomes the active renderer
        el._onStatusEvent({ renderer_udn: 'uuid:r2', connected: true, reachable: true, volume: null });
        expect(el._known.find(r => r.udn === 'uuid:r2').active).toBe(true);
        // r1 must be deactivated, not left stale
        expect(el._known.find(r => r.udn === 'uuid:r1').active).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// The box's own outputs are not listed here
// ---------------------------------------------------------------------------

describe('AgUpnpRendererCard — the box is not one of its rows', () => {
    // MPD's audio_output blocks were rows of this card, under the names mpd.conf gives
    // them ("analog" on a box set up by AG): the box's connectors now head the Outputs
    // tab, named by the device each feeds.
    it('lists the renderers, and no MPD output', async () => {
        apiGet.mockResolvedValueOnce([
            { id: 'mpd_0', type: 'mpd_output', name: 'analog', reachable: true, active: true, output_id: 0 },
            { udn: 'uuid:r1', type: 'upnp_renderer', friendly_name: 'Living Room', reachable: false, active: false },
        ]);
        const el = makeEl();
        await el._load();
        const out = str(el.render());
        expect(out).toContain('Living Room');
        expect(out).not.toContain('analog');
    });
});

describe('AgUpnpRendererCard — the Outputs tab chooses, Manage finds and forgets', () => {
    const ACTIVE = { udn: 'uuid:r1', friendly_name: 'Living Room', reachable: true, active: true };
    const IDLE   = { udn: 'uuid:r2', friendly_name: 'Bureau', reachable: true, active: false };

    it('in the Outputs tab: no search and nothing to swipe; a tap on a renderer plays there', () => {
        const el = makeEl({ mode: 'choose', _loaded: true, _known: [ACTIVE, IDLE], _selectRenderer: vi.fn() });
        const out = str(el.render());
        expect(out).toContain('Disconnect');
        expect(out).not.toContain('Scan renderers');
        expect(out).not.toContain('ag-swipe-wrap');
        const taps = listeners(el._renderRendererRow(IDLE));
        expect(taps).toHaveLength(1);
        taps[0]();
        expect(el._selectRenderer).toHaveBeenCalledWith(IDLE);
    });

    it('in the Outputs tab: a renderer being switched to takes no second tap', () => {
        const el = makeEl({ mode: 'choose', _switching: 'uuid:r2', _selectRenderer: vi.fn() });
        expect(listeners(el._renderRendererRow(IDLE))).toEqual([]);
    });

    it('in Manage: the search, and the renderers swiped away; a tap on one sends nothing there', () => {
        const el = makeEl({ mode: 'manage', _loaded: true, _known: [ACTIVE, IDLE], _selectRenderer: vi.fn() });
        const out = str(el.render());
        // The selected one is shown, without Disconnect and its volume: the Outputs tab's.
        expect(out).toContain('Living Room');
        expect(out).not.toContain('Disconnect');
        expect(out).toContain('Scan renderers');
        expect(out).toContain('ag-swipe-wrap');
        // A known renderer is chosen in the Outputs tab. One the search found is chosen
        // here (_connectNew): that is how the box comes to know it.
        expect(listeners(el._renderRendererRow(IDLE))).toEqual([]);
        expect(listeners(el._renderRendererRow(ACTIVE))).toEqual([]);
        expect(el._selectRenderer).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// Disconnect
// ---------------------------------------------------------------------------

describe('AgUpnpRendererCard — Disconnect', () => {
    const ACTIVE = { udn: 'uuid:r1', friendly_name: 'Living Room', reachable: true, active: true };

    /** The function the template binds to `@click` right before the given text. */
    function clickBefore(tpl, text) {
        if (!tpl || typeof tpl !== 'object') return undefined;
        if (Array.isArray(tpl)) {
            for (const t of tpl) {
                const found = clickBefore(t, text);
                if (found) return found;
            }
            return undefined;
        }
        const { strings = [], values = [] } = tpl;
        for (let i = 0; i < values.length; i++) {
            if (strings[i].trimEnd().endsWith('@click=') && strings[i + 1]?.includes(text)) return values[i];
            const found = clickBefore(values[i], text);
            if (found) return found;
        }
        return undefined;
    }

    beforeEach(() => { vi.clearAllMocks(); });

    it('deselects the renderer through its own route, and enables no output of the box', async () => {
        // The box plays again on the output it had, the one the Outputs tab marks. The
        // first of MPD's outputs, enabled here until 2026-12-19, was not that one on a
        // box set up with one output per connector.
        apiGet.mockResolvedValueOnce([
            { id: 'mpd_0', type: 'mpd_output', name: 'analog', reachable: true, active: false, output_id: 0 },
            { id: 'mpd_1', type: 'mpd_output', name: 'usb', reachable: true, active: false, output_id: 1 },
        ]);
        const el = makeEl({ _known: [ACTIVE] });
        await el._disconnect('uuid:r1');
        expect(apiDelete).toHaveBeenCalledWith('/upnp-renderer/uuid:r1/connection');
        expect(apiPut).not.toHaveBeenCalled();
        expect(el._switching).toBeNull();
    });

    it("is what the selected renderer's Disconnect button calls", () => {
        const el = makeEl({ _known: [ACTIVE] });
        el._disconnect = vi.fn();
        const onClick = clickBefore(el._renderRendererRow(ACTIVE), 'Disconnect');
        expect(typeof onClick).toBe('function');
        onClick({ stopPropagation() {} });
        expect(el._disconnect).toHaveBeenCalledWith('uuid:r1');
    });
});

// ---------------------------------------------------------------------------
// _renderRendererRow
// ---------------------------------------------------------------------------

describe('AgUpnpRendererCard._renderRendererRow()', () => {
    const baseRenderer = {
        udn: 'uuid:r1', friendly_name: 'music.#1',
        reachable: true, active: false,
    };

    it('shows renderer name', () => {
        const el = makeEl();
        expect(str(el._renderRendererRow(baseRenderer))).toContain('music.#1');
    });

    it('says Playing, or Paused, while the selected renderer plays or is paused', () => {
        const r = { ...baseRenderer, active: true, reachable: true };
        expect(str(makeEl({ _status: { transport_state: 'PLAYING' } })._renderRendererRow(r))).toContain('Playing');
        expect(str(makeEl({ _status: { transport_state: 'PAUSED_PLAYBACK' } })._renderRendererRow(r)))
            .toContain('Paused');
    });

    it('says nothing of the selected renderer at rest: its frame says it is chosen', () => {
        const el = makeEl({ _status: { transport_state: 'STOPPED' } });
        const r = { ...baseRenderer, active: true, reachable: true };
        expect(str(el._renderRendererRow(r))).not.toContain('ag-status-indicator');
    });

    it('says Unreachable of the selected renderer the box no longer joins, in steady orange', () => {
        const el = makeEl();
        const r = { ...baseRenderer, active: true, reachable: false };
        const row = str(el._renderRendererRow(r));
        expect(row).toContain('Unreachable');
        expect(row).toContain('warning');
    });

    it('says nothing of a renderer not selected', () => {
        const el = makeEl({ _status: { transport_state: 'PLAYING' } });
        expect(str(el._renderRendererRow(baseRenderer))).not.toContain('ag-status-indicator');
    });

    it('says nothing of whether a renderer not selected is on: the box does not know', () => {
        const el = makeEl();
        for (const reachable of [true, false]) {
            expect(str(el._renderRendererRow({ ...baseRenderer, reachable }))).not.toMatch(/available|offline/);
        }
    });

    it('shows Disconnect button when active', () => {
        const el = makeEl({ _selectLocal: vi.fn() });
        const r = { ...baseRenderer, active: true, reachable: true };
        expect(str(el._renderRendererRow(r))).toContain('Disconnect');
    });

    it('does not show Disconnect button when idle', () => {
        const el = makeEl();
        expect(str(el._renderRendererRow(baseRenderer))).not.toContain('Disconnect');
    });

    it('shows volume popover when active and volume available', () => {
        const el = makeEl({ _volume: 42 });
        const r = { ...baseRenderer, active: true, reachable: true };
        expect(str(el._renderRendererRow(r))).toContain('ag-volume-popover');
    });

    it('does not show volume popover when volume is null', () => {
        const el = makeEl({ _volume: null, _status: null });
        const r = { ...baseRenderer, active: true, reachable: true };
        expect(str(el._renderRendererRow(r))).not.toContain('ag-volume-popover');
    });

    it('shows Switching label while switching', () => {
        const el = makeEl({ _switching: 'uuid:r1' });
        expect(str(el._renderRendererRow(baseRenderer))).toContain('Switching');
    });

    it('no longer writes its transport under the name: the word says it', () => {
        const el = makeEl({ _status: { transport_state: 'PLAYING' } });
        const r = { ...baseRenderer, active: true, reachable: true };
        const out = str(el._renderRendererRow(r));
        expect(out).not.toContain('playing');
    });

    it('says "UPnP" and its address under its name, selected or not, as the other speakers do', () => {
        // The UPnP and Cast rows said nothing there, beside AirPlay's "AirPlay 2".
        const r = { ...baseRenderer, location: 'http://192.0.2.10:49152/description.xml' };
        const line = '<div class="lib-hqp-desc">UPnP\u00A0· 192.0.2.10</div>';
        expect(str(makeEl()._renderRendererRow(r))).toContain(line);
        expect(str(makeEl({ _status: { transport_state: 'PLAYING' } })
            ._renderRendererRow({ ...r, active: true }))).toContain(line);
    });

    it('says "UPnP" alone when the core holds no address for it', () => {
        expect(str(makeEl()._renderRendererRow(baseRenderer)))
            .toContain('<div class="lib-hqp-desc">UPnP</div>');
    });
});

// ---------------------------------------------------------------------------
// _renderScanSection
// ---------------------------------------------------------------------------

describe('AgUpnpRendererCard._renderScanSection()', () => {
    it('shows Scan renderers button when not scanning', () => {
        const el = makeEl({ _scanning: false });
        expect(str(el._renderScanSection())).toContain('Scan renderers');
    });

    it('shows Scanning… while scanning', () => {
        const el = makeEl({ _scanning: true });
        expect(str(el._renderScanSection())).toContain('Scanning');
    });

    it('shows discovered renderers not in known list', () => {
        const el = makeEl({
            _known: [],
            _discovered: [{ udn: 'uuid:new', friendly_name: 'New Renderer', manufacturer: 'JF', model_name: 'UpMPD' }],
        });
        expect(str(el._renderScanSection())).toContain('New Renderer');
    });

    it('says of one found what it says of one known: "UPnP" and its address, not its maker and model', () => {
        const el = makeEl({
            _discovered: [{ udn: 'uuid:new', friendly_name: 'New Renderer', manufacturer: 'JF Light Industries',
                            model_name: 'UpMPD', location: 'http://192.0.2.12:49152/description.xml' }],
        });
        const out = str(el._renderScanSection());
        expect(out).toContain('<div class="lib-hqp-desc">UPnP\u00A0· 192.0.2.12</div>');
        expect(out).not.toContain('UpMPD');
        expect(out).not.toContain('JF Light Industries');
    });

    it('filters out renderers already in known list', () => {
        const el = makeEl({
            _known: [{ udn: 'uuid:r1' }],
            _discovered: [
                { udn: 'uuid:r1', friendly_name: 'Known Renderer' },
                { udn: 'uuid:r2', friendly_name: 'New Renderer' },
            ],
        });
        const out = str(el._renderScanSection());
        expect(out).not.toContain('Known Renderer');
        expect(out).toContain('New Renderer');
    });

    it('shows "No new renderer found" when all discovered are already known', () => {
        const el = makeEl({
            _known:      [{ udn: 'uuid:r1', friendly_name: 'R1' }],
            _discovered: [{ udn: 'uuid:r1', friendly_name: 'R1' }],
        });
        expect(str(el._renderScanSection())).toContain('No new renderer found');
    });

    it('shows "No UPnP renderer found" when known list is empty and nothing discovered', () => {
        const el = makeEl({ _known: [], _discovered: [] });
        expect(str(el._renderScanSection())).toContain('No UPnP renderer found on the network');
    });

    it('shows nothing when discovered is null (before first scan)', () => {
        const el = makeEl({ _known: [], _discovered: null });
        const out = str(el._renderScanSection());
        expect(out).not.toContain('No UPnP renderer found');
        expect(out).not.toContain('No new renderer found');
    });

    it('says that the search failed, not that no renderer was found', async () => {
        apiGet.mockRejectedValueOnce(Object.assign(new Error('UPnP renderer discovery failed'),
            { status: 500, detail: 'UPnP renderer discovery failed' }));
        const el = makeEl({ _known: [], _discovered: null });
        await el._scan();
        const out = str(el._renderScanSection());
        expect(out).toContain('The search failed, please try again');
        expect(out).not.toContain('No UPnP renderer found');
    });

    it('renders a co-located (is_local) renderer as a non-selectable info row', () => {
        const el = makeEl({
            _known: [],
            _discovered: [{ udn: 'uuid:self', friendly_name: 'AudioGravity', is_local: true,
                            location: 'http://192.0.2.20:49152/description.xml' }],
        });
        const out = str(el._renderScanSection());
        expect(out).toContain('AudioGravity');
        // Every renderer's line, "this device" in the middle: it read "This device ·
        // receives external casts", the one line of the list that read otherwise.
        expect(out).toContain('<div class="lib-hqp-desc">UPnP\u00A0· this device\u00A0· 192.0.2.20</div>');
        expect(out).toContain('Not selectable');
        // Must NOT be offered as a connectable renderer (no "Available" indicator).
        expect(out).not.toContain('Available');
    });

    it("says what the box's own renderer is even when the search brought no address for it", () => {
        const el = makeEl({ _discovered: [{ udn: 'uuid:self', friendly_name: 'AudioGravity', is_local: true }] });
        expect(str(el._renderScanSection())).toContain('<div class="lib-hqp-desc">UPnP\u00A0· this device</div>');
    });

    it('still offers remote renderers as selectable alongside a local one', () => {
        const el = makeEl({
            _known: [],
            _discovered: [
                { udn: 'uuid:self',   friendly_name: 'AudioGravity', is_local: true },
                { udn: 'uuid:remote', friendly_name: 'Marantz',      is_local: false },
            ],
        });
        const out = str(el._renderScanSection());
        expect(out).toContain('Not selectable');   // local info row present
        expect(out).toContain('Marantz');           // remote selectable row present
        expect(out).not.toContain('Available');     // the list is the search's result
    });
});

// ---------------------------------------------------------------------------
// Swipe to remove — asks first
// ---------------------------------------------------------------------------

/**
 * A swipe on a renderer asks before removing it: carried a little too far,
 * meaning to scroll, it used to be enough to drop a renderer from the list.
 */
describe('AgUpnpRendererCard — a swiped renderer is removed only once confirmed', () => {
    const LIVING = { udn: 'uuid:living', friendly_name: 'Living room', active: false };
    const NAMELESS = { udn: 'uuid:nameless', friendly_name: '', active: false };

    // clearAllMocks keeps an answer set by mockResolvedValue: put the default back,
    // or a test that sets none inherits the previous test's.
    beforeEach(async () => {
        vi.clearAllMocks();
        (await import('../../ui-helpers.js')).confirmRemoval.mockResolvedValue(false);
    });

    it('asks by the name the row shows, under the section the screen names', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const el = makeEl({ _known: [LIVING, NAMELESS] });

        await el._onSwipeRemove(LIVING.udn);
        expect(confirmRemoval).toHaveBeenLastCalledWith('Remove renderer', 'Living room', 'Network speakers');

        // A renderer without a name is shown by its UDN, and asked about by it.
        await el._onSwipeRemove(NAMELESS.udn);
        expect(confirmRemoval).toHaveBeenLastCalledWith('Remove renderer', 'uuid:nameless', 'Network speakers');
    });

    it('keeps the renderer when the user cancels', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(false);
        const el = makeEl({ _known: [LIVING, NAMELESS] });

        await el._onSwipeRemove(LIVING.udn);

        expect(apiDelete).not.toHaveBeenCalled();
        expect(el._known).toEqual([LIVING, NAMELESS]);
    });

    it('removes it once confirmed, and only it', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(true);
        apiDelete.mockResolvedValue(undefined);
        const el = makeEl({ _known: [LIVING, NAMELESS] });

        await el._onSwipeRemove(LIVING.udn);

        expect(apiDelete).toHaveBeenCalledWith(`/upnp-renderer/${LIVING.udn}`);
        expect(el._known).toEqual([NAMELESS]);
    });

    it('finishes only once the removal has', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(true);
        let release;
        apiDelete.mockReturnValue(new Promise((r) => { release = r; }));
        const el = makeEl({ _known: [LIVING] });

        let done = false;
        const handled = el._onSwipeRemove(LIVING.udn).then(() => { done = true; });
        await new Promise((r) => setTimeout(r, 0));
        expect(done).toBe(false);

        release();
        await handled;
        expect(done).toBe(true);
    });

    it('asks nothing for a renderer no longer listed', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const el = makeEl({ _known: [LIVING] });
        await el._onSwipeRemove('uuid:gone');
        expect(confirmRemoval).not.toHaveBeenCalled();
    });

    it('wires the swipe to the question, not straight to the removal', async () => {
        // A real instance: the wiring lives in the constructor.
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(false);
        const el = new AgUpnpRendererCard();
        el._known = [LIVING];

        await el._swipe._onCommit(LIVING.udn);

        expect(confirmRemoval).toHaveBeenCalledOnce();
        expect(apiDelete).not.toHaveBeenCalled();
    });
});


describe('AgUpnpRendererCard selected', () => {
    const RENDERER = { udn: 'uuid:r2', friendly_name: 'Office', location: 'http://192.0.2.40:49152/d.xml',
                       manufacturer: 'JF', model_name: 'UpMPD' };

    beforeEach(() => {
        vi.clearAllMocks();
        apiGet.mockResolvedValue([]);
        apiPut.mockResolvedValueOnce({ udn: 'uuid:r2',
            left_behind: { moved: 100, left: 367, in_box_queue: true } });
    });

    it.each([['a known renderer', '_selectRenderer'], ['one the search found', '_connectNew']])(
        '%s: the change announced, the tracks that did not follow told', async (_, select) => {
            const heard = vi.fn();
            window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
            const el = makeEl();
            await el[select](RENDERER);
            window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
            expect(apiPut).toHaveBeenCalledWith('/upnp-renderer/uuid:r2/connection', RENDERER);
            expect(heard).toHaveBeenCalledTimes(1);
            expect(showToast.mock.calls).toEqual([
                ['info', '100 tracks moved', "367 more stay in the box's queue.", 6000]]);
            expect(el._switching).toBeNull();
        });
});

describe('AgUpnpRendererCard selection refused', () => {
    const RENDERER = { udn: 'uuid:r2', friendly_name: 'Office', location: 'http://192.0.2.40:49152/d.xml',
                       manufacturer: 'JF', model_name: 'UpMPD' };
    const REASON = 'The music could not move there: The renderer did not answer.';

    beforeEach(() => {
        vi.clearAllMocks();
        apiPut.mockRejectedValueOnce(Object.assign(new Error(REASON), { status: 503, detail: REASON }));
    });

    it('a known renderer: the core\'s reason shown, nothing announced', async () => {
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        const el = makeEl();
        await el._selectRenderer(RENDERER);
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(showToast).toHaveBeenCalledWith('error', 'Not selected', REASON);
        expect(heard).not.toHaveBeenCalled();
        expect(el._switching).toBeNull();
    });

    it('a renderer the search found: the same', async () => {
        const el = makeEl();
        await el._connectNew(RENDERER);
        expect(showToast).toHaveBeenCalledWith('error', 'Not selected', REASON);
        expect(el._switching).toBeNull();
    });
});
