/**
 * Unit tests for ag-mobile-pipeline.js — data acquisition only, no DOM mount.
 *
 * What these tests really pin down is that the pipeline tab STOPS POLLING.
 * It used to re-request /audio_pipeline/current every 5 s; measured on the box
 * (2026-07-27) that endpoint costs ~570 ms of server time, so an open tab burned
 * roughly seven minutes of CPU per hour on the machine that plays the music
 * (CLAUDE.md rule 12). Reintroducing a poll on that endpoint has to fail here.
 *
 * The steering went the same way: polled every 15 s, it followed this list onto the
 * computer beside the diagram. It is read again when the pipeline moves a service to
 * another output, and never on a timer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class {
        connectedCallback() {}
        disconnectedCallback() {}
    },
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn(), showConfirm: vi.fn() }));
// The page's newest pipeline (pipeline-state.js) holds what earlier tests sent: each
// reading here asks apiGet, and is counted as the request it makes. The ordering is real.
vi.mock('../../core/pipeline-state.js', async (importOriginal) => {
    const { apiGet } = await import('../../api.js');
    return {
        ...(await importOriginal()),
        currentPipeline: vi.fn(() => apiGet('/audio_pipeline/current')),
    };
});
vi.mock('../../ag-icons.js', () => ({
    iconSmartphone: '', iconServer: '', iconCpu: '', iconAudioWaveform: '',
    iconAudioLines: '', iconVolume: '', iconMusicNote: '', iconDatabase: '',
    iconConnection: '',
    // Pulled in by library-constants, which the origin badge resolves through.
    iconRadio: '', iconHardDrive: '', iconWifi: '', iconLibrary: '',
    iconExternalLink: '', iconCast: '',
}));
vi.mock('../atoms/ag-source-badge.js', () => ({}));
// The player-state stream is the component's second input. Subscribing is
// recorded rather than opened: the real store would build an EventSource.
const playerSubs = [];
vi.mock('../../library-store.js', () => ({
    subscribePlayerState: vi.fn((cb) => {
        playerSubs.push(cb);
        return () => { playerSubs.splice(playerSubs.indexOf(cb), 1); };
    }),
}));

import { apiGet, apiPost } from '../../api.js';
import { showToast, showConfirm } from '../../ui-helpers.js';
import { currentPipeline } from '../../core/pipeline-state.js';
import { flat } from '../../test-utils.js';
import { subscribePlayerState } from '../../library-store.js';
import { AgMobilePipeline } from './ag-mobile-pipeline.js';

const PIPELINE = '/audio_pipeline/current';
const STEERING = '/steering/status';

/** Count the calls made to one endpoint. */
const callsTo = (path) => apiGet.mock.calls.filter(([p]) => p === path).length;

/** The lists of a test, disconnected after it: one left listening answers the next test's events. */
const made = [];

function makeEl() {
    const el = new AgMobilePipeline();
    // customElements.define ran at import time; the lifecycle is driven by hand here.
    AgMobilePipeline._injectStyles = vi.fn();
    made.push(el);
    return el;
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    apiGet.mockResolvedValue({});
    playerSubs.length = 0;
});

afterEach(() => {
    for (const el of made.splice(0)) el.disconnectedCallback();
    vi.useRealTimers();
});

describe('ag-mobile-pipeline data acquisition', () => {
    it('requests the pipeline exactly once, then listens', async () => {
        const el = makeEl();
        el.connectedCallback();
        await vi.advanceTimersByTimeAsync(0);

        expect(callsTo(PIPELINE)).toBe(1);
    });

    it('reads it from the page\'s newest pipeline, which the diagram beside it shares', async () => {
        // On a computer the list sits beside the diagram, and both read the pipeline as
        // the page opens: ~570 ms of server time each, unless they share one reading.
        const el = makeEl();
        el.connectedCallback();
        await vi.advanceTimersByTimeAsync(0);

        expect(currentPipeline).toHaveBeenCalledOnce();
    });

    it('never polls the pipeline endpoint again, however long the tab stays open', async () => {
        const el = makeEl();
        el.connectedCallback();
        await vi.advanceTimersByTimeAsync(5 * 60_000);

        // The old code would sit at 60 calls here.
        expect(callsTo(PIPELINE)).toBe(1);
    });

    it('takes its updates from the SSE event instead', () => {
        const el = makeEl();
        el.connectedCallback();

        window.dispatchEvent(new CustomEvent('audio-pipeline-update', {
            detail: { streams: [{ id: 'src_mpd' }] },
        }));

        expect(el._pipeline).toEqual({ streams: [{ id: 'src_mpd' }] });
        expect(callsTo(PIPELINE)).toBe(1);  // the event costs no request
    });

    it('never polls the steering, however long the tab stays open', async () => {
        // It did, every 15 s: 240 requests an hour to the box for an open tab, hidden
        // or not — on a computer too, once the list sat beside the diagram.
        const el = makeEl();
        el.connectedCallback();
        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(callsTo(STEERING)).toBe(1);  // once on connect
    });

    it('reads the steering again when a service moves to another output — and only then', async () => {
        // Whoever made the switch — this list, the diagram, another device — the core
        // publishes the pipeline that follows it, and the pills follow at once.
        const at = (time, output) => ({
            timestamp: `2026-10-04T13:${time}`,
            nodes: [{ id: 'streamer_01', type: 'device',
                internal_services: [{ id: 'mpd', current_output: output }] }],
        });
        const send = (pipeline) => window.dispatchEvent(new CustomEvent('audio-pipeline-update', { detail: pipeline }));
        send(at('39:58', 'usb'));          // what the page holds as the list opens
        const el = makeEl();
        el.connectedCallback();
        await vi.advanceTimersByTimeAsync(0);

        send(at('40:01', 'usb'));
        send(at('40:31', 'usb'));          // published again, nothing moved (a command)
        expect(callsTo(STEERING)).toBe(1);

        send(at('40:35', 'toslink'));      // MPD switched to the optical output
        expect(callsTo(STEERING)).toBe(2);
    });

    it('keeps the newer pipeline when an older one comes after it', () => {
        // The offline replay of a saved pipeline, or a reading that came back late.
        const el = makeEl();
        el.connectedCallback();
        const send = (pipeline) => window.dispatchEvent(new CustomEvent('audio-pipeline-update', { detail: pipeline }));

        send({ timestamp: '2026-10-04T13:40:04', nodes: [] });
        send({ timestamp: '2026-10-04T13:40:01', nodes: [] });

        expect(el._pipeline.timestamp).toBe('2026-10-04T13:40:04');
    });

    it('stops listening and polling once disconnected', async () => {
        const el = makeEl();
        el.connectedCallback();
        await vi.advanceTimersByTimeAsync(0);
        el._pipeline = 'untouched';
        const steeringBefore = callsTo(STEERING);

        el.disconnectedCallback();
        window.dispatchEvent(new CustomEvent('audio-pipeline-update', { detail: { streams: [] } }));
        await vi.advanceTimersByTimeAsync(60_000);

        expect(el._pipeline).toBe('untouched');
        expect(callsTo(STEERING)).toBe(steeringBefore);
    });

    it('survives a failing backend without leaving the tab on the loader', async () => {
        apiGet.mockRejectedValue(new Error('backend down'));
        const el = makeEl();

        el.connectedCallback();
        await vi.advanceTimersByTimeAsync(0);

        expect(el._loading).toBe(false);
    });
});

describe('an empty signal path explains itself', () => {
    function withPipeline(pipeline) {
        const el = Object.create(AgMobilePipeline.prototype);
        el._pipeline = pipeline;
        return el;
    }

    it('names the output it found when the described chain does not mention it', () => {
        // Measured on a box: a HiFiBerry HAT playing, a chain describing USB and
        // optical, every device inactive — and a blank space where the path goes.
        const out = flat(withPipeline({
            nodes: [{
                type: 'device',
                device_type: 'streamer',
                outputs: [{ id: 'usb', label: 'USB Audio Output' },
                          { id: 'toslink', label: 'Optical Output' }],
                metadata: { unmatched_outputs: [{ label: 'HiFiBerry DAC+ Pro', output_type: 'analog' }] },
            }],
        })._renderNoChain());

        expect(out).toContain('HiFiBerry DAC+ Pro');
        expect(out).toContain('USB Audio Output');
        expect(out).toContain('CONFIG');
    });

    it('puts what is playing next to what is declared', () => {
        // Which of the two has to change is the whole question, and reading them
        // side by side answers it without knowing how the matching works.
        const out = flat(withPipeline({
            nodes: [{
                type: 'device',
                device_type: 'streamer',
                outputs: [{ id: 'usb', label: 'USB Audio Output' }],
                metadata: { unmatched_outputs: [{ label: 'HiFiBerry DAC+ Pro', output_type: 'analog' }] },
            }],
        })._renderNoChain());

        expect(out).toContain('Playing through');
        expect(out).toContain('Your chain declares');
    });

    it('names the box, not the whole chain, when its outputs are missing', () => {
        const out = flat(withPipeline({
            nodes: [{ type: 'device', device_type: 'streamer', outputs: [], metadata: {} }],
        })._renderNoChain());

        expect(out).toContain('no output on this box');
    });

    it('says the route could not be traced when music plays and nothing is undeclared', () => {
        // A correctly described HAT board: the kind is declared, so nothing is
        // reported undeclared — but the port never lit, because the activity
        // matcher works from the card's name. "Nothing is flowing" would be
        // flatly false while music plays.
        const out = flat(withPipeline({
            nodes: [{ type: 'device', device_type: 'streamer', outputs: [{ id: 'rca', label: 'Analog Out' }], metadata: {} }],
        })._renderNoChain({ playing: true }));

        // Template line-wrapping puts a newline inside the sentence: collapse
        // whitespace before matching, as a browser would render it.
        expect(out.replace(/\s+/g, ' ')).toContain('could not be traced');
        expect(out).not.toContain('Nothing is flowing');
    });

    it('says something plain when everything matches but nothing is playing', () => {
        const out = flat(withPipeline({
            nodes: [{ type: 'device', device_type: 'streamer', outputs: [], metadata: {} }],
        })._renderNoChain());

        expect(out).toContain('Nothing is flowing');
        // Assert on words the other branch really writes: 'does not mention'
        // appears nowhere in the component, so the negative was always true and
        // the two branch bodies could have been swapped unnoticed.
        expect(out).not.toContain('not one your described chain');
    });

    it('explains instead of drawing nothing when no device is active', () => {
        // The old behaviour: streams exist, no device is active, render ''.
        const el = withPipeline({
            nodes: [
                { id: 'src_mpd', type: 'service', status: 'active' },
                { id: 'streamer_01', type: 'device', device_type: 'streamer', status: 'inactive', outputs: [], metadata: {} },
            ],
        });
        el._getActiveStreams = () => [{ id: 'src_mpd', label: 'MPD', color: 'mpd' }];

        expect(flat(el._renderChain())).toContain('Signal chain');
    });
});

describe('what the panel says is declared', () => {
    function view(nodes) {
        const el = Object.create(AgMobilePipeline.prototype);
        el._pipeline = { nodes };
        return el;
    }

    it('names the box when only its own outputs are missing', () => {
        // A streamer with no declared ports serialises outputs: null, which says
        // nothing about the rest of the description. "No output at all" sent the
        // owner of a described DAC → amp → speakers chain to fix what was there.
        const out = flat(view([
            { type: 'device', device_type: 'streamer', outputs: null, metadata: {} },
            { type: 'device', device_type: 'converter', outputs: [] },
            { type: 'device', device_type: 'amplifier', outputs: [] },
        ])._renderNoChain());

        expect(out).toContain('no output on this box');
        expect(out).not.toContain('no output at all');
    });

    it('lists the declared outputs when there are some', () => {
        const out = flat(view([{
            type: 'device',
            device_type: 'streamer',
            outputs: [{ id: 'usb', label: 'USB Audio Output' }, { id: 'toslink', label: 'Optical Output' }],
            metadata: {},
        }])._renderNoChain());

        expect(out).toContain('USB Audio Output, Optical Output');
    });
});

describe('a card names where the audio comes from, not just what carries it', () => {
    /**
     * A pipeline with one active service and its now-playing block, which is all
     * `_getActiveStreams` reads.
     */
    function pipelineWith(serviceId, serviceName, npKey = 'mpd') {
        return {
            nodes: [
                {
                    type: 'device', device_type: 'streamer', status: 'active',
                    internal_services: [{ id: npKey, label: serviceName }],
                    metadata: { service_now_playing: { [npKey]: { title: 'Hot Slob', state: 'playing' } } },
                },
                { type: 'service', id: serviceId, name: serviceName, status: 'active' },
            ],
        };
    }

    /** Component with a pipeline and a player state already delivered. */
    function view(pipeline, sources) {
        const el = makeEl();
        el.connectedCallback();
        el._pipeline = pipeline;
        el._onPlayerState({ sources });
        return el;
    }

    it('reads the provider from the player state, which the pipeline does not carry', () => {
        // Measured on the box: /audio_pipeline/current has title/format and no
        // origin, so the card could only ever say "MPD" for a Qobuz album.
        const el = view(pipelineWith('src_mpd', 'MPD'), [
            { source_id: 'src_mpd', playing: true, origin: 'qobuz', protocol: 'mpd' },
        ]);
        const [stream] = el._getActiveStreams();

        expect(stream.origin).toBe('qobuz');
        expect(el._showOrigin(stream)).toBe(true);
    });

    it('prefers the server or station name over the generic word', () => {
        const el = view(pipelineWith('src_mpd', 'MPD'), [
            { source_id: 'src_mpd', playing: true, origin: 'upnp', origin_name: 'MinimServer', protocol: 'mpd' },
        ]);

        expect(el._getActiveStreams()[0].originName).toBe('MinimServer');
    });

    it('joins HQPlayer across the two ids the sides use for it', () => {
        // The pipeline node is the local daemon holding the PCM
        // (src_networkaudiod); the player's item is the engine (src_hqplayer).
        // Without the alias the card would find no origin at all.
        const el = view(pipelineWith('src_networkaudiod', 'HQPlayer NAA', 'networkaudiod'), [
            { source_id: 'src_hqplayer', playing: true, origin: 'qobuz', protocol: 'hqplayer' },
        ]);
        const [stream] = el._getActiveStreams();

        expect(stream.origin).toBe('qobuz');
        expect(el._showOrigin(stream)).toBe(true);
    });

    it.each([
        ['src_cast_renderer', 'Google Cast', 'cast_renderer'],
        ['src_upnp_renderer', 'UPnP speaker', 'upnp_renderer'],
        ['src_airplay_renderer', 'AirPlay speaker', 'airplay_renderer'],
    ])('joins a network speaker across its two ids too (%s)', (nodeId, label, handle) => {
        // The pipeline names the speaker's service as the box's are named (src_…); the
        // player names it by its routing handle.
        const el = view(pipelineWith(nodeId, label, handle), [
            { source_id: handle, playing: true, origin: 'library', protocol: 'cast' },
        ]);
        const [stream] = el._getActiveStreams();

        expect(stream.title).toBe('Hot Slob');
        expect(stream.origin).toBe('library');
    });

    it.each([
        ['src_airplay_renderer', 'AirPlay speaker', 'airplay_renderer', 'shairport-sync', 'airplay'],
        ['src_upnp_renderer', 'UPnP speaker', 'upnp_renderer', 'upmpdcli', 'upmpdcli'],
        ['src_cast_renderer', 'Google Cast', 'cast_renderer', null, null],
    ])('draws a speaker AG sends to apart from the box\'s own receiver (%s)', (nodeId, label, handle, receiver, steered) => {
        // "airplay", "upnp": the speaker carries the receiver's word, and only the receiver
        // plays on the box's outputs. The UPnP speaker was offered them all (2026-12-26).
        const el = view(pipelineWith(nodeId, label, handle), [
            { source_id: handle, playing: true, origin: 'library', protocol: 'airplay' },
        ]);
        el._steering = {
            steerability: { airplay: true, mpd: true, upmpdcli: true },
            available_outputs: [{ id: 'usb', label: 'USB', active: true }],
            current_devices: {},
        };
        const [stream] = el._getActiveStreams();

        expect(stream.color).toBe('default');
        expect(el._steerSvcForStream(stream)).toBeNull();
        expect(el._renderStreamOutputPills(stream)).toBe('');
        // The receiver keeps its colour and its pills.
        if (receiver) {
            expect(el._steerSvcForStream({ id: `src_${receiver}`, color: el._colorKey(receiver) })).toBe(steered);
        }
    });

    it('stays quiet when the provider would only repeat the transport', () => {
        const el = view(pipelineWith('src_shairport-sync', 'AirPlay', 'shairport-sync'), [
            { source_id: 'src_shairport-sync', playing: true, origin: 'airplay', protocol: 'mpris' },
        ]);

        expect(el._showOrigin(el._getActiveStreams()[0])).toBe(false);
    });

    it('stays quiet when the two pills merely word the same thing differently', () => {
        // "HQPlayer NAA" beside "HQPlayer" says one thing twice. The name is
        // still what the players need, where no transport pill stands next to
        // it — this is the pipeline declining a repeat, not the name being wrong.
        const el = view(pipelineWith('src_networkaudiod', 'HQPlayer NAA', 'networkaudiod'), [
            { source_id: 'src_hqplayer', playing: true, origin: 'external', protocol: 'hqplayer' },
        ]);
        const [stream] = el._getActiveStreams();

        expect(stream.originName).toBe('HQPlayer');
        expect(el._showOrigin(stream)).toBe(false);
    });

    it('stays quiet for an origin that names no provider at all', () => {
        // upmpdcli streams report origin 'mpris' — the core's "a player is
        // streaming and AG cannot say from where", shown as "Stream". Beside a
        // pill already reading "UPnP Bridge" it is furniture.
        const el = view(pipelineWith('src_upmpdcli', 'UPnP Bridge', 'upmpdcli'), [
            { source_id: 'src_upmpdcli', playing: true, origin: 'mpris', protocol: 'mpris' },
        ]);

        expect(el._showOrigin(el._getActiveStreams()[0])).toBe(false);
    });

    it('says nothing rather than guessing when the player knows no origin', () => {
        const el = view(pipelineWith('src_mpd', 'MPD'), [
            { source_id: 'src_mpd', playing: true, origin: null, protocol: 'mpd' },
        ]);

        expect(el._showOrigin(el._getActiveStreams()[0])).toBe(false);
    });
});

/** The pipeline names no track for HQPlayer: its card says what the mini player shows. */
describe("HQPlayer's card names its track, which only the player knows", () => {
    /** The nodes of a box that plays through this service, as the core sends them. */
    const playing = (id, name, format) => ({ nodes: [
        { type: 'device', device_type: 'streamer', status: 'active', metadata: {},
          internal_services: [{ id, label: name, status: 'active' }] },
        { type: 'service', id: `src_${id}`, name, status: 'active',
          metadata: { service_id: id, volume: null, source_format: format } },
    ] });
    const OWN = playing('hqplayerd', 'HQPlayer Embedded', '32bit | 192kHz');
    const NAA = playing('networkaudiod', 'HQPlayer NAA', '32bit | 192kHz');
    const TRACK = { source_id: 'src_hqplayer', playing: true, protocol: 'hqplayer', origin: 'library',
        title: 'So What', artist: 'Miles Davis', album: 'Kind of Blue', playback_status: 'Playing',
        source_format: 'PCM | 192kHz', volume: 80 };

    /** The list of this pipeline, the player saying what HQPlayer plays. */
    function list(pipeline, source = TRACK) {
        const el = makeEl();
        el.connectedCallback();
        el._pipeline = pipeline;
        el._onPlayerState({ sources: [source] });
        return el;
    }

    const card = (el) => flat(el._renderNowPlayingCards()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

    it.each([['the box\'s own', OWN], ['one that streams to its NAA', NAA]])(
        'the track, where it comes from, and the line the player shows: %s', (_, pipeline) => {
            const el = list(pipeline);
            expect(el._getActiveStreams()).toMatchObject([{ title: 'So What', artist: 'Miles Davis',
                album: 'Kind of Blue', origin: 'library', state: 'playing', volume: 80,
                format: 'PCM | 192kHz' }]);
            expect(el._showOrigin(el._getActiveStreams()[0])).toBe(true);
            expect(card(el)).toContain('So What Miles Davis Kind of Blue ▶ PLAYING PCM 192kHz VOL 80%');
            expect(card(el)).not.toContain('Stream active');
        });

    it('follows the track, the pause and the volume', () => {
        const el = list(OWN);
        el._onPlayerState({ sources: [{ ...TRACK, title: 'Blue in Green', playback_status: 'Paused', volume: 40 }] });
        expect(card(el)).toContain('Blue in Green Miles Davis Kind of Blue ⏸ PAUSED PCM 192kHz VOL 40%');
    });

    it('driven from its own remote, it tells no title: its format and its volume are said', () => {
        const el = list(OWN, { ...TRACK, origin: 'external', title: null, artist: null, album: null });
        expect(card(el)).toContain('Stream active ▶ PLAYING PCM 192kHz VOL 80%');
        expect(el._showOrigin(el._getActiveStreams()[0])).toBe(false);   // "HQPlayer" twice
    });

    it('a service the pipeline names a track of keeps that one', () => {
        const mpd = playing('mpd', 'MPD', 'FLAC | 16bit | 44.1kHz');
        mpd.nodes[0].metadata.service_now_playing = { mpd: { title: 'Nawwâr', state: 'playing' } };
        const el = list(mpd, { ...TRACK, source_id: 'src_mpd', protocol: 'mpd', title: 'The one before' });
        expect(el._getActiveStreams()).toMatchObject([
            { title: 'Nawwâr', artist: undefined, format: 'FLAC | 16bit | 44.1kHz', origin: 'library' }]);
    });
});

describe('reading the player stream costs the box nothing', () => {
    it('joins the stream the mini player already holds open, without a request', () => {
        const el = makeEl();
        el.connectedCallback();

        expect(subscribePlayerState).toHaveBeenCalledTimes(1);
        expect(callsTo('/player/state')).toBe(0);
        expect(callsTo('/player/state/snapshot')).toBe(0);
    });

    it('ignores a tick that changes nothing, instead of re-rendering the tab', () => {
        // The stream carries the playback position: it fires about once a second
        // whether the origin moved or not (CLAUDE.md rule 12).
        const el = makeEl();
        el.connectedCallback();
        const sources = [{ source_id: 'src_mpd', playing: true, origin: 'qobuz', protocol: 'mpd' }];

        el._onPlayerState({ sources });
        const first = el._sources;
        el._onPlayerState({ sources: [{ ...sources[0], elapsed: 42 }] });

        expect(el._sources).toBe(first);       // same object — no state change
    });

    it('ignores the bitrate of a radio, which moves at every read', () => {
        const el = makeEl();
        el.connectedCallback();
        const radio = (kbps) => ({ sources: [{ source_id: 'src_mpd', playing: true, origin: 'radio',
            protocol: 'mpd', title: 'Nawwâr', source_format: `AAC | ${kbps}kbps | 48kHz` }] });

        el._onPlayerState(radio(193));
        const first = el._sources;
        el._onPlayerState(radio(201));

        expect(el._sources).toBe(first);
        expect(first.src_mpd.track.format).toBe('AAC | 48kHz');
    });

    it('does take the change when the track moves to another provider', () => {
        const el = makeEl();
        el.connectedCallback();

        el._onPlayerState({ sources: [{ source_id: 'src_mpd', playing: true, origin: 'qobuz', protocol: 'mpd' }] });
        const first = el._sources;
        el._onPlayerState({ sources: [{ source_id: 'src_mpd', playing: true, origin: 'radio', origin_name: 'FIP', protocol: 'mpd' }] });

        expect(el._sources).not.toBe(first);
        expect(el._sources.src_mpd).toMatchObject({ origin: 'radio', name: 'FIP' });
    });

    it('lets go of the stream when the tab is left', () => {
        const el = makeEl();
        el.connectedCallback();
        expect(playerSubs.length).toBe(1);

        el.disconnectedCallback();

        expect(playerSubs.length).toBe(0);
    });
});

describe('a service moved to another output', () => {
    it('back on the box from a speaker: the tracks that did not follow are told', async () => {
        apiPost.mockResolvedValue({ success: true,
            left_behind: { moved: 100, left: 40, in_box_queue: false } });
        const el = makeEl();
        el._steering = { steerability: { mpd: true } };
        await el._switchStreamOutput({ id: 'src_mpd', color: 'mpd' }, 'toslink');
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'mpd', output: 'toslink' });
        expect(callsTo(STEERING)).toBe(1);
        expect(showToast.mock.calls).toEqual([
            ['warning', 'Only 100 tracks moved', '40 more did not follow.']]);
        expect(showConfirm).not.toHaveBeenCalled();
    });

    // Moved, the AirPlay receiver restarts: a tap here asks first, as in the Outputs tab.
    describe('AirPlay, asked first', () => {
        const AIRPLAY = { id: 'src_shairport-sync', color: 'airplay' };
        const list = () => {
            const el = makeEl();
            el._steering = { steerability: { airplay: true } };
            return el;
        };

        it('says nothing to the core until the answer, then moves it once', async () => {
            let answer;
            showConfirm.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
            apiPost.mockResolvedValue({ success: true });
            const el = list();
            const done = el._switchStreamOutput(AIRPLAY, 'analog');
            // A second tap before the dialog covers the page asks nothing more.
            await el._switchStreamOutput(AIRPLAY, 'hdmi');
            expect(showConfirm).toHaveBeenCalledTimes(1);
            expect(apiPost).not.toHaveBeenCalled();

            answer(true);
            await done;
            expect(apiPost.mock.calls).toEqual([
                ['/steering/switch-output', { service: 'airplay', output: 'analog' }]]);
            expect(callsTo(STEERING)).toBe(1);
        });

        it('declined: nothing is sent, and the outputs can be tapped again', async () => {
            showConfirm.mockResolvedValue(false);
            const el = list();
            await el._switchStreamOutput(AIRPLAY, 'analog');
            expect(apiPost).not.toHaveBeenCalled();
            expect(callsTo(STEERING)).toBe(0);
            expect(el._switching).toBe(false);
        });

        it('and the box\'s own HQPlayer, which restarts too, in its own words', async () => {
            showConfirm.mockResolvedValue(false);
            const el = makeEl();
            el._steering = { steerability: { hqplayerd: true } };
            await el._switchStreamOutput({ id: 'src_hqplayerd', color: 'default' }, 'analog');
            expect(showConfirm.mock.calls.map(([title]) => title)).toEqual(['Switch HQPlayer output?']);
            expect(apiPost).not.toHaveBeenCalled();
        });
    });

    // Sent there again, AirPlay or HQPlayer would restart all the same, and the music be cut
    // for nothing. The Outputs tab ignores that tap too.
    describe('onto the output it is on already', () => {
        const OUTPUTS = [
            { id: 'usb', label: 'USB', system_device_id: 'hw:CARD=DAC,DEV=0', active: true },
            { id: 'toslink', label: 'Optical', system_device_id: 'hw:CARD=PCH,DEV=1', active: false }];
        const STREAMS = { airplay: { id: 'src_shairport-sync', color: 'airplay' },
            hqplayerd: { id: 'src_hqplayerd', color: 'default' }, mpd: { id: 'src_mpd', color: 'mpd' } };

        /** Tap an output's pill under a service's card, the core saying where it is set. */
        const tap = async (service, output, devices) => {
            const el = makeEl();
            el._steering = { steerability: { [service]: true }, available_outputs: OUTPUTS,
                current_devices: devices };
            const pills = el._renderStreamOutputPills(STREAMS[service]).values.find(Array.isArray);
            await pills[OUTPUTS.findIndex(({ id }) => id === output)].values
                .find((value) => typeof value === 'function')();
        };

        beforeEach(() => {
            showConfirm.mockResolvedValue(true);
            apiPost.mockResolvedValue({ success: true });
        });

        it.each(['airplay', 'hqplayerd'])('the tap is ignored: %s', async (service) => {
            await tap(service, 'usb', { [service]: 'hw:CARD=DAC,DEV=0' });
            expect(showConfirm).not.toHaveBeenCalled();
            expect(apiPost).not.toHaveBeenCalled();

            await tap(service, 'toslink', { [service]: 'hw:CARD=DAC,DEV=0' });
            expect(showConfirm).toHaveBeenCalledOnce();
            expect(apiPost).toHaveBeenCalledOnce();
        });

        it('one marked while the service\'s own is not known is taken: it may be elsewhere', async () => {
            await tap('airplay', 'usb', {});
            expect(apiPost).toHaveBeenCalledOnce();
        });

        it('MPD\'s is sent as before: it moves without a cut', async () => {
            await tap('mpd', 'usb', { mpd: 'hw:CARD=DAC,DEV=0' });
            expect(apiPost).toHaveBeenCalledOnce();
        });
    });

    // As in the Outputs tab: without the reason, the tap would seem lost.
    it('refused by the box: the reason is told, and the outputs are read again', async () => {
        apiPost.mockRejectedValue(new Error('ALSA device not detected by system'));
        const el = makeEl();
        el._steering = { steerability: { mpd: true } };
        await el._switchStreamOutput({ id: 'src_mpd', color: 'mpd' }, 'toslink');
        expect(showToast.mock.calls).toEqual([
            ['error', 'Output switch failed', 'ALSA device not detected by system']]);
        expect(callsTo(STEERING)).toBe(1);
        expect(el._switching).toBe(false);
    });
});

describe('a card writes the format MPD plays', () => {
    /** The card's format for a pipeline whose MPD node and streamer say what it plays. */
    function formatOf({ sourceFormat, np = {} }) {
        const el = makeEl();
        el.connectedCallback();
        el._pipeline = {
            nodes: [
                {
                    type: 'device', device_type: 'streamer', status: 'active',
                    internal_services: [{ id: 'mpd', label: 'MPD' }],
                    metadata: { service_now_playing: { mpd: { title: 'Nawwâr', state: 'playing', ...np } } },
                },
                { type: 'service', id: 'src_mpd', name: 'MPD', status: 'active',
                  metadata: { service_id: 'mpd', source_format: sourceFormat } },
            ],
        };
        return el._getActiveStreams()[0].format;
    }

    it('shows the line the core composed, the one the player shows', () => {
        // A lossy codec has no bit depth: the core writes its bitrate in its place.
        expect(formatOf({ sourceFormat: 'MP3 | 128kbps | 44.1kHz',
                          np: { format: 'MP3', sample_bits: null, sample_rate: 44100, bitrate: 128 } }))
            .toBe('MP3 | 128kbps | 44.1kHz');
    });

    it('names a CD, which the streamer block could not: it has no codec', () => {
        expect(formatOf({ sourceFormat: 'PCM | 16bit | 44.1kHz',
                          np: { format: null, sample_bits: 16, sample_rate: 44100 } }))
            .toBe('PCM | 16bit | 44.1kHz');
    });

    it.each([
        [24, 96000, 'FLAC | 24bit | 96kHz'],
        [16, 44100, 'FLAC | 16bit | 44.1kHz'],
        [undefined, 44100, 'FLAC'],
    ])('writes it from the streamer block when the core composed none: %s bits, %s Hz', (bits, rate, line) => {
        expect(formatOf({ sourceFormat: undefined,
                          np: { format: 'FLAC', sample_bits: bits, sample_rate: rate } })).toBe(line);
    });
});

describe("a card writes the format Roon plays, the player's line", () => {
    /** The card's format for a pipeline whose only service is the one given. */
    function formatOf(service) {
        const el = makeEl();
        el.connectedCallback();
        el._pipeline = {
            nodes: [
                {
                    type: 'device', device_type: 'streamer', status: 'active',
                    internal_services: [{ id: 'roonbridge', label: 'Roon Bridge' }], metadata: {},
                },
                { type: 'service', status: 'active', ...service },
            ],
        };
        return el._getActiveStreams()[0].format;
    }

    const roon = (metadata) => ({ id: 'src_mono-sgen', name: 'Roon', metadata });

    it.each(['44.1kHz', '16bit | 44.1kHz', 'ALAC | 16bit | 44.1kHz'])(
        'writes what the player does: %s', (format) => {
            expect(formatOf(roon({ service_id: 'mono-sgen', source_format: format }))).toBe(format);
        });

    it('writes a DSD as the player does', () => {
        expect(formatOf(roon({ service_id: 'mono-sgen', source_format: 'DSD | DSD64' })))
            .toBe('DSD | DSD64');
    });

    it('writes nothing while the core names nothing', () => {
        expect(formatOf(roon({ service_id: 'mono-sgen' }))).toBeNull();
        expect(formatOf(roon(undefined))).toBeNull();
    });

    it('leaves the other players written from their block', () => {
        // AirPlay's line is not read off its node: with no block, it has none.
        expect(formatOf({ id: 'src_shairport-sync', name: 'AirPlay',
                          metadata: { service_id: 'shairport-sync',
                                      source_format: 'ALAC | 16bit | 44.1kHz' } })).toBeNull();
    });
});

describe("the line under a card's track", () => {
    const line = (stream) => flat(makeEl()._renderStatusLine(stream)).replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ').trim();

    it.each([
        [{ state: 'playing', format: 'ALAC | 16bit | 44.1kHz', volume: 35 }, '▶ PLAYING ALAC 16bit 44.1kHz VOL 35%'],
        // Roon's log names a track's format up to 6 s after it starts: the line went
        // meanwhile, and the chain under it moved at each track.
        [{ state: 'playing', format: null, volume: 35 }, '▶ PLAYING VOL 35%'],
        [{ state: 'paused', format: null, volume: null }, '⏸ PAUSED'],
        [{ state: undefined, format: '44.1kHz', volume: null }, '44.1kHz'],
        [{ state: undefined, format: null, volume: 0 }, 'VOL 0%'],
    ])('says what is known: %j', (stream, said) => {
        expect(line(stream)).toBe(said);
    });

    it('is not drawn with nothing to say', () => {
        for (const state of [undefined, 'stopped']) {
            expect(makeEl()._renderStatusLine({ state, format: null, volume: null })).toBe('');
        }
    });

    it('marks what plays, and dims what is paused', () => {
        const drawn = (state) => flat(makeEl()._renderStatusLine({ state, format: null, volume: null }));
        expect(drawn('playing')).not.toContain('dim');
        expect(drawn('paused')).toContain('dim');
    });
});

/**
 * Pipelines as the core builds them (modules/audio_pipeline/roon_zone_node.py and
 * network_speaker_node.py): the chain a box describes, and the device a stream plays on
 * outside it. Seen on a Roon Server box (2026-12-26): Roon played on a Google speaker
 * across the house, the list said "Stream active", and that its route could not be traced.
 */
describe('each stream has its own track and its own chain', () => {
    const device = (id, device_type, name, extra = {}) => ({
        id, type: 'device', device_type, name, status: 'active', metadata: {}, ...extra });
    const service = (id, label, status = 'inactive') => ({ id, label, status });
    const streamer = (extra = {}) => device('streamer_01', 'streamer', 'Music Streamer', {
        internal_services: [service('mpd', 'MPD', 'active'), service('roonbridge', 'Roon Bridge'),
            service('roonserver', 'Roon Server', 'active')], ...extra });
    const HIFI = [device('dac_01', 'converter', 'Heed Abacus'), device('amp_01', 'amplifier', 'Naim Nait 2'),
        device('speakers_01', 'output', 'Rogers LS3/5a')];
    const AT_REST = HIFI.map(d => ({ ...d, status: 'inactive' }));
    const HIFI_LINKS = [
        { source_id: 'streamer_01', target_id: 'dac_01', link_type: 'physical', connector: 'usb-a', active: true },
        { source_id: 'dac_01', target_id: 'amp_01', link_type: 'physical', connector: 'rca', active: true },
        { source_id: 'amp_01', target_id: 'speakers_01', link_type: 'physical', connector: 'banana', active: true },
    ];
    const MPD = { id: 'src_mpd', type: 'service', name: 'MPD', status: 'active',
        metadata: { service_id: 'mpd', title: 'So What' } };
    const roon = (elsewhere, extra = {}) => ({
        id: 'src_mono-sgen', type: 'service', name: 'Roon', status: 'active', volume: 20,
        metadata: { service_id: 'mono-sgen', title: 'Porto-Vecchio', artist: 'Julien Doré',
            album: 'Løve', playback_status: 'Playing', source_format: '44.1kHz',
            zone_id: 'z1', zone_display_name: 'Google Next', zone_elsewhere: elsewhere, ...extra } });
    const ZONE = device('roon_zone', 'output', 'Google Next', { model: 'Roon zone',
        metadata: { topology_type: 'roon_zone', zone_id: 'z1', source_id: 'src_mono-sgen' } });
    const toZone = (from) => ({ source_id: from, target_id: 'roon_zone', link_type: 'network',
        connector: null, active: true, service_name: 'Roon' });
    const SPEAKER = device('network_speaker', 'output', 'Nest Mini',
        { metadata: { topology_type: 'network_speaker', source_id: 'src_cast_renderer' } });
    const CAST = { id: 'src_cast_renderer', type: 'service', name: 'Google Cast', status: 'active', metadata: {} };

    /** A list of this pipeline, on a box whose services can all change output. */
    function list(nodes, links = []) {
        const el = makeEl();
        el.connectedCallback();
        el._pipeline = { nodes, links };
        el._loading = false;
        el._steering = { steerability: { mpd: true, roonbridge: true },
            available_outputs: [{ id: 'usb', label: 'USB', active: true }], current_devices: {} };
        return el;
    }

    /** Each stream's chain: its devices, the services named on them, the connectors between. */
    function chains(el) {
        return Object.fromEntries(el._getActiveStreams().map(stream => [stream.id,
            el._getChainForStream(stream).map(({ dev, streamSvcs, connectorLabel }) =>
                [dev.name, ...streamSvcs.map(s => s.label), ...(connectorLabel ? [connectorLabel] : [])])]));
    }

    const words = (el) => flat(el.render()).replace(/\s+/g, ' ');

    it('shows what Roon plays in another room, and its way there', () => {
        const el = list([streamer(), ...AT_REST, ZONE, roon(true)], [toZone('streamer_01')]);
        expect(chains(el)).toEqual({ 'src_mono-sgen': [
            ['Music Streamer', 'Roon Server', 'NETWORK'], ['Google Next']] });
        const drawn = words(el);
        expect(drawn).toContain('Porto-Vecchio');
        expect(drawn).toContain('Julien Doré');
        expect(drawn).toContain('Løve');
        expect(drawn).toContain('▶ PLAYING');
        expect(drawn).not.toContain('Stream active');
        expect(drawn).not.toContain('could not be traced');
    });

    it('keeps the line of a track whose format Roon has not named yet', () => {
        const el = list([streamer(), ...AT_REST, ZONE, roon(true, { source_format: null })],
            [toZone('streamer_01')]);
        expect(words(el)).toMatch(/▶ PLAYING.*VOL 20%/);
    });

    it('offers none of the box\'s outputs for it: it plays on none', () => {
        const el = list([streamer(), ...AT_REST, ZONE, roon(true)], [toZone('streamer_01')]);
        const [stream] = el._getActiveStreams();
        expect(el._renderStreamOutputPills(stream)).toBe('');
        // On the box, they stay.
        expect(el._steerSvcForStream({ ...stream, elsewhere: false })).toBe('roonbridge');
    });

    it('starts it from the server your chain describes, when Roon runs there', () => {
        const server = device('music_server_01', 'server', 'Music Server', { status: 'inactive',
            internal_services: [service('roon_server', 'Roon Server', 'active')] });
        const el = list([server, streamer({ status: 'inactive' }), ...AT_REST, ZONE, roon(true)],
            [toZone('music_server_01')]);
        expect(chains(el)['src_mono-sgen']).toEqual([['Music Server', 'NETWORK'], ['Google Next']]);
    });

    it('shows the room alone when nothing says where Roon plays from', () => {
        const el = list([streamer({ status: 'inactive' }), ...AT_REST, ZONE, roon(true)]);
        expect(chains(el)['src_mono-sgen']).toEqual([['Google Next']]);
        expect(words(el)).toContain('Google Next');
        expect(words(el)).not.toContain('could not be traced');
    });

    it('keeps two streams apart: the box\'s hi-fi for one, the other room for the other', () => {
        const el = list([streamer(), ...HIFI, ZONE, MPD, roon(true)], [...HIFI_LINKS, toZone('streamer_01')]);
        expect(chains(el)).toEqual({
            src_mpd: [['Music Streamer', 'MPD', 'USB-A'], ['Heed Abacus', 'RCA'],
                ['Naim Nait 2', 'BANANA'], ['Rogers LS3/5a']],
            'src_mono-sgen': [['Music Streamer', 'Roon Server', 'NETWORK'], ['Google Next']],
        });
    });

    it('shows what Roon plays on the box, through the service that receives it there', () => {
        // Roon Bridge: the server's own card names the zone too, and the list found neither.
        const bridge = streamer({ internal_services: [service('mpd', 'MPD', 'active'),
            service('roonbridge', 'Roon Bridge', 'active')] });
        const el = list([bridge, ...HIFI, roon(false)], HIFI_LINKS);
        expect(el._getActiveStreams()[0]).toMatchObject(
            { title: 'Porto-Vecchio', artist: 'Julien Doré', state: 'playing', volume: 20 });
        expect(chains(el)['src_mono-sgen'].map(([name, ...rest]) => [name, rest[0]])).toEqual([
            ['Music Streamer', 'Roon Bridge'], ['Heed Abacus', 'RCA'], ['Naim Nait 2', 'BANANA'],
            ['Rogers LS3/5a', undefined]]);
    });

    it('keeps Roon\'s two streams apart: the zone chosen, and what this box plays beside it', () => {
        const here = { ...roon(false, { title: 'So What', artist: 'Miles Davis', zone_id: 'z2',
            zone_display_name: 'digital', source_format: 'DSD | DSD64' }), id: 'src_roon', volume: 70 };
        // The streamer names one track for Roon Server — found by its label when its owner
        // calls it "Roon": the zone chosen's.
        const box = streamer({
            internal_services: [service('roonserver', 'Roon', 'active')],
            metadata: { service_now_playing: { roonserver: { title: 'Porto-Vecchio', state: 'playing', volume: 20 } } } });
        const el = list([box, ...HIFI, ZONE, roon(true), here], [...HIFI_LINKS, toZone('streamer_01')]);
        expect(el._getActiveStreams().map(({ id, title, format, volume, color, elsewhere }) =>
            [id, title, format, volume, color, elsewhere])).toEqual([
            ['src_mono-sgen', 'Porto-Vecchio', '44.1kHz', 20, 'default', true],
            ['src_roon', 'So What', 'DSD | DSD64', 70, 'default', false]]);
        expect(chains(el)).toEqual({
            'src_mono-sgen': [['Music Streamer', 'Roon', 'NETWORK'], ['Google Next']],
            src_roon: [['Music Streamer', 'Roon', 'USB-A'], ['Heed Abacus', 'RCA'],
                ['Naim Nait 2', 'BANANA'], ['Rogers LS3/5a']],
        });
        // The box's outputs are offered for what it plays, and for it alone.
        expect(el._getActiveStreams().map(stream => el._steerSvcForStream(stream))).toEqual([null, 'roonbridge']);
    });

    it('gives a network speaker its own chain too, and not to what plays on the box', () => {
        const el = list([streamer({ internal_services: [service('cast_renderer', 'Google Cast', 'active'),
            service('roonserver', 'Roon Server', 'active')] }), ...HIFI, SPEAKER, CAST, roon(false)],
        [...HIFI_LINKS, { source_id: 'streamer_01', target_id: 'network_speaker', link_type: 'network',
            connector: 'cast', active: true, service_name: 'Google Cast' }]);
        expect(chains(el)).toEqual({
            src_cast_renderer: [['Music Streamer', 'Google Cast', 'CAST'], ['Nest Mini']],
            'src_mono-sgen': [['Music Streamer', 'Roon Server', 'USB-A'], ['Heed Abacus', 'RCA'],
                ['Naim Nait 2', 'BANANA'], ['Rogers LS3/5a']],
        });
    });

    it('leaves the box out of the way of a speaker that fetches its track itself', () => {
        // The core still links it to the streamer, with no service on the link.
        const el = list([streamer(), ...HIFI, SPEAKER, CAST, MPD], [...HIFI_LINKS,
            { source_id: 'streamer_01', target_id: 'network_speaker', link_type: 'network',
                connector: 'cast', active: false, service_name: null }]);
        expect(chains(el).src_cast_renderer).toEqual([['Nest Mini']]);
    });
});
