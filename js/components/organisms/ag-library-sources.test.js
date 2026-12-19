/**
 * Unit tests for ag-library-sources.js — which card the screen lights, and which
 * entries it lists at all.
 *
 * The real methods are called on a bare instance rather than reimplemented here:
 * a copy of the logic would keep passing after the component stopped agreeing
 * with it, which is exactly how the defect these tests guard went unnoticed.
 *
 * Covers:
 * - The badge follows the SOURCE (a station), not the engine carrying it (MPD)
 * - Nothing playing lights nothing, even though a source stays selected
 * - An input lights up on its own node — its origin names a door, not a catalogue
 * - The list is split by type, so a new source needs no edit here
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// api.js demands authentication at import time and throws in this environment,
// so it is stubbed the way library-constants.test.js already stubs it. The
// component itself is imported for real — a copy of its logic would keep passing
// after the component stopped agreeing with it.
vi.mock('../../api.js', () => ({
    apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn(),
}));
vi.mock('../../library-store.js', () => ({
    getSnapshot: vi.fn(), subscribePlayerState: vi.fn(() => () => {}),
    getRoonZones: vi.fn(), hasSubscription: vi.fn(),
}));
// The dialog itself is covered in ui-helpers.test.js; here only the answer matters.
vi.mock('../../ui-helpers.js', () => ({ confirmRemoval: vi.fn(async () => false) }));

const { AgLibrarySources } = await import('./ag-library-sources.js');
const { BROWSE_KINDS, INPUT_KINDS } = await import('../library-constants.js');
const { getSnapshot } = await import('../../library-store.js');
const { nothing } = await import('lit');
const { flat } = await import('../../test-utils.js');

/**
 * Build an instance with no DOM and no lifecycle.
 *
 * `_playingId` is defined as an own data property: Lit turns declared state into
 * a reactive accessor on the prototype, and assigning through it on an object
 * that never ran a constructor reaches for internals that do not exist.
 *
 * @param {string} [playingId] - Value to shadow the reactive property with.
 * @returns {AgLibrarySources} The instance.
 */
function bare(playingKey) {
    const el = Object.create(AgLibrarySources.prototype);
    if (playingKey !== undefined) {
        Object.defineProperty(el, '_playingKey', { value: playingKey, writable: true });
    }
    return el;
}

/**
 * @param {AgLibrarySources} el - Instance under test.
 * @param {object} state - PlayerState.
 * @returns {Array<string>} The sources it would light, sorted.
 */
function lit(el, state) {
    const key = el._playingKeyFrom(state);
    return key ? key.split('\n') : [];
}

/** Origin → content source, mirroring the backend's CONTENT_SOURCE_BY_ORIGIN.
 *  `library` is in it for the same reason it is there: a local track played by
 *  something else (a push to HQPlayer) still comes from the local library, and
 *  naming the thing playing it would name a routing handle no card can match.
 *  A UPnP server is absent on purpose — nothing derives its udn from an origin,
 *  which is why those tests pass `contentSourceId` explicitly. */
const CONTENT_SOURCE = {
    library: 'src_mpd', qobuz: 'src_qobuz', tidal: 'src_tidal',
    highresaudio: 'src_highresaudio', radio: 'src_radio',
};

/**
 * Build a PlayerState as the backend sends it.
 *
 * @param {object} o - Overrides.
 * @param {string} o.sourceId - Transport node that is playing.
 * @param {string} [o.origin] - Content provider of that audio.
 * @param {string} [o.originName] - Specific provider name (a media server's).
 * @param {boolean} [o.playing] - Whether any entry carries the active flag.
 * @param {string|null} [o.contentSourceId] - The published content source. Left
 *   out, it is derived as the backend derives it; passed as `null`, it stands for
 *   a source the backend could not name, which is a case of its own.
 * @returns {object} The state.
 */
function state({ sourceId, origin = null, originName = null, playing = true,
                 contentSourceId: csid = undefined }) {
    const content = csid !== undefined
        ? csid : (CONTENT_SOURCE[origin] || sourceId || null);
    return {
        source_id: sourceId,
        origin,
        origin_name: originName,
        content_source_id: content,
        sources: [
            {
                source_id: sourceId, kind: 'library', playing,
                origin, origin_name: originName,
                content_source_id: content,
                active: playing,
            },
            { source_id: 'src_radio', kind: 'radio', playing: false, origin: null },
            { source_id: 'src_qobuz', kind: 'streaming', playing: false, origin: null },
        ],
    };
}

describe('_playingFrom — the source, not the engine', () => {
    it('lights the radio, not Local Library, while a station plays', () => {
        // The defect that started this: a webradio plays through MPD, so the
        // transport flag lands on src_mpd and the screen said "Local Library".
        expect(lit(bare(), state({ sourceId: 'src_mpd', origin: 'radio' })))
            .toEqual(['src_radio']);
    });

    it.each([
        ['qobuz', 'src_qobuz'],
        ['tidal', 'src_tidal'],
        ['highresaudio', 'src_highresaudio'],
    ])('lights %s rather than the engine it streams over', (origin, expected) => {
        expect(lit(bare(), state({ sourceId: 'src_mpd', origin })))
            .toEqual([expected]);
    });

    it('leaves a local file on Local Library — there the engine IS the source', () => {
        expect(lit(bare(), state({ sourceId: 'src_mpd', origin: 'library' })))
            .toEqual(['src_mpd']);
    });

    it('lights an input on its own node', () => {
        // An input hides the source behind it, so the door is all there is to
        // name: 'airplay' maps to no catalogue, and the node stands for it.
        expect(lit(bare(), state({ sourceId: 'src_shairport-sync', origin: 'airplay' })))
            .toEqual(['src_shairport-sync']);
    });

    it('lights nothing when nothing is playing', () => {
        // A source stays selected after playback stops, and the state still
        // names it — reading it without this guard would leave a card lit.
        expect(lit(bare(), state({ sourceId: 'src_mpd', origin: 'radio', playing: false })))
            .toEqual([]);
    });

    it('lights nothing on an empty state', () => {
        expect(lit(bare(), null)).toEqual([]);
        expect(lit(bare(), {})).toEqual([]);
    });
});

describe('a UPnP server is a source too, and must not be mistaken for the engine', () => {
    /*
     * The screen no longer consults its own list of servers here: it reads the id
     * the backend publishes. Telling two servers that share a friendly name apart
     * is therefore a backend property, pinned by
     * tests/test_now_playing.py::test_two_servers_sharing_a_name_are_told_apart.
     * What is left to check here is what this screen decides: that it uses that
     * id verbatim, and what it does when there is none.
     */
    const MINIM = { id: 'upnp:uuid:a3f9b925', friendly_name: 'Music Library' };

    it('lights the server the track came from', () => {
        expect(lit(bare(), state({
            sourceId: 'src_mpd', origin: 'upnp', originName: 'Music Library',
            contentSourceId: MINIM.id,
        }))).toEqual([MINIM.id]);
    });

    it('never lights Local Library for a server this screen does not know', () => {
        // The regression this branch exists for: read off `source_id` the answer
        // would be the MPD engine, and the local library would claim a track
        // served by a machine down the hall. The backend names the server, so it
        // is named here too — no card carries that id, so none lights.
        expect(lit(bare(), state({
            sourceId: 'src_mpd', origin: 'upnp', originName: 'Gone Server',
            contentSourceId: 'upnp:uuid:gone',
        }))).toEqual(['upnp:uuid:gone']);
    });

    it('names nothing when the backend could not identify the server', () => {
        // A stream queued before the server could be named, or by a core that
        // predates the field: falling through to the engine is the one answer
        // that must never happen.
        expect(lit(bare(), state({
            sourceId: 'src_mpd', origin: 'upnp', originName: 'Music Library',
            contentSourceId: null,
        }))).toEqual([]);
    });

    it('uses the id, not the name, for two servers that share one', () => {
        // The name is identical on both; only the id says which is playing. Read
        // off `origin_name`, as this screen used to, both cards lit.
        const twin = 'upnp:uuid:twin';
        expect(lit(bare(), state({
            sourceId: 'src_mpd', origin: 'upnp', originName: MINIM.friendly_name,
            contentSourceId: twin,
        }))).toEqual([twin]);
    });
});

describe('several sources can diffuse at once', () => {
    /*
     * Measured on the box: AirPlay to the toslink and Qobuz to the USB DAC, both
     * audible. The player state names ONE of them — whichever started first — so
     * reading it lit that one and left the other grey. Each entry carries its own
     * `playing` and its own `origin`, which is what the screen reads now.
     */
    const BOTH = {
        source_id: 'src_shairport-sync',
        origin: 'airplay',
        sources: [
            { source_id: 'src_mpd', kind: 'library', playing: true,
              playback_status: 'Playing', origin: 'qobuz',
              content_source_id: 'src_qobuz', active: false },
            { source_id: 'src_shairport-sync', kind: 'input', playing: true,
              playback_status: 'Playing', origin: 'airplay',
              content_source_id: 'src_shairport-sync', active: true },
            { source_id: 'src_qobuz', kind: 'streaming', playing: false, origin: null },
        ],
    };

    it('lights both, whichever one the player is following', () => {
        expect(lit(bare(), BOTH)).toEqual(['src_qobuz', 'src_shairport-sync']);
    });

    it('lights both when the OTHER one started first', () => {
        // The same audio, the flag on the other entry: the answer must not move.
        const swapped = {
            ...BOTH,
            source_id: 'src_mpd',
            origin: 'qobuz',
            sources: BOTH.sources.map(s => ({ ...s, active: s.source_id === 'src_mpd' })),
        };
        expect(lit(bare(), swapped)).toEqual(['src_qobuz', 'src_shairport-sync']);
    });

    it('names each stream by its own content, not by the engine carrying it', () => {
        // The Qobuz stream travels over MPD: read off `source_id` it would be a
        // second "Local Library", and the Qobuz card would stay dark.
        expect(lit(bare(), BOTH)).not.toContain('src_mpd');
    });
});

describe('_withStatus — the status is derived, never stored', () => {
    it('marks every playing card and no other', () => {
        const el = bare();
        const playing = new Set(['src_radio', 'src_qobuz']);
        expect(el._withStatus({ id: 'src_radio' }, playing).status).toBe('active');
        expect(el._withStatus({ id: 'src_qobuz' }, playing).status).toBe('active');
        expect(el._withStatus({ id: 'src_mpd' }, playing).status).toBe('');
    });

    it('keeps the node it was given', () => {
        const node = { id: 'src_qobuz', name: 'Qobuz', kind: 'streaming' };
        expect(bare()._withStatus(node, new Set())).toMatchObject(node);
    });

    it('reads the key back as a set, so a quiet tick re-renders nothing', () => {
        expect([...bare('a\nb')._playingIds].sort()).toEqual(['a', 'b']);
        expect(bare('')._playingIds.size).toBe(0);
    });
});

describe('a core that does not send the type must not empty the screen', () => {
    // Built through the component's own mapping, not by hand: the first attempt
    // hand-rolled these shapes, so it kept passing while the mapping quietly
    // dropped the two fields the fallback reads.
    const OLD_CORE = [
        { source_id: 'src_mpd', name: 'MPD', protocol: 'mpd', selectable: true },
        { source_id: 'src_shairport-sync', name: 'AirPlay', protocol: 'mpris', selectable: true },
        { source_id: 'upnp_renderer', name: 'Marantz', protocol: 'upnp', selectable: false },
    ].map(AgLibrarySources.toNode);

    it('falls back to what the old filter meant, without its list of names', () => {
        // The two packages install separately and the version banner only warns
        // across a major.minor gap, so a frontend one patch ahead would render
        // no cards at all — worse than the defect being fixed.
        const { libSources, inputs } = bare()._splitByType(OLD_CORE);
        expect(libSources.map(n => n.id)).toEqual(['src_mpd']);
        expect(inputs.map(n => n.id)).toEqual(['src_shairport-sync']);
    });

    it('keeps a routing handle out of both halves', () => {
        const { libSources, inputs } = bare()._splitByType(OLD_CORE);
        expect([...libSources, ...inputs].map(n => n.id)).not.toContain('upnp_renderer');
    });

    it('carries the two fields the fallback reads', () => {
        // The guard that was missing: without them every entry passes as a
        // source and the Inputs section comes out empty.
        const node = AgLibrarySources.toNode(
            { source_id: 'x', name: 'X', protocol: 'mpris', selectable: false });
        expect(node.protocol).toBe('mpris');
        expect(node.selectable).toBe(false);
    });

    it('carries whether an input runs, for its card to read "Off"', () => {
        const node = (running) => AgLibrarySources.toNode(
            { source_id: 'src_upmpdcli', name: 'UPnP Bridge', kind: 'input', protocol: 'mpris', running });
        expect(node(false).running).toBe(false);
        expect(node(true).running).toBe(true);
    });

    it('uses the type as soon as one entry carries it', () => {
        const mixed = [
            { id: 'src_radio', kind: 'radio', protocol: 'radio' },
            { id: 'src_shairport-sync', kind: 'input', protocol: 'mpris' },
        ];
        const { libSources, inputs } = bare()._splitByType(mixed);
        expect(libSources.map(n => n.id)).toEqual(['src_radio']);
        expect(inputs.map(n => n.id)).toEqual(['src_shairport-sync']);
    });
});

describe('the list follows the live stream', () => {
    // Read on mount only, from a snapshot kept 30 s, the list showed an input
    // started or stopped while the screen was open — or within those 30 s — in its
    // old state, and an input installed or removed kept or lacked its card.

    /** An instance with the fields _load and _adoptSources write, as own data. */
    function screen() {
        const el = Object.create(AgLibrarySources.prototype);
        for (const [k, v] of Object.entries({
            _nodes: [], _sourcesKey: '', _liveSources: false, _playingKey: '', _loading: false, _error: null,
        })) Object.defineProperty(el, k, { value: v, writable: true });
        return el;
    }
    const entry = (id, running) => ({ source_id: id, name: id, kind: 'input', protocol: 'mpris', selectable: true, running });
    const STATE = (running) => ({ sources: [{ source_id: 'src_mpd', name: 'Local Library', kind: 'library' },
        entry('src_shairport-sync', running)] });

    it('takes an input switched off from the stream', () => {
        const el = screen();
        el._adoptSources(STATE(true));
        el._adoptSources(STATE(false));
        expect(el._nodes.find(n => n.id === 'src_shairport-sync').running).toBe(false);
    });

    it('drops the card of an input removed, and adds one installed', () => {
        const el = screen();
        el._adoptSources(STATE(true));
        el._adoptSources({ sources: [{ source_id: 'src_mpd', name: 'Local Library', kind: 'library' }] });
        expect(el._nodes.map(n => n.id)).toEqual(['src_mpd']);
        el._adoptSources(STATE(false));
        expect(el._nodes.map(n => n.id)).toEqual(['src_mpd', 'src_shairport-sync']);
    });

    it('re-renders nothing for a tick that changes nothing the cards show', () => {
        // The core republishes about every three seconds while something plays.
        const el = screen();
        el._adoptSources(STATE(true));
        const nodes = el._nodes;
        el._adoptSources({ ...STATE(true), title: 'another track' });
        expect(el._nodes).toBe(nodes);
    });

    it('keeps its list when an event carries none', () => {
        const el = screen();
        el._adoptSources(STATE(false));
        el._adoptSources({});
        el._adoptSources({ sources: [] });
        expect(el._nodes.map(n => n.id)).toEqual(['src_mpd', 'src_shairport-sync']);
    });

    it('lets no cached snapshot replace a list already taken live', async () => {
        // On mount the stream often answers first; the snapshot may be 30 s old.
        const el = screen();
        el._adoptSources(STATE(false));
        getSnapshot.mockResolvedValueOnce(STATE(true));
        await el._load();
        expect(el._nodes.find(n => n.id === 'src_shairport-sync').running).toBe(false);
    });

    it('applies a forced read, which follows a connection and is fresh', async () => {
        const el = screen();
        el._adoptSources(STATE(false));
        getSnapshot.mockResolvedValueOnce(STATE(true));
        await el._load({ force: true });
        expect(el._nodes.find(n => n.id === 'src_shairport-sync').running).toBe(true);
    });

    it('takes the snapshot while nothing came live yet', async () => {
        const el = screen();
        getSnapshot.mockResolvedValueOnce(STATE(false));
        await el._load();
        expect(el._nodes.map(n => n.id)).toEqual(['src_mpd', 'src_shairport-sync']);
        expect(el._sourcesKey).toBe(AgLibrarySources.sourcesKey(STATE(false).sources));
    });
});

describe('the list is split by type, not by a list of names', () => {
    it('offers every browsable kind, including the radio', () => {
        // The six hard-coded ids this replaces had no src_radio, which is why
        // the station had no card to light in the first place.
        for (const kind of ['library', 'streaming', 'roon', 'radio']) {
            expect(BROWSE_KINDS.has(kind)).toBe(true);
        }
    });

    it('keeps inputs out of the browsable half', () => {
        expect(BROWSE_KINDS.has('input')).toBe(false);
        expect(INPUT_KINDS.has('input')).toBe(true);
    });

    it('lists no routing handle: a renderer and HQPlayer carry no kind', () => {
        expect(BROWSE_KINDS.has(undefined)).toBe(false);
        expect(INPUT_KINDS.has(undefined)).toBe(false);
    });
});

/**
 * A swipe on a UPnP server asks before removing it: carried a little too far,
 * meaning to scroll, it used to be enough to drop a server from the list.
 */
describe('a swiped UPnP server is removed only once confirmed', () => {
    const MINIM = { id: 'upnp:uuid:minim', friendly_name: 'MinimServer[pi]' };
    const OTHER = { id: 'upnp:uuid:other', friendly_name: 'Other' };

    /** A bare instance holding two servers, its own writes kept off Lit's accessors. */
    function withServers() {
        const el = bare();
        for (const [key, value] of [['_upnpServers', [MINIM, OTHER]], ['_upnpDiscovered', true]]) {
            Object.defineProperty(el, key, { value, writable: true });
        }
        el.dispatchEvent = vi.fn();
        return el;
    }

    // clearAllMocks keeps an answer set by mockResolvedValue: put the default back,
    // or a test that sets none inherits the previous test's.
    beforeEach(async () => {
        vi.clearAllMocks();
        (await import('../../ui-helpers.js')).confirmRemoval.mockResolvedValue(false);
    });

    it('asks by the name the row shows, under the list the screen names', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const el = withServers();
        await el._onSwipeRemove(MINIM.id);
        expect(confirmRemoval).toHaveBeenCalledWith('Remove server', 'MinimServer[pi]', 'UPnP servers');
    });

    it('keeps the server when the user cancels', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(false);
        const el = withServers();

        await el._onSwipeRemove(MINIM.id);

        expect(apiDelete).not.toHaveBeenCalled();
        expect(el._upnpServers).toEqual([MINIM, OTHER]);
    });

    it('removes it once confirmed, and only it', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(true);
        const el = withServers();

        await el._onSwipeRemove(MINIM.id);

        expect(apiDelete).toHaveBeenCalledWith(`/library/upnp-known-servers/${encodeURIComponent(MINIM.id)}`);
        expect(el._upnpServers).toEqual([OTHER]);
    });

    it('finishes only once the removal has', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(true);
        let release;
        apiDelete.mockReturnValue(new Promise((r) => { release = r; }));
        const el = withServers();

        let done = false;
        const handled = el._onSwipeRemove(MINIM.id).then(() => { done = true; });
        await new Promise((r) => setTimeout(r, 0));
        expect(done).toBe(false);

        release();
        await handled;
        expect(el.dispatchEvent).toHaveBeenCalledOnce();
        expect(el.dispatchEvent.mock.calls[0][0].type).toBe('sources-changed');
    });

    it('names a server that announced no name by its id, so the question still says which', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const el = withServers();
        el._upnpServers = [{ id: 'upnp:uuid:blank', friendly_name: '' }];
        await el._onSwipeRemove('upnp:uuid:blank');
        expect(confirmRemoval).toHaveBeenCalledWith('Remove server', 'upnp:uuid:blank', 'UPnP servers');
    });

    it('asks nothing for a server no longer listed', async () => {
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const el = withServers();
        await el._onSwipeRemove('upnp:uuid:gone');
        expect(confirmRemoval).not.toHaveBeenCalled();
    });

    it('wires the swipe to the question, not straight to the removal', async () => {
        // A real instance: the wiring lives in the constructor.
        const { confirmRemoval } = await import('../../ui-helpers.js');
        const { apiDelete } = await import('../../api.js');
        confirmRemoval.mockResolvedValue(false);
        const el = document.createElement('ag-library-sources');
        el._upnpServers = [MINIM];

        await el._swipe._onCommit(MINIM.id);

        expect(confirmRemoval).toHaveBeenCalledOnce();
        expect(apiDelete).not.toHaveBeenCalled();
    });
});

describe('AgLibrarySources — the Pro sections on each edition', () => {
    const markup = flat;
    const STARTER = { status: 'starter', pro: false };
    const PRO = { status: 'lifetime', pro: true };

    const view = (license) => {
        const el = bare('');
        for (const [k, v] of Object.entries({
            _license: license, _upnpServers: [], _upnpDiscovered: false,
            _upnpLoading: false, _upnpExtraHost: '', sourceId: '',
        })) Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
        return el;
    };
    const sections = (el) => markup([
        el._renderUpnpServers(new Set()), el._renderStreamingServices(),
    ]);

    it('shows nothing of them, and asks nothing, until the licence is read', () => {
        const el = view(null);
        expect(el._renderUpnpServers(new Set())).toBe(nothing);
        expect(el._renderStreamingServices()).toBe(nothing);
    });

    it('shows what Pro offers on a Starter box, without the cards that call the core', () => {
        const drawn = sections(view(STARTER));
        expect(drawn.match(/<ag-pro-lock-card/g)).toHaveLength(4);   // servers, 3 services
        for (const card of ['ag-qobuz-connection', 'ag-tidal-connection',
                            'ag-highresaudio-connection', 'Scan']) {
            expect(drawn).not.toContain(card);
        }
    });

    it("gives the streaming services' cards the source cards' own marks", () => {
        // Tidal's black image vanished on a dark theme; its mark follows the theme
        // (2026-10-15). Read off the bindings: each card is handed a drawn mark, not a path.
        const tpl = view(STARTER)._renderStreamingServices();
        const icons = tpl.strings
            .map((s, i) => (/\.icon=$/.test(s.trimEnd()) ? tpl.values[i] : undefined))
            .filter((v) => v !== undefined);
        expect(icons).toHaveLength(3);
        for (const icon of icons) expect(typeof icon).not.toBe('string');
        expect(flat(icons)).toContain('lib-src-logo-tidal');
    });

    it('shows the real cards with Pro', () => {
        const drawn = sections(view(PRO));
        expect(drawn).not.toContain('<ag-pro-lock-card');
        for (const card of ['ag-qobuz-connection', 'ag-tidal-connection',
                            'ag-highresaudio-connection']) {
            expect(drawn).toContain(card);
        }
    });

    it('asks for the media servers once the licence opens them, not on a Starter box', () => {
        // Built for real, so the component's own wiring to its LicenseController is tested.
        const el = document.createElement('ag-library-sources');
        el._loadKnownUpnpServers = vi.fn();
        el._licenseCtl.handleEvent({ detail: STARTER });
        expect(el._loadKnownUpnpServers).not.toHaveBeenCalled();
        el._licenseCtl.handleEvent({ detail: PRO });
        expect(el._loadKnownUpnpServers).toHaveBeenCalledOnce();
        el._licenseCtl.handleEvent({ detail: PRO });
        expect(el._loadKnownUpnpServers).toHaveBeenCalledOnce();   // not again
    });

    it('keeps whether each source is Pro, as the core publishes it', () => {
        expect(AgLibrarySources.toNode({ source_id: 'src_qobuz', name: 'Qobuz', pro: true }).pro).toBe(true);
        expect(AgLibrarySources.toNode({ source_id: 'src_mpd', name: 'Library', pro: false }).pro).toBe(false);
    });
});

describe('the screen read again after a connection changed', () => {
    // It blanked behind "Loading…", then rebuilt every card below — each reading its own
    // state again — over about a second: the reader lost their place.
    const screenWith = (fields) => {
        const el = bare('');
        for (const [k, v] of Object.entries({
            _license: null, _upnpServers: [], _upnpDiscovered: false, _upnpLoading: false,
            _upnpExtraHost: '', sourceId: 'src_mpd', zoneDisplayName: '', ...fields,
        })) Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
        return el;
    };
    const LIBRARY = AgLibrarySources.toNode({ source_id: 'src_mpd', name: 'Library', kind: 'library', protocol: 'mpd' });

    it('says "Loading…" only while there is nothing to show', () => {
        expect(flat(screenWith({ _loading: true, _nodes: [] }).render())).toContain('Loading…');
        const drawn = flat(screenWith({ _loading: true, _nodes: [LIBRARY] }).render());
        expect(drawn).not.toContain('Loading…');
        expect(drawn).toContain('<ag-library-source-card');
    });

    it('lists what plays, not where it plays: the outputs have a tab of their own', () => {
        // HQPlayer and the network speakers sat below the sources, among what one listens
        // to; they are where the music goes, and moved to the Outputs tab with the box's
        // connectors and Roon's zones.
        const drawn = flat(screenWith({
            _loading: false, _nodes: [LIBRARY], _license: { status: 'lifetime', pro: true },
        }).render());
        expect(drawn).toContain('<ag-library-source-card');
        for (const part of ['ag-hqplayer-output', 'ag-upnp-renderer-card', 'ag-cast-renderer-card',
                            'ag-airplay-renderer-card', 'Audio Output', 'HQPlayer']) {
            expect(drawn).not.toContain(part);
        }
    });

    it('hands the active card the zone to name, and no zone to choose', () => {
        // Roon is chosen in a tap; its zones are picked in the Outputs tab.
        const roon = AgLibrarySources.toNode({ source_id: 'src_mono-sgen', name: 'Roon', kind: 'roon', protocol: 'roon' });
        const drawn = flat(screenWith({
            _loading: false, _nodes: [roon], sourceId: 'src_mono-sgen', zoneDisplayName: 'digital',
        }).render());
        expect(drawn).toContain('zone-display-name=digital');
        expect(drawn).not.toContain('zone-id');
    });
});
