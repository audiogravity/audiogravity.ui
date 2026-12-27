/**
 * Unit tests for ag-library-search — where a search goes, and what it says when it
 * comes back wrong.
 *
 * Logic-only (no DOM mount): lit and the component's imports are mocked, then the
 * methods are exercised on a bare instance. Four of these cases pin defects the
 * HIGHRESAUDIO filters introduced, each of which showed the reader something untrue.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class {},
    html: (strings, ...values) => ({ strings, values }),
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
const apiGetMock = vi.fn();
vi.mock('../../api.js', () => ({ apiGet: (...a) => apiGetMock(...a) }));
vi.mock('../utils-lit.js', () => ({
    coverUrl: () => '',
    // The real one wraps the call and writes _loading / _error; here it just runs, and
    // the tests of a failure put the real one back.
    loadWithState: vi.fn(async (_host, fn) => fn()),
    svgIcon: (icon) => ({ strings: ['<svg>'], values: [icon] }),
}));
vi.mock('../../library-api.js', () => ({
    queueItem: vi.fn(), queueWithFeedback: vi.fn(), playWithFeedback: vi.fn(),
}));
const getHraConnectionMock = vi.fn(async () => null);
vi.mock('../../library-store.js', () => ({
    getFavoriteAlbumIds: vi.fn().mockResolvedValue(new Set()),
    setAlbumFavorited: vi.fn(),
    subscribeFavorites: vi.fn(() => () => {}),
    getHraConnection: (...args) => getHraConnectionMock(...args),
    hasSubscription: (conn) => conn?.has_subscription !== false,
}));
vi.mock('../molecules/ag-library-list-row.js', () => ({}));
vi.mock('../molecules/ag-hra-search-filters.js', () => ({}));
const requestPlaylistAddMock = vi.fn();
vi.mock('../molecules/ag-playlist-picker.js', () => ({
    requestPlaylistAdd: (...args) => requestPlaylistAddMock(...args),
}));

const { AgLibrarySearch } = await import('./ag-library-search.js');
const { flat } = await import('../../test-utils.js');

/** The HRA advanced criteria, unset unless named. */
const filters = (over = {}) => ({
    artist: '', composer: '', label: '', release: '', format: '', mood: '', sort: '', ...over,
});

const el = (over = {}) => Object.assign(Object.create(AgLibrarySearch.prototype), {
    sourceId: 'src_highresaudio',
    zoneId: '',
    sources: [],
    _query: '',
    _results: null,
    _loading: false,
    _error: '',
    _hraSubscribed: true,
    _debounce: null,
    _searchToken: 0,
    _hraFilters: filters(),
    _fav: { load() {} },
    ...over,
});

const lastUrl = () => apiGetMock.mock.calls.at(-1)?.[0] ?? '';

describe('ag-library-search — what a result is asked for by', () => {
    it('sends the words that found it, not those typed since', async () => {
        const { queueItem, playWithFeedback, queueWithFeedback } = await import('../../library-api.js');
        playWithFeedback.mockImplementation(async (send) => { await send(); return true; });
        queueWithFeedback.mockImplementation(async (send) => { await send(); });
        const host = el({ sourceId: 'src_roon', zoneId: 'z-box', dispatchEvent: vi.fn(),
                          _query: 'suzanne vega', _results: { query: 'suzanne' } });
        await host._play('61:3', 'track', 'Alain Bashung', 'Suzanne');
        await host._addToQueue('61:3', 'track', 'Alain Bashung', 'Suzanne');
        expect(queueItem.mock.calls.map(([sent]) => [sent.action, sent.searchQuery, sent.itemTitle, sent.hierarchy]))
            .toEqual([['play', 'suzanne', 'Suzanne', 'search'], ['add', 'suzanne', 'Suzanne', 'search']]);
        for (const mock of [queueItem, playWithFeedback, queueWithFeedback]) mock.mockReset();
    });
});

describe('ag-library-search — where a HIGHRESAUDIO search goes', () => {
    beforeEach(() => apiGetMock.mockReset().mockResolvedValue([]));

    it('uses the ordinary search while no filter is set', async () => {
        await el({ _query: 'queen' })._search();
        expect(lastUrl()).toContain('/library/search?');
        expect(lastUrl()).toContain('source_id=src_highresaudio');
    });

    it('uses the filtered endpoint as soon as one is set', async () => {
        await el({ _query: 'queen', _hraFilters: filters({ composer: 'Mozart' }) })._search();
        expect(lastUrl()).toContain('/library/highresaudio-search?');
        expect(lastUrl()).toContain('composer=Mozart');
    });

    it('answers with albums only, and empties the other two sections', async () => {
        // The filtered endpoint knows nothing of artists and tracks; leaving the old
        // ones on screen would show results that no longer match the filter.
        apiGetMock.mockResolvedValue([{ id: 'a1', title: 'x' }]);
        const host = el({
            _query: 'queen',
            _hraFilters: filters({ composer: 'Mozart' }),
            _results: { artists: [{ id: 'old' }], albums: [], tracks: [{ id: 'old' }] },
        });
        await host._search();
        expect(host._results.albums).toHaveLength(1);
        expect(host._results.artists).toEqual([]);
        expect(host._results.tracks).toEqual([]);
    });

    it('leaves the filters behind when the source does', () => {
        // The filter row is rendered for HRA only: it is destroyed on the way out and
        // rebuilt blank on the way back, so its values must not outlive it — they
        // narrowed every later search with nothing on screen to undo them.
        const host = el({ _hraFilters: filters({ composer: 'Mozart' }), sourceId: 'src_qobuz' });
        host.updated(new Map([['sourceId', 'src_highresaudio']]));
        expect(host._hraFilters).toEqual(filters());
    });

    it('keeps the filters when the source did not change', () => {
        const host = el({ _hraFilters: filters({ composer: 'Mozart' }) });
        host.updated(new Map([['_query', 'x']]));
        expect(host._hraFilters.composer).toBe('Mozart');
    });

    it('searches on a criterion alone, with the box left empty', async () => {
        // The defect the whole form was rebuilt around: this ran only when the box
        // held something, so filling in a criterion and pressing Search did nothing
        // at all. HRA's advanced endpoint needs no term — `label=ECM` alone answers
        // with a full page of them.
        const host = el({ _query: '', _hraFilters: filters({ label: 'ECM' }) });
        await host._search();
        expect(lastUrl()).toContain('/library/highresaudio-search?');
        expect(lastUrl()).toContain('label=ECM');
        expect(lastUrl()).not.toContain('q=');
    });

    it('sends every criterion the form applied, under the core\'s own names', async () => {
        const host = el({
            _query: 'queen',
            _hraFilters: filters({
                artist: 'Queen', release: '2026', format: 'fl192',
                mood: 'Dreamy', sort: '-title',
            }),
        });
        await host._search();
        const url = lastUrl();
        for (const pair of ['q=queen', 'artist=Queen', 'release=2026', 'format=fl192',
            'mood=Dreamy', 'sort=-title']) {
            expect(url).toContain(pair);
        }
    });

    it('searches a two-letter term, filtered or not', async () => {
        // A three-character minimum used to be enforced here. It belongs to the plain
        // search, never applied to this endpoint, and turned "U2" with a criterion set
        // into a catalogue with no U2 in it.
        await el({ _query: 'U2' })._search();
        expect(lastUrl()).toContain('/library/search?');
        await el({ _query: 'U2', _hraFilters: filters({ composer: 'Mozart' }) })._search();
        expect(lastUrl()).toContain('/library/highresaudio-search?');
        expect(lastUrl()).toContain('q=U2');
    });

    it('does not send an order with nothing to arrange, and says why', async () => {
        // Measured on the box: an order on its own returns an empty list, in either
        // direction, and so does a request with no criterion at all. Sending it would
        // spend HRA's slowest call to come back with "no results for those criteria",
        // which reads as an empty catalogue rather than as a question missing half.
        const host = el({ _query: '', _hraFilters: filters({ sort: '-importDate' }) });
        await host._search();
        expect(apiGetMock).not.toHaveBeenCalled();
        expect(host._error).toContain('add something to search for');
        expect(host._results).toBeNull();
    });

    it('sends the order along once there is something to arrange', async () => {
        const host = el({ _query: '', _hraFilters: filters({ label: 'ECM', sort: '-title' }) });
        await host._search();
        expect(lastUrl()).toContain('label=ECM');
        expect(lastUrl()).toContain('sort=-title');
        expect(host._error).toBe('');
    });

    it('drops the results when the form is cleared with an empty box', async () => {
        const host = el({ _query: '', _results: { albums: [{ id: 'a' }] } });
        host._onHraFilters({ detail: filters() });
        expect(host._results).toBeNull();
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('keeps searching on the criteria when the box is emptied', async () => {
        // Emptying the box does not empty the screen while criteria stand: they are a
        // search of their own, and it is the one still running.
        vi.useFakeTimers();
        const host = el({ _query: 'queen', _hraFilters: filters({ label: 'ECM' }) });
        host._search = vi.fn();
        host._onInput({ target: { value: '' } });
        vi.runAllTimers();
        expect(host._search).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });

    it('drops an answer that arrives after a newer search', async () => {
        // A filtered search can take tens of seconds on HRA; a later, faster one must
        // not be overwritten when the slow one finally lands.
        let release;
        apiGetMock.mockImplementationOnce(() => new Promise((r) => { release = () => r([{ id: 'slow' }]); }));
        const host = el({ _query: 'queen', _hraFilters: filters({ composer: 'Mozart' }) });
        const slow = host._search();
        host._searchToken += 1;          // a newer search was started meanwhile
        release();
        await slow;
        expect(host._results).toBeNull();
    });

    it('a filter change disarms the pending keystroke search', () => {
        // Left armed, it fires an unfiltered request after this one and can win.
        vi.useFakeTimers();
        const host = el({ _query: 'queen' });
        host._search = vi.fn();
        host._onInput({ target: { value: 'queen' } });
        host._onHraFilters({ detail: filters({ composer: 'Mozart' }) });
        vi.runAllTimers();
        expect(host._search).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });
});

describe('ag-library-search — an account without a subscription', () => {
    // The catalogue search answers NO SUBSCRIPTION to such an account on every
    // query. The browse already narrows itself to the Vault; a search tab that
    // kept offering the catalogue was the same defect one screen over.
    beforeEach(() => { apiGetMock.mockReset(); apiGetMock.mockResolvedValue([]); });

    it('says where the purchases are instead of running a search that cannot answer', async () => {
        const host = el({ _query: 'queen', _hraSubscribed: false });
        await host._search();
        expect(apiGetMock).not.toHaveBeenCalled();
        expect(host._results).toBeNull();
        expect(host._error).toContain('Vault');
    });

    it('does not ask for the ★ Set its account is refused', async () => {
        const favLoad = vi.fn();
        const host = el({ _query: 'queen', _hraSubscribed: false, _fav: { load: favLoad } });
        await host._search();
        expect(favLoad).not.toHaveBeenCalled();
    });

    it('leaves every other source alone — the flag only means something on HRA', async () => {
        const host = el({ sourceId: 'src_qobuz', _query: 'queen', _hraSubscribed: false });
        await host._search();
        expect(apiGetMock).toHaveBeenCalled();
        expect(host._error).toBe('');
    });

    it('reads the connection through the store when arriving on HRA', async () => {
        getHraConnectionMock.mockClear();
        getHraConnectionMock.mockResolvedValue({ connected: true, has_subscription: false });
        const host = el({ _hraSubscribed: true });
        await host._loadHraConnection();
        expect(getHraConnectionMock).toHaveBeenCalledTimes(1);
        expect(host._hraSubscribed).toBe(false);
    });
});

describe('ag-library-search — "Add to playlist" on an album result', () => {
    // flat() renders `false` as nothing: assert on the true form (test-utils.js).
    const text = flat;
    const fav = { load() {}, has: () => false, toggle() {} };
    const ALBUM = { id: 'alb1', title: 'Ritornare', artist: 'Enzo Favata', cover_token: 'url:x' };

    beforeEach(() => requestPlaylistAddMock.mockReset());

    it('marks a HIGHRESAUDIO album row', () => {
        expect(text(el({ _fav: fav })._renderRow(ALBUM, 'album'))).toContain('?playlistable=true');
    });

    it('not a track row: for a track, the full-screen player offers it', () => {
        const row = text(el({ _fav: fav })._renderRow({ id: 't1_a1', title: 'Tukuman' }, 'track'));
        expect(row).toContain('?playlistable=');
        expect(row).not.toContain('?playlistable=true');
    });

    it('marks a Qobuz album row too', () => {
        expect(text(el({ sourceId: 'src_qobuz', _fav: fav })._renderRow(ALBUM, 'album')))
            .toContain('?playlistable=true');
    });

    it('not on a source whose playlists the core cannot write', () => {
        const row = text(el({ sourceId: 'src_tidal', _fav: fav })._renderRow(ALBUM, 'album'));
        expect(row).toContain('?playlistable=');
        expect(row).not.toContain('?playlistable=true');
    });

    it('asks the picker for the album, with what the row shows', () => {
        const tpl = el({ _fav: fav })._renderRow(ALBUM, 'album');
        const at = tpl.strings.findIndex((s) => s.includes('@playlist-add='));
        tpl.values[at]();
        expect(requestPlaylistAddMock).toHaveBeenCalledWith({
            sourceId: 'src_highresaudio', itemType: 'album', itemId: 'alb1',
            title: 'Ritornare', subtitle: 'Enzo Favata', coverToken: 'url:x',
        });
    });
});

describe('ag-library-search — a search that fails', () => {
    // With the box's internet out, the reason stood above the rows of the search before
    // it, which read as its own; and it outlived the search, under another source's box.
    const CUT = 'Tidal could not be reached';
    const BLUE = { query: 'blue', artists: [], albums: [{ id: '1', title: 'Kind of Blue' }], tracks: [] };
    const FAV = { load() {}, has: () => false };
    const drawn = (host) => flat(host.render());
    let plain;

    beforeEach(async () => {
        const { loadWithState } = await import('../utils-lit.js');
        plain = loadWithState.getMockImplementation();
        loadWithState.mockImplementation((await vi.importActual('../utils-lit.js')).loadWithState);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        apiGetMock.mockReset();
    });
    afterEach(async () => {
        (await import('../utils-lit.js')).loadWithState.mockImplementation(plain);
        console.error.mockRestore();
    });

    it.each([
        ['src_tidal', filters()],
        ['src_highresaudio', filters({ composer: 'Mozart' })],
    ])('shows the reason alone, not the rows found before — %s', async (sourceId, _hraFilters) => {
        const host = el({ sourceId, _hraFilters, _query: 'mingus', _results: BLUE, _fav: FAV });
        apiGetMock.mockRejectedValueOnce(new Error(CUT));
        await host._search();
        expect(drawn(host)).toContain(CUT);
        expect(drawn(host)).not.toContain('Kind of Blue');
        expect(drawn(host)).not.toContain('No results');

        // Nor do they come back while the next one is out.
        apiGetMock.mockReturnValueOnce(new Promise(() => {}));
        host._search();
        expect(drawn(host)).toContain('Searching…');
        expect(drawn(host)).not.toContain('Kind of Blue');
    });

    it('leaves the rows of a newer search when an older one fails late', async () => {
        const host = el({ sourceId: 'src_tidal', _query: 'mingus', _fav: FAV });
        let fails;
        apiGetMock.mockReturnValueOnce(new Promise((_, reject) => { fails = () => reject(new Error(CUT)); }));
        const older = host._search();
        apiGetMock.mockResolvedValueOnce(BLUE);
        await host._search();
        fails();
        await older;
        expect([host._results, host._error]).toEqual([BLUE, null]);
    });

    // HIGHRESAUDIO can take tens of seconds: "Searching…" stood over the words until then,
    // and a failure took their place, with nothing asked any more.
    it.each([
        ['an order alone', { _hraFilters: filters({ sort: '-title' }) },
            (host) => host._clearQuery(), 'add something to search for'],
        ['an account without a subscription', {},
            (host) => { host._hraSubscribed = false; host._search(); }, 'no streaming subscription'],
        ['Roon left without a zone', { sourceId: 'src_roon', zoneId: 'z-box' },
            (host) => { host.zoneId = ''; host._search(); }, 'Select a Roon zone first'],
    ])('lets go of a search still out when there is nothing to ask — %s', async (_what, over, stop, said) => {
        const host = el({ _query: 'miles', _fav: FAV, ...over });
        let fails;
        apiGetMock.mockReturnValueOnce(new Promise((_, reject) => { fails = () => reject(new Error(CUT)); }));
        const search = host._search();
        expect(drawn(host)).toContain('Searching…');
        stop(host);
        expect(drawn(host)).toContain(said);
        expect(drawn(host)).not.toContain('Searching…');
        fails();
        await search;
        expect(drawn(host)).toContain(said);
        expect(drawn(host)).not.toContain(CUT);
    });

    it.each([
        ['Cancel', (host) => host._clearQuery()],
        ['emptying the box', (host) => host._onInput({ target: { value: '' } })],
        ['clearing the advanced form', (host) => { host._query = ''; host._onHraFilters({ detail: filters() }); }],
        ['another source', (host) => host._switchSource({ id: 'src_mpd', label: 'Local Library', group: 'mpd' })],
    ])('takes its reason with it on %s', (_name, leave) => {
        const host = el({ sourceId: 'src_tidal', _query: 'mingus', _error: CUT, dispatchEvent: vi.fn() });
        leave(host);
        expect(drawn(host)).not.toContain(CUT);
        expect(drawn(host)).toContain('Search your library');
    });
});

describe('ag-library-search — another source is picked elsewhere', () => {
    // In the Sources tab, on the banner, a zone in the Outputs tab. Tidal's rows stayed
    // under "Local Library", and a tap on an album emptied the queue: the local library
    // was asked to play one it does not have.
    const BLUE = { query: 'blue', artists: [], albums: [{ id: '2178485', title: 'Kind of Blue' }], tracks: [] };
    const FAV = { load() {}, has: () => false };
    const drawn = (host) => flat(host.render());
    /** What Lit does when the page hands over another source. */
    const pick = (host, sourceId, also = {}) => {
        const changed = new Map([['sourceId', host.sourceId],
            ...Object.keys(also).map((prop) => [prop, host[prop]])]);
        Object.assign(host, { sourceId, ...also });
        host.willUpdate(changed);
        host.updated(changed);
    };
    let plain;

    beforeEach(async () => {
        const { loadWithState } = await import('../utils-lit.js');
        plain = loadWithState.getMockImplementation();
        loadWithState.mockImplementation((await vi.importActual('../utils-lit.js')).loadWithState);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        apiGetMock.mockReset();
    });
    afterEach(async () => {
        (await import('../utils-lit.js')).loadWithState.mockImplementation(plain);
        console.error.mockRestore();
    });

    it.each([
        ['src_tidal', 'src_mpd', filters()],
        ['src_mpd', 'src_qobuz', filters()],
        ['src_highresaudio', 'src_tidal', filters({ label: 'ECM' })],
        ['src_tidal', 'src_highresaudio', filters()],
        ['upnp:one', 'upnp:two', filters()],
        ['src_mono-sgen', 'src_mpd', filters()],
        ['src_mpd', 'src_mono-sgen', filters()],
    ])('empties the search: %s left for %s', (from, to, _hraFilters) => {
        const host = el({ sourceId: from, zoneId: 'z-box', _query: 'blue', _results: BLUE, _hraFilters, _fav: FAV });
        pick(host, to);
        expect([host._query, host._results]).toEqual(['', null]);
        expect(drawn(host)).not.toContain('Kind of Blue');
        expect(drawn(host)).toContain('Search your library');
    });

    it.each(['answers', 'fails'])('lets go of a search still out: nothing shows when it %s', async (ends) => {
        const host = el({ sourceId: 'src_tidal', _query: 'blue', _fav: FAV });
        const out = {};
        apiGetMock.mockReturnValueOnce(new Promise((resolve, reject) => {
            out.answers = () => resolve(BLUE);
            out.fails = () => reject(new Error('Tidal could not be reached'));
        }));
        const search = host._search();
        expect(drawn(host)).toContain('Searching…');
        pick(host, 'src_mpd');
        expect(drawn(host)).not.toContain('Searching…');       // up to 15 s, for nobody
        out[ends]();
        await search;
        expect([host._results, host._error, host._loading]).toEqual([null, '', false]);
        expect(drawn(host)).toContain('Search your library');
    });

    it('lets go of a filtered search still out — tens of seconds, on a cold one', async () => {
        const host = el({ _hraFilters: filters({ label: 'ECM' }), _fav: FAV });
        let fails;
        apiGetMock.mockReturnValueOnce(new Promise((_, reject) => { fails = () => reject(new Error('504')); }));
        const search = host._search();
        pick(host, 'src_tidal');
        fails();
        await search;
        expect([host._results, host._error]).toEqual([null, '']);
    });

    it('does not take the search made since for the one let go', async () => {
        const host = el({ sourceId: 'src_tidal', _query: 'blue', _fav: FAV });
        let answers;
        apiGetMock.mockReturnValueOnce(new Promise((resolve) => { answers = () => resolve(BLUE); }));
        const old = host._search();
        pick(host, 'src_mpd');
        const HERE = { ...BLUE, albums: [{ id: 'Blue Train', title: 'Blue Train' }] };
        apiGetMock.mockResolvedValueOnce(HERE);
        host._query = 'blue';
        await host._search();
        answers();
        await old;
        expect(host._results).toBe(HERE);
    });

    it('does not send what was typed for the source left', () => {
        vi.useFakeTimers();
        try {
            const host = el({ sourceId: 'src_tidal', _fav: FAV });
            host._search = vi.fn();
            host._onInput({ target: { value: 'blue' } });
            pick(host, 'src_mpd');
            vi.runAllTimers();
            expect(host._search).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('keeps what was typed before the first source is known', () => {
        const host = el({ sourceId: '', _query: 'blue' });
        pick(host, 'src_mpd');
        expect(host._query).toBe('blue');
    });

    it('keeps the search when the source stays: the list of sources read again', () => {
        const host = el({ sourceId: 'src_tidal', _query: 'blue', _results: BLUE });
        host.willUpdate(new Map([['sources', []]]));
        expect([host._query, host._results]).toEqual(['blue', BLUE]);
    });

    it('keeps the search for a zone picked under Roon\'s other name, rather than emptying', () => {
        const host = el({ sourceId: 'src_roon', zoneId: 'z-box', _query: 'queen', _results: BLUE });
        host._search = vi.fn();
        pick(host, 'src_mono-sgen', { zoneId: 'z-kitchen' });
        expect([host._query, host._results]).toEqual(['queen', BLUE]);
        expect(host._search).not.toHaveBeenCalled();
    });

    it('asks nothing of Roon for a search made on another source', () => {
        const host = el({ sourceId: 'src_tidal', zoneId: '', _query: 'queen', _results: BLUE });
        host._search = vi.fn();
        pick(host, 'src_mono-sgen', { zoneId: 'z-box' });
        expect(host._search).not.toHaveBeenCalled();
    });
});

describe('ag-library-search — the Pro sources on a Starter box', () => {
    const sources = [
        { id: 'src_mpd', label: 'Local Library', group: 'mpd', location: '', pro: false },
        { id: 'src_qobuz', label: 'Qobuz', group: 'qobuz', location: '', pro: true },
    ];
    /** The markup of one badge, by its label. */
    const badge = (drawn, label) => drawn.split('</button>').find(b => b.includes(label)) ?? '';

    it('marks the Pro sources with the padlock, and only them', () => {
        const drawn = flat(el({ sourceId: 'src_mpd', sources, license: { status: 'starter', pro: false } }).render());
        expect(badge(drawn, 'Qobuz')).toContain('<ag-pro-lock>');
        expect(badge(drawn, 'Local Library')).not.toContain('<ag-pro-lock>');
    });

    it('gives the locked chips the Pro tint, and only them', () => {
        const drawn = flat(el({ sourceId: 'src_mpd', sources, license: { status: 'starter', pro: false } }).render());
        expect(badge(drawn, 'Qobuz')).toMatch(/class="lib-src-badge[^"]*\blib-src-badge--locked\b/);
        expect(badge(drawn, 'Local Library')).not.toContain('lib-src-badge--locked');
    });

    it('marks nothing with Pro', () => {
        const drawn = flat(el({ sourceId: 'src_mpd', sources, license: { status: 'lifetime', pro: true } }).render());
        expect(drawn).not.toContain('<ag-pro-lock>');
    });

    it('keeps the search when a Pro source is tapped, and opens the licence panel instead', () => {
        // The page refuses the source; the search used to be wiped first (review, 2026-10-15).
        const emit = vi.fn();
        window.EventEmitter = { emit };
        try {
            const search = el({
                sourceId: 'src_mpd', sources, license: { status: 'starter', pro: false },
                _query: 'Miles', _results: { albums: [1] }, dispatchEvent: vi.fn(),
            });
            search._switchSource(sources[1]);
            expect(search._query).toBe('Miles');
            expect(search._results).toEqual({ albums: [1] });
            expect(search.dispatchEvent).not.toHaveBeenCalled();
            expect(emit).toHaveBeenCalledWith('show-license-modal');
        } finally {
            delete window.EventEmitter;
        }
    });

    it('switches to a free source as before', () => {
        const search = el({
            sourceId: 'src_qobuz', sources, license: { status: 'starter', pro: false },
            _query: 'Miles', _results: {}, dispatchEvent: vi.fn(),
        });
        search._switchSource(sources[0]);
        expect(search._query).toBe('');
        expect(search.dispatchEvent).toHaveBeenCalledOnce();
    });
});

describe('ag-library-search — Roon is searched through a zone', () => {
    beforeEach(() => apiGetMock.mockReset().mockResolvedValue([]));

    it('without a zone nothing is asked, and the search says to pick one', async () => {
        const host = el({ sourceId: 'src_mono-sgen', zoneId: '', _query: 'queen',
                          _results: { artists: [{ id: 'old' }] } });

        await host._search();

        expect(apiGetMock).not.toHaveBeenCalled();
        expect(host._results).toBeNull();
        expect(host._error).toBe('Select a Roon zone first');
        expect(flat(host.render())).toContain('Select a Roon zone first');
    });

    it('with a zone the search goes through it', async () => {
        await el({ sourceId: 'src_mono-sgen', zoneId: 'z-box', _query: 'queen' })._search();

        expect(lastUrl()).toContain('zone_id=z-box');
    });

    it('a search refused for want of a zone is asked again once one is picked', () => {
        const host = el({ sourceId: 'src_roon', zoneId: 'z-box', _query: 'queen' });
        host._search = vi.fn();

        host.updated(new Map([['zoneId', '']]));

        expect(host._search).toHaveBeenCalledTimes(1);
    });

    it('what was found stays for another zone, which a play then goes to', () => {
        // The zone may have been chosen on another screen: the list the reader was in went
        // away, and came back from its top.
        const host = el({ sourceId: 'src_roon', zoneId: 'z-salon', _query: 'queen',
                          _results: { query: 'queen', artists: [{ id: '3d:Queen' }] } });
        host._search = vi.fn();

        host.updated(new Map([['zoneId', 'z-box']]));

        expect(host._search).not.toHaveBeenCalled();
        expect(host._itemOpts('57:1', 'album', 'Queen', 'Jazz', 'play')).toMatchObject({ zoneId: 'z-salon' });
    });

    it('typing over what was found is still asked, once', () => {
        vi.useFakeTimers();
        const host = el({ sourceId: 'src_mono-sgen', zoneId: 'z-box', _query: 'queen', _results: { query: 'quee' } });
        host._search = vi.fn();
        host._onInput({ target: { value: 'queen' } });

        host.updated(new Map([['zoneId', 'z-salon']]));
        vi.runAllTimers();

        expect(host._search).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });

    it('a zone change disarms the typing still pending: the search is asked once', () => {
        // Left armed, the keystroke's timer asked the core the same search a second
        // time, through the same zone (review, 2026-12-09).
        vi.useFakeTimers();
        const host = el({ sourceId: 'src_mono-sgen', zoneId: 'z-box', _query: 'queen' });
        host._search = vi.fn();
        host._onInput({ target: { value: 'queen' } });

        host.updated(new Map([['zoneId', '']]));
        vi.runAllTimers();

        expect(host._search).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });

    it('nothing is asked on a zone change with no search standing', () => {
        const host = el({ sourceId: 'src_mono-sgen', zoneId: 'z-box', _query: '  ' });
        host._search = vi.fn();

        host.updated(new Map([['zoneId', '']]));

        expect(host._search).not.toHaveBeenCalled();
    });

    it('a zone change on another source asks nothing', () => {
        const host = el({ sourceId: 'src_qobuz', zoneId: '', _query: 'queen' });
        host._search = vi.fn();

        host.updated(new Map([['zoneId', 'z-box']]));

        expect(host._search).not.toHaveBeenCalled();
    });

    // The value bound to a row's @row-click: its drill-down, or null when the row is inert.
    const rowClick = (tpl) => tpl.values[tpl.strings.findIndex(s => s.trimEnd().endsWith('@row-click='))];

    // Roon's was inert, under either of its ids: it was the one source where tapping an
    // artist did nothing.
    it.each(['src_roon', 'src_mono-sgen', 'src_mpd'])('%s: an artist found opens their albums', (sourceId) => {
        const host = el({ sourceId, zoneId: 'z-box' });
        host.dispatchEvent = vi.fn();
        rowClick(host._renderRow({ id: '3d:Queen', name: 'Queen' }, 'artist'))();

        const [event] = host.dispatchEvent.mock.calls[0];
        expect(event.type).toBe('lib-open-artist');
        expect(event.detail).toEqual({ artistId: '3d:Queen', artistName: 'Queen' });
    });

    it('an artist found on a media server stays inert: it lists no albums by artist', () => {
        const tpl = el({ sourceId: 'upnp:uuid:1' })._renderRow({ id: 'a1', name: 'Queen' }, 'artist');

        expect(rowClick(tpl)).toBeNull();
    });

    it('a search still out when the zone goes is dropped when it answers', async () => {
        let answer;
        apiGetMock.mockReturnValueOnce(new Promise((res) => { answer = res; }));
        const host = el({ sourceId: 'src_mono-sgen', zoneId: 'z-box', _query: 'queen' });
        const first = host._search();
        host.zoneId = '';
        await host._search();

        answer({ artists: [{ id: 'from-the-zone-left' }], albums: [], tracks: [] });
        await first;

        expect(host._results).toBeNull();
        expect(host._error).toBe('Select a Roon zone first');
    });
});
