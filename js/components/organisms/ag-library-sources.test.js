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
 * - It only chooses: a streaming service not signed in, and no media server known, lead
 *   to Manage; the media servers listed are the page's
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

    it('marks a card paused when every entry naming it is', () => {
        const el = bare();
        const playing = new Set(['src_qobuz', 'src_radio']);
        const paused = new Set(['src_qobuz']);
        expect(el._withStatus({ id: 'src_qobuz' }, playing, paused).status).toBe('paused');
        expect(el._withStatus({ id: 'src_radio' }, playing, paused).status).toBe('active');
        // Paused is said of a card in the player only.
        expect(el._withStatus({ id: 'src_mpd' }, playing, new Set(['src_mpd'])).status).toBe('');
    });

    it('reads the key back as a set, so a quiet tick re-renders nothing', () => {
        expect([...bare('a\nb')._playingIds].sort()).toEqual(['a', 'b']);
        expect(bare('')._playingIds.size).toBe(0);
    });
});

describe('_pausedKeyFrom — in the player, paused', () => {
    // The core marks an entry `playing` for Playing and Paused alike: Sources said
    // "Active" of Roon paused (seen on the dev box, 2026-12-19).
    const entry = (id, status, extra = {}) => ({
        source_id: id, kind: 'library', playing: true, playback_status: status, content_source_id: id, ...extra,
    });
    const paused = (sources) => {
        const key = bare()._pausedKeyFrom({ sources });
        return key ? key.split('\n') : [];
    };

    it('names a source whose entry is paused, by its content', () => {
        expect(paused([entry('src_mono-sgen', 'Paused')])).toEqual(['src_mono-sgen']);
        expect(paused([entry('src_mpd', 'Paused', { content_source_id: 'src_qobuz' })])).toEqual(['src_qobuz']);
    });

    it('names none that plays on another engine at the same time: one playing is enough', () => {
        expect(paused([
            entry('src_mpd', 'Paused', { content_source_id: 'src_qobuz' }),
            entry('src_hqplayer', 'Playing', { content_source_id: 'src_qobuz' }),
        ])).toEqual([]);
    });

    it('names none that is not in the player', () => {
        expect(paused([entry('src_mpd', 'Paused', { playing: false })])).toEqual([]);
        expect(paused([entry('src_mpd', 'Playing')])).toEqual([]);
        expect(paused([])).toEqual([]);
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
            _nodes: [], _sourcesKey: '', _liveSources: false, _playingKey: '', _pausedKey: '', _loading: false,
            _error: null,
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
 * The screen only chooses. Finding or forgetting a media server, signing in to a
 * streaming service, is done in Manage (ag-library-manage, ag-upnp-servers-card.test.js
 * for the servers' swipe and search); this screen leads there where something is
 * missing, and lists the servers the page hands it.
 */
describe('AgLibrarySources — the Pro sections on each edition', () => {
    const STARTER = { status: 'starter', pro: false };
    const PRO = { status: 'lifetime', pro: true };
    const MINIM = { id: 'upnp:uuid:minim', friendly_name: 'MinimServer[pi]',
                    location: 'http://10.0.0.42:9791/minim/Upnp/device.xml' };
    const LIBRARY = AgLibrarySources.toNode({ source_id: 'src_mpd', name: 'Library', kind: 'library', protocol: 'mpd' });
    const QOBUZ = AgLibrarySources.toNode({ source_id: 'src_qobuz', name: 'Qobuz', kind: 'streaming', protocol: 'mpd', pro: true });

    const view = (license, fields = {}) => {
        const el = bare('');
        for (const [k, v] of Object.entries({
            _license: license, upnpServers: [], sourceId: '', zoneDisplayName: '',
            _loading: false, _nodes: [LIBRARY], ...fields,
        })) Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
        return el;
    };

    it('shows nothing of them, and asks nothing, until the licence is read', () => {
        const el = view(null);
        expect(el._renderUpnpServers(new Set())).toBe(nothing);
        expect(el._unlistedServices([LIBRARY])).toEqual([]);
        expect(flat(el.render())).not.toContain('sign-in');
    });

    it('shows what Pro offers on a Starter box: the padlocks, and no card that calls the core', () => {
        const drawn = flat(view(STARTER).render());
        expect(drawn.match(/<ag-pro-lock-card/g)).toHaveLength(1);           // the media servers
        // The three services, each a source card behind its padlock, where it is chosen.
        expect(drawn.match(/\?locked=true\s+sign-in/g)).toHaveLength(3);
        for (const part of ['ag-qobuz-connection', 'ag-tidal-connection', 'ag-highresaudio-connection',
                            'ag-upnp-servers-card', 'Scan']) {
            expect(drawn).not.toContain(part);
        }
    });

    it('with Pro, a streaming service not signed in is a card that says so, in the order of the list', () => {
        const el = view(PRO, { _nodes: [LIBRARY, QOBUZ] });
        expect(el._unlistedServices([LIBRARY, QOBUZ]).map(n => n.id)).toEqual(['src_tidal', 'src_highresaudio']);
        expect(el._unlistedServices([LIBRARY, QOBUZ])[0]).toEqual(
            { id: 'src_tidal', name: 'Tidal', kind: 'streaming', pro: true });
        const drawn = flat(el.render());
        // `flat` writes a false binding as nothing: open cards, not locked ones.
        expect(drawn.match(/\?locked=\s+sign-in/g)).toHaveLength(2);
        // Signing in is Manage's: no connection card here.
        for (const card of ['ag-qobuz-connection', 'ag-tidal-connection', 'ag-highresaudio-connection']) {
            expect(drawn).not.toContain(card);
        }
    });

    it('with every service signed in, no card asks for it', () => {
        const all = ['src_qobuz', 'src_tidal', 'src_highresaudio'].map(id => ({ id }));
        expect(view(PRO)._unlistedServices(all)).toEqual([]);
    });

    it('lists the media servers the page hands it, as cards to browse', () => {
        const el = view(PRO, { upnpServers: [MINIM] });
        el.dispatchEvent = vi.fn();
        const drawn = flat(el._renderUpnpServers(new Set([MINIM.id])));
        expect(drawn).toContain('MinimServer[pi]');
        expect(drawn).toContain('10.0.0.42:9791');
        // A word only while it plays: "Online" was said of every server known, unchecked.
        expect(drawn).toMatch(/state=up\s+label=Playing/);
        expect(flat(el._renderUpnpServers(new Set([MINIM.id]), new Set([MINIM.id]))))
            .toMatch(/state=down\s+label=Paused/);
        expect(flat(el._renderUpnpServers(new Set()))).not.toContain('ag-status-indicator');
        // A tap on the row itself: _selectUpnpServer called by hand proved nothing of it.
        const [row] = el._renderUpnpServers(new Set()).values.find(Array.isArray);
        row.values[row.strings.findIndex(s => s.trimEnd().endsWith('@click='))]();
        const [event] = el.dispatchEvent.mock.calls[0];
        expect(event.type).toBe('lib-source-change');
        expect(event.detail).toEqual({ sourceId: MINIM.id, zoneId: '', location: MINIM.location,
                                       serverName: 'MinimServer[pi]' });
    });

    it('with no media server, says where one is added', () => {
        const drawn = flat(view(PRO)._renderUpnpServers(new Set()));
        expect(drawn).toContain('No media server yet. Add one in');
        expect(drawn).toContain('lib-manage-link');
    });

    it('only chooses: no search, no Re-scan, nothing to swipe away', () => {
        const drawn = flat(view(PRO, { upnpServers: [MINIM] }).render());
        for (const part of ['Re-scan', 'Scan', 'ag-swipe', 'Remove', 'lib-manage-link']) {
            expect(drawn).not.toContain(part);
        }
    });

    it('asks the core nothing for the media servers: they are the page\'s', async () => {
        // Built for real, so the component's own wiring to its LicenseController is tested.
        const { apiGet } = await import('../../api.js');
        apiGet.mockClear();
        const el = document.createElement('ag-library-sources');
        el._licenseCtl.handleEvent({ detail: PRO });
        expect(apiGet).not.toHaveBeenCalled();
    });

    it('keeps whether each source is Pro, as the core publishes it', () => {
        expect(AgLibrarySources.toNode({ source_id: 'src_qobuz', name: 'Qobuz', pro: true }).pro).toBe(true);
        expect(AgLibrarySources.toNode({ source_id: 'src_mpd', name: 'Library', pro: false }).pro).toBe(false);
    });
});

describe('AgLibrarySources.reload — a change made in Manage', () => {
    it('reads the list again past the cache: a cached answer is from before the change', async () => {
        const el = bare();
        el._load = vi.fn(async () => {});
        await el.reload();
        expect(el._load).toHaveBeenCalledWith({ force: true });
    });
});

describe('the screen read again after a connection changed', () => {
    // It blanked behind "Loading…", then rebuilt every card below — each reading its own
    // state again — over about a second: the reader lost their place.
    const screenWith = (fields) => {
        const el = bare('');
        for (const [k, v] of Object.entries({
            _license: null, upnpServers: [], sourceId: 'src_mpd', zoneDisplayName: '', ...fields,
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

    it('names the source chosen "Selected source", and puts what the box receives last', () => {
        // "Active source" said of the one browsed, playing or not. The inputs stood in the
        // middle of the list; nothing is browsed on this side of them.
        const airplay = AgLibrarySources.toNode({
            source_id: 'src_shairport-sync', name: 'AirPlay', kind: 'input', protocol: 'mpris', running: false,
        });
        const radio = AgLibrarySources.toNode({ source_id: 'src_radio', name: 'Radio', kind: 'radio', protocol: 'radio' });
        const drawn = flat(screenWith({
            _loading: false, _nodes: [LIBRARY, airplay, radio], _license: { status: 'lifetime', pro: true },
        }).render());
        expect(drawn).not.toContain('Active source');
        const at = (text) => drawn.indexOf(text);
        expect(at('Selected source')).toBeGreaterThan(-1);
        expect(at('Selected source')).toBeLessThan(at('Other sources'));
        expect(at('Other sources')).toBeLessThan(at('UPnP servers'));
        expect(at('UPnP servers')).toBeLessThan(at('Received by the box'));
        // One card after the title — the input's —; before it the library's, the radio's
        // and the three streaming services' to sign in to.
        const after = drawn.slice(at('Received by the box'));
        expect(after).toContain('<div class="lib-src-inputs">');
        expect(after.match(/<ag-library-source-card/g)).toHaveLength(1);
        expect(drawn.slice(0, at('Received by the box')).match(/<ag-library-source-card/g)).toHaveLength(5);
    });

    it('leaves out "Received by the box" when the box receives nothing', () => {
        const drawn = flat(screenWith({ _loading: false, _nodes: [LIBRARY] }).render());
        expect(drawn).not.toContain('Received by the box');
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
