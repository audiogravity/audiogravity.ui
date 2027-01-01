/**
 * Unit tests for ag-library-outputs.js (logic-only, no DOM mount).
 *
 * Covers the honest switch flow (SPEC §10): read the backend success/error, surface
 * failures, re-fetch the real state, and guard against redundant clicks. And the Outputs
 * tab it became: the engine the connectors steer read from the source's kind, never from
 * the text of its id, and nothing steered before those kinds have come; for AG's queue,
 * the player whose music the player shows, or the one the next play goes to, HQPlayer
 * turned on or off on the way — with a real one, both ways a tap left the music where it
 * was; the connector an engine is set on marked at rest — HQPlayer's only where the core
 * says it plays —, and saying PLAYING or PAUSED only while that engine has something in
 * the player; a connector of the box named by the device it feeds; Roon's zones for Roon;
 * HQPlayer and the network speakers for AG's queue only — read again, with the connectors,
 * each time the tab comes back on screen. While it stays there, the connectors are read
 * again each time an output is switched, from another device too. Opened from HQPlayer's
 * logo in the top bar, HQPlayer's section brought under the library's bar.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    // The icon library builds its glyphs with the svg tag at import time.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock('../utils-lit.js', async (importOriginal) => ({
    ...(await importOriginal()),   // loadWithState: which reading is the last asked
    reloadCards: vi.fn(),
}));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn(), showConfirm: vi.fn() }));
vi.mock('../../license-tiers.js', async (importOriginal) => ({
    ...(await importOriginal()),
    openLicensePanel: vi.fn(),
}));
vi.mock('../../library-store.js', () => ({ subscribePlayerState: vi.fn(() => vi.fn()) }));
vi.mock('../molecules/network-speaker-rows.js', () => ({ announceOutputChange: vi.fn() }));
vi.mock('../atoms/ag-pro-lock.js', () => ({}));
vi.mock('../molecules/ag-pro-lock-card.js', () => ({}));
vi.mock('../molecules/ag-roon-zone-list.js', () => ({}));
vi.mock('../molecules/ag-hqplayer-output.js', () => ({}));
vi.mock('../molecules/ag-hqplayer-left-off.js', () => ({}));
vi.mock('../molecules/ag-upnp-renderer-card.js', () => ({}));
vi.mock('../molecules/ag-cast-renderer-card.js', () => ({}));
vi.mock('../molecules/ag-airplay-renderer-card.js', () => ({}));

import { apiGet, apiPost } from '../../api.js';
import { showToast, showConfirm } from '../../ui-helpers.js';
import { openLicensePanel } from '../../license-tiers.js';
import { subscribePlayerState } from '../../library-store.js';
import { announceOutputChange } from '../molecules/network-speaker-rows.js';
import { reloadCards } from '../utils-lit.js';
import { AgLibraryOutputs, outputsFor } from './ag-library-outputs.js';
import { cssRuleBody, flat, readStylesheet } from '../../test-utils.js';

/** The sources a player state lists, as the core sends them (kinds included). */
const SOURCES = [
    { source_id: 'src_mpd', name: 'Local Library', kind: 'library' },
    { source_id: 'src_qobuz', name: 'Qobuz', kind: 'streaming' },
    { source_id: 'src_radio', name: 'Radio', kind: 'radio' },
    { source_id: 'src_mono-sgen', name: 'Roon', kind: 'roon' },
    { source_id: 'src_shairport-sync', name: 'AirPlay', kind: 'input' },
    { source_id: 'src_upmpdcli', name: 'UPnP Bridge', kind: 'input' },
];

/**
 * The sources of a player state where one engine has something in the player.
 * @param {string} id - The engine's `source_id`.
 * @param {string} status - Its `playback_status`.
 * @returns {Array<object>}
 */
const withStatus = (id, status) => [
    ...SOURCES.map(s => (s.source_id === id ? { ...s, playing: true, playback_status: status } : s)),
    ...(SOURCES.some(s => s.source_id === id) ? [] : [{ source_id: id, playing: true, playback_status: status }]),
];

/** A licence with Pro, as /license/status answers it. */
const PRO = { pro: true };

function makeEl(overrides = {}) {
    const el = Object.create(AgLibraryOutputs.prototype);
    el.sourceId = '';
    el.zoneId = '';
    el.locked = false;
    el.visible = false;
    el.sources = SOURCES;
    el._outputs = [];
    el._currentDevices = {};
    el._speakerPlays = false;
    el._hqplayerChosen = undefined;
    el._shown = '';
    el._steered = undefined;
    el._loading = false;
    el._switching = null;
    el._license = PRO;
    el._inView = { place: vi.fn(), stop: vi.fn() };
    el.dispatchEvent = vi.fn();
    el.querySelector = vi.fn(() => null);
    Object.assign(el, overrides);
    return el;
}

/** What GET /steering/status answers, with the given connectors and engines' devices. */
const status = (outputs = [], current = {}) => ({ available_outputs: outputs, current_devices: current });

beforeEach(() => {
    vi.clearAllMocks();
    apiGet.mockResolvedValue(status());
});

describe('ag-library-outputs _activate', () => {
    it('success → posts, re-fetches, no toast', async () => {
        apiPost.mockResolvedValue({ success: true, verified: true });
        const el = makeEl();
        await el._activate({ id: 'usb', active: false });
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'mpd', output: 'usb' });
        expect(apiGet).toHaveBeenCalledWith('/steering/status');
        expect(showToast).not.toHaveBeenCalled();
        expect(el._switching).toBe(null);
    });

    it('back on the box from a speaker: the tracks that did not follow are told', async () => {
        apiPost.mockResolvedValue({ success: true,
            left_behind: { moved: 100, left: 40, in_box_queue: false } });
        await makeEl()._activate({ id: 'usb', active: false });
        expect(showToast.mock.calls).toEqual([
            ['warning', 'Only 100 tracks moved', '40 more did not follow.']]);
        expect(announceOutputChange).toHaveBeenCalledOnce();
    });

    it('not applied (backend raises) → surfaces the backend message, still re-fetches', async () => {
        // The router raises HTTPException(400, detail=error) when the switch is not
        // applied, so apiPost rejects with the backend message on e.message.
        apiPost.mockRejectedValue(Object.assign(new Error('Output switch was not applied.'), { status: 400 }));
        const el = makeEl();
        await el._activate({ id: 'usb', active: false });
        expect(showToast).toHaveBeenCalledWith('error', 'Output switch failed', 'Output switch was not applied.');
        expect(announceOutputChange).not.toHaveBeenCalled();
        expect(apiGet).toHaveBeenCalledWith('/steering/status');   // rollback to real state
        expect(el._switching).toBe(null);
    });

    it('network error → toast with fallback message, re-fetch runs in finally', async () => {
        apiPost.mockRejectedValue(new Error());
        const el = makeEl();
        await el._activate({ id: 'usb', active: false });
        expect(showToast).toHaveBeenCalledWith('error', 'Output switch failed', 'Could not switch output');
        expect(apiGet).toHaveBeenCalled();
    });

    it('clicking the already-active output is a no-op', async () => {
        const el = makeEl({ _currentDevices: { mpd: 'hw:CARD=DAC,DEV=0' } });
        await el._activate({ id: 'usb', system_device_id: 'hw:CARD=DAC,DEV=0' });
        expect(apiPost).not.toHaveBeenCalled();
    });

    it('ignores clicks while a switch is already in flight', async () => {
        const el = makeEl({ _switching: 'toslink' });
        await el._activate({ id: 'usb', active: false });
        expect(apiPost).not.toHaveBeenCalled();
    });

    it('MPD switch does not prompt for confirmation', async () => {
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl();  // service → mpd
        await el._activate({ id: 'usb', active: false });
        expect(showConfirm).not.toHaveBeenCalled();
        expect(apiPost).toHaveBeenCalled();
    });

    it('AirPlay switch confirms first, then posts when accepted', async () => {
        showConfirm.mockResolvedValue(true);
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl({ sourceId: 'src_shairport-sync' });
        await el._activate({ id: 'toslink', active: false });
        expect(showConfirm).toHaveBeenCalled();
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'airplay', output: 'toslink' });
    });

    it('AirPlay switch is aborted when the user cancels the confirm', async () => {
        showConfirm.mockResolvedValue(false);
        const el = makeEl({ sourceId: 'src_shairport-sync' });
        await el._activate({ id: 'toslink', active: false });
        expect(apiPost).not.toHaveBeenCalled();
        expect(el._switching).toBe(null);
    });

    describe('HQPlayer as the output', () => {
        /** The tab for AG's queue on HQPlayer, the core saying where the box's players are set. */
        const onHqplayer = (devices) => makeEl({ _hqplayerChosen: true, _currentDevices: devices });
        const OPTICAL = { id: 'toslink', system_device_id: 'hw:CARD=PCH,DEV=1', active: false };
        /** `hqplayer` is there only while the box's own HQPlayer is the one played through. */
        const OWN = { mpd: 'hw:CARD=DAC,DEV=0', hqplayerd: 'hw:CARD=DAC,DEV=0', hqplayer: 'hw:CARD=DAC,DEV=0' };
        const { hqplayer: _own, ...ON_THE_NETWORK } = OWN;

        it('the box\'s own restarts to move: asked first, then posted when accepted', async () => {
            showConfirm.mockResolvedValue(true);
            apiPost.mockResolvedValue({ success: true });
            await onHqplayer(OWN)._activate(OPTICAL);
            expect(showConfirm.mock.calls.map(([title]) => title)).toEqual(['Switch HQPlayer output?']);
            expect(apiPost.mock.calls).toEqual([
                ['/steering/switch-output', { service: 'hqplayer', output: 'toslink' }]]);
        });

        it('declined: nothing is sent, and the connectors can be tapped again', async () => {
            showConfirm.mockResolvedValue(false);
            const el = onHqplayer(OWN);
            await el._activate(OPTICAL);
            expect(apiPost).not.toHaveBeenCalled();
            expect(el._switching).toBe(null);
        });

        it('one on the network restarts nothing here: no question, the core answers', async () => {
            const why = 'The NAA\'s output is chosen in the HQPlayer that streams to it, not on this box';
            apiPost.mockRejectedValue(Object.assign(new Error(why), { status: 400 }));
            await onHqplayer(ON_THE_NETWORK)._activate(OPTICAL);
            expect(showConfirm).not.toHaveBeenCalled();
            expect(showToast.mock.calls).toEqual([['error', 'Output switch failed', why]]);
        });
    });

    it('tells the speakers\' cards when MPD took the music back from one of them', async () => {
        // The core lets the selected network speaker go when MPD moves to a connector of
        // the box: their cards move their marks without waiting for their next reading.
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl({ _speakerPlays: true });
        await el._activate({ id: 'toslink', system_device_id: 'hw:CARD=PCH,DEV=1', active: false });
        expect(announceOutputChange).toHaveBeenCalledWith(el);
    });

    it('leaves the speakers alone when an input\'s receiver moves', async () => {
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl({ sourceId: 'src_upmpdcli' });
        await el._activate({ id: 'toslink', active: false });
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'upmpdcli', output: 'toslink' });
        expect(announceOutputChange).not.toHaveBeenCalled();
    });
});

describe('the engine the connectors steer, read from the source\'s kind', () => {
    // The id alone was read before: `src_qobuz` became the service `qobuz`, which the core
    // does not know — every streaming service, the radio and a media server failed to
    // switch — and the AirPlay receiver's id reached the core past its warning.
    it.each([
        ['src_mpd'], ['src_qobuz'], ['src_radio'], ['upnp:uuid:minim'], ['upnp_renderer'], [''],
    ])('AG\'s queue (%s) plays over MPD', (id) => {
        expect(outputsFor(id, SOURCES))
            .toEqual({ roon: false, service: 'mpd', input: '', queue: true, engine: 'src_mpd' });
    });

    it('an input steers its own receiver, by its steering name, and is named', () => {
        expect(outputsFor('src_shairport-sync', SOURCES)).toEqual({
            roon: false, service: 'airplay', input: 'AirPlay', queue: false, engine: 'src_shairport-sync',
        });
        expect(outputsFor('src_upmpdcli', SOURCES)).toEqual({
            roon: false, service: 'upmpdcli', input: 'UPnP Bridge', queue: false, engine: 'src_upmpdcli',
        });
    });

    it('HQPlayer as the output steers HQPlayer, and is AG\'s queue', () => {
        expect(outputsFor('src_hqplayer', SOURCES))
            .toEqual({ roon: false, service: 'hqplayer', input: '', queue: true, engine: 'src_hqplayer' });
    });

    it('Roon is offered its zones, whichever id names it', () => {
        expect(outputsFor('src_mono-sgen', SOURCES)).toEqual({ roon: true });
        expect(outputsFor('src_roon', [])).toEqual({ roon: true });
    });

    it.each([['src_shairport-sync'], ['src_qobuz'], ['upnp:uuid:minim'], ['']])(
        'waits for the sources\' kinds before steering anything for %s', (id) => {
            // Opened as the page starts, an input taken for AG's queue: a tap moved MPD
            // and let go of the network speaker playing that queue.
            expect(outputsFor(id, [])).toEqual({ roon: false, pending: true });
        });

    it('knows Roon and HQPlayer by their ids, before the kinds come', () => {
        expect(outputsFor('src_mono-sgen', [])).toEqual({ roon: true });
        expect(outputsFor('src_hqplayer', []))
            .toEqual({ roon: false, service: 'hqplayer', input: '', queue: true, engine: 'src_hqplayer' });
    });

    it('posts the service of a streaming source as MPD\'s', async () => {
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl({ sourceId: 'src_qobuz' });
        await el._activate({ id: 'usb', active: false });
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'mpd', output: 'usb' });
    });
});

describe('the player whose connectors they are, for AG\'s queue', () => {
    // Read from the source the tab was opened for, HQPlayer switched off there kept the
    // connectors: a tap was answered as done, and the next track played where it did before.
    // With HQPlayer on and the tab opened for the library, a tap moved MPD, at rest.
    /** The player state's sources, HQPlayer's entry saying Playing: as it plays, and up to 15 s after. */
    const HQP_ENTRY = [...SOURCES, { source_id: 'src_hqplayer', playing: true, playback_status: 'Playing' }];
    const QUEUE = ['src_mpd', 'src_qobuz', 'src_radio', 'upnp:uuid:minim', ''];
    const EVERY = ['src_hqplayer', ...QUEUE];
    /** The services steered, by source the tab is opened for. */
    const services = (ids, sources, player) => ids.map((id) => outputsFor(id, sources, player).service);
    const all = (ids, service) => ids.map(() => service);

    it('is at rest the one the next play goes to, whatever the tab was opened for', () => {
        for (const sources of [SOURCES, HQP_ENTRY]) {
            expect(services(EVERY, sources, { hqplayerChosen: true })).toEqual(all(EVERY, 'hqplayer'));
            expect(services(EVERY, sources, { hqplayerChosen: false })).toEqual(all(EVERY, 'mpd'));
        }
    });

    it('is HQPlayer, the output, while the player shows its music or another source\'s', () => {
        for (const shown of ['src_hqplayer', 'src_shairport-sync', 'src_mono-sgen']) {
            expect(services(EVERY, HQP_ENTRY, { shown, hqplayerChosen: true })).toEqual(all(EVERY, 'hqplayer'));
        }
    });

    it('is the box\'s player while the player shows its music, HQPlayer switched on beside it', () => {
        // On the network, switched on, it stops nothing: what plays moves with the connectors.
        for (const sources of [SOURCES, HQP_ENTRY]) {
            expect(services(EVERY, sources, { shown: 'src_mpd', hqplayerChosen: true })).toEqual(all(EVERY, 'mpd'));
        }
    });

    it('stays HQPlayer for the music it plays for another program, without being AG\'s output', () => {
        // Roon through an HQPlayer that streams to this box: a tap has the core say where
        // that output is chosen, rather than move MPD. Not for AG's queue, which MPD plays.
        for (const shown of ['src_hqplayer', 'src_mono-sgen']) {
            expect(services(['src_hqplayer'], HQP_ENTRY, { shown, hqplayerChosen: false })).toEqual(['hqplayer']);
            expect(services(QUEUE, HQP_ENTRY, { shown, hqplayerChosen: false })).toEqual(all(QUEUE, 'mpd'));
        }
        expect(services(['src_hqplayer'], SOURCES, { shown: 'src_mono-sgen', hqplayerChosen: false })).toEqual(['mpd']);
    });

    it('names that player\'s own entry, which says PLAYING or PAUSED', () => {
        expect(outputsFor('src_qobuz', HQP_ENTRY, { hqplayerChosen: true }).engine).toBe('src_hqplayer');
        expect(outputsFor('src_hqplayer', SOURCES, { hqplayerChosen: false }).engine).toBe('src_mpd');
    });

    it('leaves Roon, an input, and the wait for the kinds as they are', () => {
        expect(outputsFor('src_mono-sgen', SOURCES, { hqplayerChosen: true })).toEqual({ roon: true });
        expect(services(['src_shairport-sync'], HQP_ENTRY, { hqplayerChosen: true })).toEqual(['airplay']);
        expect(outputsFor('src_mpd', [], { hqplayerChosen: true })).toEqual({ roon: false, pending: true });
    });

    it('is as before with a core that does not say which is the output', () => {
        expect(services(['src_hqplayer'], SOURCES, { hqplayerChosen: undefined })).toEqual(['hqplayer']);
        expect(services(QUEUE, HQP_ENTRY, { hqplayerChosen: undefined })).toEqual(all(QUEUE, 'mpd'));
    });
});

describe('HQPlayer turned on or off, the tab open', () => {
    const USB = { id: 'usb', label: 'USB', system_device_id: 'hw:CARD=DAC,DEV=0', active: false };
    const OPTICAL = { id: 'toslink', label: 'Optical', system_device_id: 'hw:CARD=PCH,DEV=1', active: false };
    const framed = (el) => [USB, OPTICAL].filter((o) => el._isSelected(o)).map((o) => o.id);

    /** The tab open for a source, HQPlayer on or not: MPD is set on USB, HQPlayer on optical. */
    let el;
    function open(sourceId, on) {
        let listener;
        subscribePlayerState.mockImplementation((fn) => { listener = fn; return vi.fn(); });
        el = makeEl({ sourceId, visible: true });
        el.connectedCallback();
        // As the core answers: where HQPlayer is set, only while it is the output.
        const read = (chosen) => status([USB, OPTICAL], {
            mpd: USB.system_device_id, ...(chosen ? { hqplayer: OPTICAL.system_device_id } : {}),
        });
        const says = async (chosen, extra = {}) => {
            apiGet.mockResolvedValue(read(chosen));
            listener({ hqplayer_output: chosen, outputs: [{ id: 'local', type: 'local', active: true }], ...extra });
            el.updated(new Map([['_hqplayerChosen', !chosen]]));
            await new Promise((resolve) => { setTimeout(resolve); });
        };
        return { says, start: () => says(on) };
    }
    afterEach(() => el.disconnectedCallback());

    it('off: the frame passes to the box\'s player, and a tap moves that one', async () => {
        apiPost.mockResolvedValue({ success: true });
        const { says, start } = open('src_hqplayer', true);
        await start();
        await el._load();
        expect(framed(el)).toEqual(['toslink']);
        await says(false);
        expect(framed(el)).toEqual(['usb']);
        await el._activate(OPTICAL);
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'mpd', output: 'toslink' });
        expect(announceOutputChange).toHaveBeenCalledTimes(1);
    });

    it('on: where HQPlayer is set is read then, not before the core could say it', async () => {
        apiPost.mockResolvedValue({ success: true });
        showConfirm.mockResolvedValue(true);    // the box's own: it restarts, and is asked first
        const { says, start } = open('src_qobuz', false);
        await start();
        await el._load();
        expect(framed(el)).toEqual(['usb']);
        apiGet.mockClear();
        await says(true);
        expect(apiGet.mock.calls).toEqual([['/steering/status']]);
        expect(framed(el)).toEqual(['toslink']);
        await el._activate(USB);
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'hqplayer', output: 'usb' });
    });

    it('asks nothing more as states come, nor while hidden, nor during a switch asked for here', async () => {
        const { says, start } = open('src_mpd', false);
        await start();
        apiGet.mockClear();
        await says(false);                      // the first states, and the next ones
        el.visible = false;
        await says(true);
        el.visible = true;
        el._switching = 'usb';
        await says(false);
        expect(apiGet).not.toHaveBeenCalled();
    });

    it('on, an HQPlayer on the network beside the box\'s player: the connectors stay the player\'s until it stops', async () => {
        const { says, start } = open('src_mpd', false);
        const shows = (playback_status) => ({ source_id: 'src_mpd', playback_status });
        await start();
        for (const status_ of ['Playing', 'Paused']) {
            await says(true, shows(status_));
            expect([status_, el._offer.service]).toEqual([status_, 'mpd']);
        }
        await says(true, shows('Stopped'));   // the source stays named at rest
        expect(el._offer.service).toBe('hqplayer');
    });

    it('stays with the box\'s player while a network speaker is chosen too: its switch lets the speaker go', async () => {
        const { says } = open('src_mpd', false);
        await says(true, { active_output_id: 'uuid:r1', outputs: [{ id: 'uuid:r1', type: 'upnp_renderer' }] });
        expect(el._offer.service).toBe('mpd');
        await says(true);
        expect(el._offer.service).toBe('hqplayer');
    });
});

describe('This box: the connectors', () => {
    const OPTICAL = {
        id: 'toslink', label: 'Optical Output', connector: 'toslink', alsa_card_name: 'PCH',
        system_device_id: 'hw:CARD=PCH,DEV=1', target_device_id: 'dac_01',
        target_device_label: 'Heed Abacus', active: false,
    };
    const ANALOG = {
        id: 'analog', label: 'PCH — CS4208 Analog', connector: 'analog', alsa_card_name: 'PCH',
        system_device_id: 'hw:CARD=PCH,DEV=0', target_device_id: '', target_device_label: '', active: false,
    };
    const cards = (el) => flat(el.render()).split('class="lib-out-card').slice(1);

    it('names a connector by the device it feeds, the connector under the name', () => {
        const out = cards(makeEl({ _outputs: [OPTICAL] }))[0];
        expect(out).toContain('<div class="lib-out-name">Heed Abacus</div>');
        expect(out).toContain('<div class="lib-out-desc">Optical Output</div>');
        expect(out).not.toContain('dac_01');            // a topology id is no name
    });

    it('names one that feeds no device by its own label, its type and card under it', () => {
        const out = cards(makeEl({ _outputs: [ANALOG] }))[0];
        expect(out).toContain('<div class="lib-out-name">PCH — CS4208 Analog</div>');
        expect(out).toContain('<div class="lib-out-desc">ANALOG · PCH</div>');
    });

    it('frames the connector MPD is set on at rest, not only while a stream runs, with no word', () => {
        // ACTIVE meant a PCM RUNNING: at rest, every connector said READY. Now the frame
        // says which one is chosen, and a word comes only while something plays.
        const el = makeEl({
            _outputs: [ANALOG, OPTICAL],
            _currentDevices: { mpd: 'hw:CARD=PCH,DEV=1', airplay: 'hw:CARD=PCH,DEV=0' },
        });
        const [analog, optical] = cards(el);
        expect(optical.startsWith(' active')).toBe(true);
        expect(analog.startsWith(' active')).toBe(false);
        for (const card of [analog, optical]) expect(card).not.toContain('lib-out-badge');
        expect(el._isSelected(OPTICAL)).toBe(true);
    });

    it('marks the connector of the input it is for', () => {
        const el = makeEl({
            sourceId: 'src_shairport-sync',
            _outputs: [ANALOG, OPTICAL],
            _currentDevices: { mpd: 'hw:CARD=PCH,DEV=1', airplay: 'hw:CARD=PCH,DEV=0' },
        });
        expect(el._isSelected(ANALOG)).toBe(true);
        expect(el._isSelected(OPTICAL)).toBe(false);
        expect(flat(el.render())).toContain('This box · AirPlay');
    });

    it('marks the connector the box\'s own HQPlayer is set on, for HQPlayer as the output', () => {
        // The core says where HQPlayer plays while the box's own HQPlayer is the one
        // played through (`hqplayer`), the same device as hqplayerd's.
        const el = makeEl({
            sourceId: 'src_hqplayer',
            _currentDevices: { hqplayerd: 'hw:CARD=PCH,DEV=0', hqplayer: 'hw:CARD=PCH,DEV=0' },
        });
        expect(el._isSelected(ANALOG)).toBe(true);
        expect(el._isSelected(OPTICAL)).toBe(false);
    });

    it('marks where a stream runs for HQPlayer through the NAA, not the idle hqplayerd\'s output', () => {
        // HQPlayer streaming to the box's NAA plays where that HQPlayer chooses: the core
        // gives no `hqplayer`, and hqplayerd's setting marked a connector playing nothing
        // while the one playing went unmarked.
        const el = makeEl({
            sourceId: 'src_hqplayer', sources: withStatus('src_hqplayer', 'Playing'),
            _currentDevices: { mpd: 'hw:CARD=PCH,DEV=0', hqplayerd: 'hw:CARD=PCH,DEV=0' },
        });
        expect(el._isSelected(ANALOG)).toBe(false);
        expect(el._isSelected({ ...OPTICAL, active: true })).toBe(true);
    });

    it('marks none for that HQPlayer at rest, whoever plays on the box: AirPlay, Roon', async () => {
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl({
            sourceId: 'src_hqplayer', _hqplayerChosen: true, _outputs: [{ ...OPTICAL, active: true }],
            sources: withStatus('src_shairport-sync', 'Playing'), _shown: 'src_shairport-sync',
        });
        expect(cards(el)[0].startsWith(' active')).toBe(false);
        await el._activate(el._outputs[0]);          // asked for, as any connector not marked
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'hqplayer', output: 'toslink' });
    });

    describe('beside another program, which plays on the optical output', () => {
        /** The audio chain, the box's NAA holding an output of a sound card, or none. */
        const naaOn = (device, id = 'networkaudiod') => window.dispatchEvent(new CustomEvent('audio-pipeline-update', {
            detail: { nodes: [{ id: 'streamer_01', internal_services: [{ id, current_device: device }] }] } }));
        const marked = (status) => {
            const el = makeEl({ sourceId: 'src_hqplayer', _hqplayerChosen: true, sources: withStatus('src_hqplayer', status) });
            return [ANALOG, OPTICAL].map((output) => el._isSelected({ ...output, active: true }));
        };
        afterEach(() => naaOn(null, 'mpd'));          // a chain without a NAA, as before

        it('marks the one HQPlayer plays on, which its NAA holds, paused too', () => {
            naaOn('hw:CARD=PCH,DEV=0');
            expect([marked('Playing'), marked('Paused')]).toEqual([[true, false], [true, false]]);
        });

        it('marks none once HQPlayer has stopped, still shown paused for a while', () => {
            // Seen with the real app: the other program's output framed, with PAUSED.
            naaOn(null);
            expect(marked('Paused')).toEqual([false, false]);
        });
    });

    it('marks none while a network speaker plays AG\'s queue, and a tap brings it back', async () => {
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl({
            _outputs: [OPTICAL], _currentDevices: { mpd: 'hw:CARD=PCH,DEV=1' }, _speakerPlays: true,
            // MPD's entry says what the speaker plays: the box's connector plays none of it.
            sources: withStatus('src_mpd', 'Playing'),
        });
        expect(cards(el)[0].startsWith(' active')).toBe(false);
        expect(cards(el)[0]).not.toContain('lib-out-badge');
        await el._activate(OPTICAL);   // the connector MPD is set on: the box plays again
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'mpd', output: 'toslink' });
    });

    it('keeps an input\'s mark while a network speaker plays AG\'s queue: it is not AG\'s', () => {
        const el = makeEl({
            sourceId: 'src_shairport-sync', _speakerPlays: true,
            _currentDevices: { airplay: 'hw:CARD=PCH,DEV=1' },
        });
        expect(el._isSelected(OPTICAL)).toBe(true);
    });

    it('follows whether a network speaker is the player\'s output', () => {
        let listener;
        subscribePlayerState.mockImplementation((fn) => { listener = fn; return vi.fn(); });
        const el = makeEl({ _load: vi.fn() });
        el.connectedCallback();
        listener({ active_output_id: 'uuid:r1', outputs: [{ id: 'local', type: 'local' }, { id: 'uuid:r1', type: 'upnp_renderer' }] });
        expect(el._speakerPlays).toBe(true);
        listener({ active_output_id: 'local', outputs: [{ id: 'local', type: 'local', active: true }] });
        expect(el._speakerPlays).toBe(false);
    });

    it('reads where each engine plays with the connectors, in one request', async () => {
        apiGet.mockResolvedValue(status([OPTICAL], { mpd: 'hw:CARD=PCH,DEV=1' }));
        const el = makeEl();
        await el._load();
        expect(apiGet).toHaveBeenCalledTimes(1);
        expect(el._outputs).toEqual([OPTICAL]);
        expect(el._currentDevices).toEqual({ mpd: 'hw:CARD=PCH,DEV=1' });
    });

    it('reads them again when the tab comes back on screen, not on its first render', () => {
        const el = makeEl({ _load: vi.fn() });
        el.visible = true;
        el.updated(new Map([['visible', undefined]]));
        expect(el._load).not.toHaveBeenCalled();
        el.updated(new Map([['visible', false]]));
        expect(el._load).toHaveBeenCalledTimes(1);
        el.visible = false;
        el.updated(new Map([['visible', true]]));
        expect(el._load).toHaveBeenCalledTimes(1);
    });

    // Its Reload and Re-scan buttons are gone: nothing else reads the cards again, and a
    // speaker forgotten, an HQPlayer chosen from another device reach them by no event.
    it('has its cards read their state again with them, at the same moments only', () => {
        reloadCards.mockClear();
        const el = makeEl({ _load: vi.fn() });
        el.visible = true;
        el.updated(new Map([['visible', undefined]]));
        expect(reloadCards).not.toHaveBeenCalled();
        el.updated(new Map([['visible', false]]));
        expect(reloadCards).toHaveBeenCalledTimes(1);
        expect(reloadCards).toHaveBeenCalledWith(el, AgLibraryOutputs.CARDS);
        el.visible = false;
        el.updated(new Map([['visible', true]]));
        expect(reloadCards).toHaveBeenCalledTimes(1);
    });
});

describe('opened from HQPlayer\'s logo in the top bar', () => {
    it('brings HQPlayer\'s section under the bar, once its own outputs are drawn', async () => {
        // Roon's zones may be on screen until then, without that section.
        let drawn;
        const el = makeEl({ updateComplete: new Promise((resolve) => { drawn = resolve; }) });
        const done = el.showSection('hqplayer');
        await Promise.resolve();
        expect(el._inView.place).not.toHaveBeenCalled();
        drawn();
        await done;
        expect(el._inView.place).toHaveBeenCalledTimes(1);
        // Tapped again: the reader may have scrolled away.
        await el.showSection('hqplayer');
        expect(el._inView.place).toHaveBeenCalledTimes(2);
    });

    it('finds that section by the key it is drawn with', async () => {
        const el = new AgLibraryOutputs();
        el._inView.place = vi.fn();
        const card = {};
        el.querySelector = vi.fn((sel) => (sel === '[data-outputs="hqplayer"]' ? card : null));
        await el.showSection('hqplayer');
        expect(el._inView._find()).toBe(card);
        const sections = flat(makeEl().render()).split('<div class="lib-hqp-section"');
        expect(sections.filter((s) => s.startsWith(' data-outputs="hqplayer">') && s.includes('<ag-hqplayer-output')))
            .toHaveLength(1);
    });

    it('leaves the page where it is when the tab is opened by itself, and lets go of it once hidden', () => {
        const el = makeEl({ _load: vi.fn(), visible: true });
        el.updated(new Map([['visible', false]]));
        expect(el._inView.place).not.toHaveBeenCalled();
        expect(el._inView.stop).not.toHaveBeenCalled();
        el.visible = false;
        el.updated(new Map([['visible', true]]));
        expect(el._inView.stop).toHaveBeenCalledTimes(1);
    });

    it('is a block, whose growth the observer can see, and lands it where Manage lands its own', () => {
        const outputs = readStylesheet('css', 'components', 'library-outputs.css');
        const manage = readStylesheet('css', 'components', 'library-manage.css');
        expect(cssRuleBody(outputs, 'ag-library-outputs')).toMatch(/display:\s*block/);
        const margin = /scroll-margin-top:\s*([^;]+);/;
        expect(cssRuleBody(outputs, 'ag-library-outputs [data-outputs]').match(margin)[1])
            .toBe(cssRuleBody(manage, 'ag-library-manage [data-manage]').match(margin)[1]);
    });
});

describe('an output switched from another device, the tab open', () => {
    // Read only as the tab came up, the frame stayed on the output left for as long as the
    // tab was open.
    const USB = { id: 'usb', label: 'USB', system_device_id: 'hw:CARD=DAC,DEV=0' };
    const OPTICAL = { id: 'toslink', label: 'Optical', system_device_id: 'hw:CARD=PCH,DEV=1' };
    const mpdOn = (output) => status([USB, OPTICAL], { mpd: output.system_device_id });

    /** The pipeline the core publishes, MPD set on an output, each later than the one before. */
    let at = 0;
    const publish = (output) => window.dispatchEvent(new CustomEvent('audio-pipeline-update', { detail: {
        timestamp: new Date(Date.UTC(2026, 11, 27) + 1000 * at++).toISOString(),
        nodes: [{ id: 'streamer_01', internal_services: [{ id: 'mpd', current_output: output.id }] }],
    } }));

    /** The tab as it opened on MPD set on the USB output; closed after the test. */
    let el;
    async function open(overrides = {}) {
        publish(USB);
        apiGet.mockResolvedValue(mpdOn(USB));
        el = makeEl({ visible: true, ...overrides });
        el.connectedCallback();
        await vi.waitFor(() => expect(el._outputs).toHaveLength(2));
        apiGet.mockClear();
        apiGet.mockResolvedValue(mpdOn(OPTICAL));
    }
    afterEach(() => el.disconnectedCallback());

    it('moves the frame to it, with one reading', async () => {
        await open();
        expect([USB, OPTICAL].map((o) => el._isSelected(o))).toEqual([true, false]);
        publish(OPTICAL);
        await vi.waitFor(() => expect([USB, OPTICAL].map((o) => el._isSelected(o))).toEqual([false, true]));
        publish(OPTICAL);
        expect(apiGet.mock.calls).toEqual([['/steering/status']]);
    });

    it('asks nothing while hidden, or while a switch asked for here runs: both read after', async () => {
        await open({ visible: false });
        publish(OPTICAL);
        el.visible = true;
        el._switching = 'usb';
        publish(USB);
        expect(apiGet).not.toHaveBeenCalled();
    });

    it('keeps the last reading asked for, when an older one answers after it', async () => {
        await open();
        const answers = [];
        apiGet.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
        publish(OPTICAL);
        publish(USB);
        answers[1](mpdOn(USB));
        await vi.waitFor(() => expect(el._loading).toBe(false));
        answers[0](mpdOn(OPTICAL));
        await new Promise((resolve) => { setTimeout(resolve); });
        expect(el._isSelected(USB)).toBe(true);
    });

    it('is no longer followed once the tab has left the page', async () => {
        await open();
        el.disconnectedCallback();
        publish(OPTICAL);
        expect(apiGet).not.toHaveBeenCalled();
    });
});

describe('the word of the connector chosen: only while something plays through it', () => {
    // The library's rule: a word only when something happens. ACTIVE said "chosen",
    // playing or not, and READY was said of every other connector.
    const USB = { id: 'usb', label: 'USB', connector: 'usb', system_device_id: 'hw:1', active: false };
    const OPT = { id: 'toslink', label: 'Optical', connector: 'toslink', system_device_id: 'hw:2', active: false };
    const cards = (el) => flat(el.render()).split('class="lib-out-card').slice(1);
    const onMpd = { _outputs: [USB, OPT], _currentDevices: { mpd: 'hw:2', airplay: 'hw:1' } };

    it('says PLAYING on the connector MPD is set on while MPD plays, and nothing on the others', () => {
        const [usb, opt] = cards(makeEl({ ...onMpd, sourceId: 'src_qobuz', sources: withStatus('src_mpd', 'Playing') }));
        expect(opt).toContain('<span class="lib-out-badge ok">PLAYING</span>');
        expect(usb).not.toContain('lib-out-badge');
    });

    it('says PAUSED there while MPD is paused', () => {
        const [usb, opt] = cards(makeEl({ ...onMpd, sources: withStatus('src_mpd', 'Paused') }));
        expect(opt).toContain('<span class="lib-out-badge line">PAUSED</span>');
        expect(usb).not.toContain('lib-out-badge');
    });

    it('says nothing while another engine plays: AirPlay on the box is not AG\'s queue', () => {
        const out = flat(makeEl({ ...onMpd, sources: withStatus('src_shairport-sync', 'Playing') }).render());
        expect(out).not.toContain('lib-out-badge');
    });

    it('says nothing of a stopped engine, nor of an entry that names no state', () => {
        expect(flat(makeEl({ ...onMpd, sources: withStatus('src_mpd', 'Stopped') }).render()))
            .not.toContain('lib-out-badge');
        expect(flat(makeEl({ ...onMpd, sources: withStatus('src_mpd', null) }).render()))
            .not.toContain('lib-out-badge');
    });

    it('says PLAYING on an input\'s own connector while it receives', () => {
        const [usb, opt] = cards(makeEl({
            ...onMpd, sourceId: 'src_shairport-sync', sources: withStatus('src_shairport-sync', 'Playing'),
        }));
        expect(usb).toContain('PLAYING');
        expect(opt).not.toContain('lib-out-badge');
    });

    it('says SWITCHING on the connector asked for, whatever plays', () => {
        const [usb, opt] = cards(makeEl({ ...onMpd, _switching: 'usb', sources: withStatus('src_mpd', 'Playing') }));
        expect(usb).toContain('SWITCHING…');
        expect(opt).toContain('PLAYING');
    });

    it('hands HQPlayer\'s card what HQPlayer is doing', () => {
        const values = (el) => flat(el._renderHqplayer());
        expect(values(makeEl({ sources: withStatus('src_hqplayer', 'Paused') }))).toContain('.diffusion=paused');
        expect(values(makeEl({ sources: withStatus('src_hqplayer', 'Playing') }))).toContain('.diffusion=playing');
        expect(values(makeEl())).toMatch(/\.diffusion=><\/ag-hqplayer-output>/);
    });
});

describe('what the tab holds besides the box', () => {
    it('AG\'s queue: HQPlayer and the network speakers, moved from the Sources tab', () => {
        const out = flat(makeEl().render());
        expect(out).toContain('This box');
        expect(out).toContain('<ag-hqplayer-output');
        expect(out).toContain('Network speakers');
        // The speakers the box knows, to choose from: found and forgotten in Manage.
        expect(out).toContain('<ag-upnp-renderer-card mode="choose">');
        expect(out).toContain('<ag-cast-renderer-card mode="choose">');
        expect(out).toContain('<ag-airplay-renderer-card mode="choose">');
    });

    it('names every card it draws for AG\'s queue among those it has read again', () => {
        // A card drawn but left out would show, for good, what it read on mounting.
        const drawn = [PRO, { pro: false }].map(_license => flat(makeEl({ _license }).render())).join();
        const tags = new Set([...drawn.matchAll(/<(ag-[a-z-]+)/g)].map(m => m[1]));
        tags.delete('ag-pro-lock-card');   // a padlock card reads nothing
        const named = AgLibraryOutputs.CARDS.split(',').map(t => t.trim());
        expect([...tags].sort()).toEqual([...named].sort());
    });

    it('only chooses: no Re-scan, no Reload, and a line to Manage for a new speaker', () => {
        const out = flat(makeEl().render());
        expect(out).not.toContain('Re-scan');
        expect(out).not.toContain('Reload');
        expect(out).toMatch(/New speaker\? Search in\s*<span class="lib-manage-link-go">/);
    });

    it('the line under the speakers opens Manage on them', () => {
        const el = makeEl();
        const tpl = el._renderNetworkSpeakers();
        const link = tpl.values.find(v => v?.strings?.some(s => s.includes('lib-manage-link')));
        const click = link.values.find(v => typeof v === 'function');
        const target = { dispatchEvent: vi.fn() };
        click({ currentTarget: target });
        const [event] = target.dispatchEvent.mock.calls[0];
        expect(event.type).toBe('lib-manage');
        expect(event.bubbles).toBe(true);
        expect(event.detail).toEqual({ section: 'speakers' });
    });

    it('an input: its connectors only — a speaker plays AG\'s queue, not what a phone sends', () => {
        const out = flat(makeEl({ sourceId: 'src_shairport-sync' }).render());
        expect(out).not.toContain('<ag-hqplayer-output');
        expect(out).not.toContain('Network speakers');
    });

    it('HQPlayer behind its padlock on a Starter box, and nothing before the licence is read', () => {
        const starter = flat(makeEl({ _license: { pro: false } }).render());
        expect(starter).toContain('<ag-pro-lock-card name="HQPlayer"');
        expect(starter).not.toContain('<ag-hqplayer-output');
        const unknown = flat(makeEl({ _license: null }).render());
        expect(unknown).not.toContain('HQPlayer');
        expect(unknown).toContain('Network speakers');
    });

    it('under that padlock, the way to turn back on this box\'s own HQPlayer left off', () => {
        // Its switch is behind the padlock: off when Pro ended, it ran without a sound for
        // good. The card draws nothing unless it is so (ag-hqplayer-left-off.test.js).
        const starter = flat(makeEl({ _license: { pro: false } })._renderHqplayer());
        expect(starter).toMatch(/<\/ag-pro-lock-card>\s*<ag-hqplayer-left-off>/);
        expect(flat(makeEl()._renderHqplayer())).not.toContain('ag-hqplayer-left-off');
    });
});

describe('Roon: its zones', () => {
    it('lists Roon\'s zones in place of the connectors, the chosen one passed on', () => {
        const out = flat(makeEl({ sourceId: 'src_mono-sgen', zoneId: 'z1', _outputs: [{ id: 'usb', label: 'USB' }] }).render());
        expect(out).toContain('Roon zones');
        expect(out).toContain('<ag-roon-zone-list zone-id=z1');
        expect(out).not.toContain('lib-out-card');
        expect(out).not.toContain('Network speakers');   // a speaker never plays Roon
    });

    it('selects the zone chosen through the page, which stays on this tab', () => {
        const el = makeEl({ sourceId: 'src_mono-sgen' });
        const e = { detail: { zoneId: 'z2', zoneDisplayName: 'digital' }, stopPropagation: vi.fn() };
        el._onZoneSelect(e);
        expect(e.stopPropagation).toHaveBeenCalled();
        const sent = el.dispatchEvent.mock.calls[0][0];
        expect(sent.type).toBe('lib-source-change');
        expect(sent.bubbles).toBe(true);
        expect(sent.detail).toEqual({ sourceId: 'src_mono-sgen', zoneId: 'z2', zoneDisplayName: 'digital', keepView: true });
    });

    it('shows Roon behind its padlock on a Starter box', () => {
        const out = flat(makeEl({ sourceId: 'src_mono-sgen', locked: true }).render());
        expect(out).toContain('<ag-pro-lock-card name="Roon"');
        expect(out).not.toContain('<ag-roon-zone-list');
    });
});

describe('the outputs of a Pro source on a Starter box', () => {
    // HQPlayer's output is Pro: the core refuses the switch (review, 2026-10-15), so the
    // panel leads to the licence panel instead.
    const OUTPUTS = [{ id: 'usb', label: 'USB', system_device_id: 'hw:CARD=DAC,DEV=0', active: true },
        { id: 'toslink', label: 'Optical', system_device_id: 'hw:CARD=PCH,DEV=1', active: false }];
    /** Set on the USB one, at rest too. */
    const SET_ON_USB = { hqplayer: 'hw:CARD=DAC,DEV=0' };

    it('leads a tap to the licence panel, and switches nothing', async () => {
        const el = makeEl({ sourceId: 'src_hqplayer', locked: true });
        await el._activate({ id: 'toslink', active: false });
        expect(openLicensePanel).toHaveBeenCalledTimes(1);
        expect(apiPost).not.toHaveBeenCalled();
        expect(el._switching).toBe(null);
    });

    it('puts a padlock on each connector not chosen, none on the chosen one', () => {
        const el = makeEl({
            sourceId: 'src_hqplayer', locked: true, _outputs: OUTPUTS, _currentDevices: SET_ON_USB,
        });
        const [usb, optical] = flat(el.render()).split('class="lib-out-card').slice(1);
        expect(usb).not.toContain('<ag-pro-lock>');
        expect(optical).toContain('<ag-pro-lock></ag-pro-lock>');
    });

    it('says PLAYING on the chosen one, padlocked or not, while its engine plays', () => {
        const el = makeEl({
            sourceId: 'src_hqplayer', locked: true, _outputs: OUTPUTS,
            sources: withStatus('src_hqplayer', 'Playing'),
        });
        const [usb, optical] = flat(el.render()).split('class="lib-out-card').slice(1);
        expect(usb).toContain('PLAYING');
        expect(optical).not.toContain('PLAYING');
        expect(optical).toContain('<ag-pro-lock></ag-pro-lock>');
    });

    it('gives the cards that show the padlock the Pro tint, not the active one', () => {
        const out = flat(makeEl({
            sourceId: 'src_hqplayer', locked: true, _outputs: OUTPUTS, _currentDevices: SET_ON_USB,
        }).render());
        const cards = out.split('class="lib-out-card').slice(1);
        expect(cards[0]).not.toContain('lib-out-card--locked');   // USB, active
        expect(cards[1]).toContain('lib-out-card--locked');       // Optical, padlocked
    });

    it('lets the box\'s own player\'s connectors go free once HQPlayer plays no more', async () => {
        // Opened for what Roon plays through HQPlayer: that music over, they are MPD's.
        apiPost.mockResolvedValue({ success: true });
        const el = makeEl({ sourceId: 'src_hqplayer', locked: true, _hqplayerChosen: false, _outputs: OUTPUTS });
        const out = flat(el.render());
        expect(out).not.toContain('<ag-pro-lock>');
        expect(out).not.toContain('lib-out-card--locked');
        await el._activate(OUTPUTS[1]);
        expect(openLicensePanel).not.toHaveBeenCalled();
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'mpd', output: 'toslink' });
    });

    it('shows no padlock, and no word at rest, when the source is free', () => {
        const out = flat(makeEl({ locked: false, _outputs: OUTPUTS }).render());
        expect(out).not.toContain('lib-out-badge');
        expect(out).not.toContain('<ag-pro-lock>');
    });

    it('defaults to unlocked', () => {
        expect(new AgLibraryOutputs().locked).toBe(false);
    });
});

describe('the outputs read again', () => {
    // After a switch the list is read again: it used to blank behind "Loading…" for the
    // round trip, then come back drawn anew.
    const OUTPUTS = [{ id: 'usb', label: 'USB', active: true }, { id: 'toslink', label: 'Optical', active: false }];

    it('says "Loading…" only while there is nothing to show', () => {
        expect(flat(makeEl({ _loading: true }).render())).toContain('Loading…');
        const out = flat(makeEl({ _loading: true, _outputs: OUTPUTS }).render());
        expect(out).not.toContain('Loading…');
        expect(out.split('class="lib-out-card').length - 1).toBe(2);
    });
});

describe('before the sources\' kinds have come', () => {
    const OUTPUTS = [{ id: 'usb', label: 'USB', active: true }, { id: 'toslink', label: 'Optical', active: false }];

    it('says "Loading…", with no connector and no speaker to tap', () => {
        const out = flat(makeEl({ sourceId: 'src_shairport-sync', sources: [], _outputs: OUTPUTS }).render());
        expect(out).toContain('Loading…');
        expect(out).not.toContain('lib-out-card');
        expect(out).not.toContain('Network speakers');
    });

    it('steers nothing on a tap', async () => {
        const el = makeEl({ sourceId: 'src_shairport-sync', sources: [], _outputs: OUTPUTS });
        await el._activate({ id: 'toslink', active: false });
        expect(apiPost).not.toHaveBeenCalled();
        expect(announceOutputChange).not.toHaveBeenCalled();
        expect(el._switching).toBe(null);
    });

    it('shows the connectors once they have come', () => {
        const el = makeEl({ sourceId: 'src_shairport-sync', sources: [], _outputs: OUTPUTS });
        el.sources = SOURCES;
        const out = flat(el.render());
        expect(out).not.toContain('Loading…');
        expect(out).toContain('This box · AirPlay');
    });
});

describe('the output asked for, while the list is read again', () => {
    // The list stays on screen now: cleared before the read, the switching mark gave
    // ACTIVE — the frame now — back to the output left for the length of the read.
    it('says SWITCHING until the list has come back', async () => {
        apiPost.mockResolvedValue({ success: true });
        let answer;
        apiGet.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        const OUTPUTS = [{ id: 'usb', label: 'USB', active: true }, { id: 'toslink', label: 'Optical', active: false }];
        const el = makeEl({ _outputs: OUTPUTS });
        const done = el._activate({ id: 'toslink', active: false });
        await vi.waitFor(() => expect(apiGet).toHaveBeenCalledWith('/steering/status'));
        expect(el._switching).toBe('toslink');
        const cards = flat(el.render()).split('class="lib-out-card').slice(1);
        expect(cards[1]).toContain('SWITCHING');
        answer(status([{ id: 'usb', label: 'USB', active: false }, { id: 'toslink', label: 'Optical', active: true }]));
        await done;
        expect(el._switching).toBe(null);
    });
});
