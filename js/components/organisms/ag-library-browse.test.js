/**
 * Unit tests for ag-library-browse.js — the artist drill-down fetch path.
 * Logic-only (no DOM mount): lit and the component's imports are mocked so the
 * class imports cleanly, then _fetchPage / _sectionLabel are exercised on a bare
 * instance. Artist mode must bypass the per-source pill routing and hit
 * /library/albums?artist_id=… for every source.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class {},
    html: (strings, ...values) => ({ strings, values }),
    // `svg` as well: the component now reads ROON_IDS from library-constants.js, which
    // pulls ag-icons.js into this graph, and the icons are built with the svg tag.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
const apiGetMock = vi.fn();
const apiPostMock = vi.fn();
vi.mock('../../api.js', () => ({
    apiGet: (...args) => apiGetMock(...args),
    apiPost: (...args) => apiPostMock(...args),
}));
vi.mock('../utils-lit.js', () => ({
    coverUrl: () => '',
    loadWithState: vi.fn(),
    svgIcon: (icon) => ({ strings: ['<svg>'], values: [icon] }),
}));
vi.mock('../../library-api.js', () => ({
    PLAYLISTS_CHANGED_EVENT: 'ag-playlists-changed',
    queueItem: vi.fn(),
    queueWithFeedback: vi.fn(),
}));
const getHraCategoriesMock = vi.fn();
const getHraGenresMock = vi.fn();
const getHraConnectionMock = vi.fn();
const getHraLabelsMock = vi.fn();
const getHraPlaylistGroupsMock = vi.fn();
const getQobuzShelvesMock = vi.fn();
const getQobuzGenresMock = vi.fn();
const getQobuzPlaylistTagsMock = vi.fn();
const getTidalShelvesMock = vi.fn();
const getTidalGenresMock = vi.fn();
const getTidalMoodsMock = vi.fn();
const getTidalExploreMock = vi.fn();
const getTidalPageMock = vi.fn();
vi.mock('../../library-store.js', () => ({
    getFavoriteAlbumIds: vi.fn().mockResolvedValue(new Set()),
    setAlbumFavorited: vi.fn(),
    subscribeFavorites: vi.fn(() => () => {}),
    getHraCategories: (...args) => getHraCategoriesMock(...args),
    getHraGenres: (...args) => getHraGenresMock(...args),
    getHraConnection: (...args) => getHraConnectionMock(...args),
    getHraLabels: (...args) => getHraLabelsMock(...args),
    getHraPlaylistGroups: (...args) => getHraPlaylistGroupsMock(...args),
    getQobuzShelves: (...args) => getQobuzShelvesMock(...args),
    getQobuzGenres: (...args) => getQobuzGenresMock(...args),
    getQobuzPlaylistTags: (...args) => getQobuzPlaylistTagsMock(...args),
    getTidalShelves: (...args) => getTidalShelvesMock(...args),
    getTidalGenres: (...args) => getTidalGenresMock(...args),
    getTidalMoods: (...args) => getTidalMoodsMock(...args),
    getTidalExplore: (...args) => getTidalExploreMock(...args),
    getTidalPage: (...args) => getTidalPageMock(...args),
    // The real predicate, restated: it is the contract under test here (absent
    // means subscribed), and the store's own tests pin the original.
    hasSubscription: (conn) => conn?.has_subscription !== false,
}));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn() }));
vi.mock('../atoms/ag-library-cover.js', () => ({}));
vi.mock('../atoms/ag-library-add-btn.js', () => ({}));
vi.mock('../atoms/ag-library-fav-btn.js', () => ({}));
vi.mock('../atoms/ag-library-playlist-btn.js', () => ({}));
vi.mock('../molecules/ag-library-list-row.js', () => ({}));
vi.mock('../molecules/ag-playlist-details.js', () => ({}));
vi.mock('../molecules/ag-playlist-page.js', () => ({}));
const requestPlaylistAddMock = vi.fn();
vi.mock('../molecules/ag-playlist-picker.js', () => ({
    requestPlaylistAdd: (...args) => requestPlaylistAddMock(...args),
}));

import { AgLibraryBrowse } from './ag-library-browse.js';
import { showToast } from '../../ui-helpers.js';

/**
 * Flatten a lit template to the text it would render — STRINGS INTERLEAVED WITH VALUES.
 *
 * Reading `tpl.values` alone is what makes a template assertion decorative: a literal
 * attribute (`fallback="album"`) lives in `strings`, so a test looking for it in
 * `values` passes whether the code interpolates or hardcodes. Verified by reverting
 * the fix and watching the assertion hold.
 */
const text = (tpl) => {
    if (!tpl || typeof tpl !== 'object') return String(tpl ?? '');
    if (Array.isArray(tpl)) return tpl.map(text).join('');
    return (tpl.strings ?? []).reduce((out, s, i) => out + s + text(tpl.values?.[i]), '');
};

function makeEl(overrides = {}) {
    return Object.assign(Object.create(AgLibraryBrowse.prototype), {
        sourceId: 'src_qobuz', zoneId: '', artistId: '', artistName: '',
        // What the real constructor guarantees and _load() now relies on BEFORE its
        // first await: a numeric generation counter (++undefined is NaN, and
        // NaN !== NaN reads as "superseded" — every load would return early), and
        // the subscription flag already folded to a boolean.
        _loadToken: 0,
        _hraSubscribed: true,
        ...overrides,
    });
}

describe('ag-library-browse — artist drill-down', () => {
    beforeEach(() => apiGetMock.mockReset());

    it('_fetchPage hits /library/albums?artist_id=… when an artist is set', async () => {
        apiGetMock.mockResolvedValue([]);
        await makeEl({ sourceId: 'src_qobuz', artistId: '12345' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/albums?');
        expect(url).toContain('source_id=src_qobuz');
        expect(url).toContain('artist_id=12345');
    });

    it('_fetchPage bypasses the streaming pill routing in artist mode (Tidal)', async () => {
        apiGetMock.mockResolvedValue([]);
        await makeEl({ sourceId: 'src_tidal', artistId: '999' })._fetchPage(0);
        // Generic albums endpoint, not the Tidal favorites/featured routing.
        expect(apiGetMock.mock.calls[0][0]).toContain('artist_id=999');
    });

    it('_fetchPage carries the name-as-id for HRA (name-based backend)', async () => {
        apiGetMock.mockResolvedValue([]);
        await makeEl({ sourceId: 'src_highresaudio', artistId: 'Miles Davis' })._fetchPage(0);
        // URLSearchParams encodes the space as '+'; the name round-trips as artist_id.
        expect(apiGetMock.mock.calls[0][0]).toContain('artist_id=Miles+Davis');
    });

    it('_fetchPage asks a Roon artist\'s albums through the zone, by the id the search gave', async () => {
        apiGetMock.mockResolvedValue([]);
        await makeEl({ sourceId: 'src_roon', zoneId: 'z-box', artistId: '3d:AC/DC & co' })._fetchPage(50);
        const asked = new URL(apiGetMock.mock.calls[0][0], 'http://box').searchParams;
        expect(Object.fromEntries(asked)).toEqual({
            source_id: 'src_roon', artist_id: '3d:AC/DC & co', offset: '50', limit: '50', zone_id: 'z-box' });
    });

    it('_sectionLabel shows "Albums by <name>" in artist mode', () => {
        expect(makeEl({ artistId: 'Miles Davis', artistName: 'Miles Davis' })._sectionLabel)
            .toBe('Albums by Miles Davis');
    });

    it('_sectionLabel falls back to "artist" when the name is missing', () => {
        expect(makeEl({ artistId: 'x', artistName: '' })._sectionLabel).toBe('Albums by artist');
    });

    // The local library shows a guest the albums they play on (core: mpd_albums).
    it.each([
        ['someone else\'s albums', 'src_mpd', [{ artist: 'Miles Davis' }, { artist: 'Various' }], 'with'],
        ['albums of their own', 'src_mpd', [{ artist: 'Bill Evans' }], 'by'],
        ['one of their own among others', 'src_mpd', [{ artist: 'Various' }, { artist: 'Bill Evans' }], 'by'],
        ['no album', 'src_mpd', [], 'by'],
        ['records Roon signs with others too', 'src_roon', [{ artist: 'Tony Bennett, Bill Evans' }], 'with'],
        // A service answers an artist's own albums, whatever spelling it signs them with.
        ['a service\'s spelling of the name', 'src_qobuz', [{ artist: 'Bill Evans Trio' }], 'by'],
    ])('_sectionLabel over %s', (_what, sourceId, _albums, word) => {
        expect(makeEl({ sourceId, artistId: 'Bill Evans', artistName: 'Bill Evans', _albums })._sectionLabel)
            .toBe(`Albums ${word} Bill Evans`);
    });
});

describe('ag-library-browse — HIGHRESAUDIO category pills', () => {
    // What the core answers on /library/highresaudio-categories: HRA's own order, and a
    // German title it relabels for display while keeping it as the addressing key.
    const CATEGORIES = [
        { title: 'Editors Choice', label: 'Editors Choice' },
        { title: 'Hörtipps', label: 'Listening Tips' },
    ];

    /** An instance with the categories already loaded. */
    function hraEl() {
        return makeEl({ sourceId: 'src_highresaudio', _hraCategories: CATEGORIES });
    }

    beforeEach(() => apiGetMock.mockReset());

    it('keeps the categories off the filter bar, which is the seven shelves and fixed', () => {
        // The fourteen categories used to sit on this bar, which is what made it
        // eighteen pills long — the remark that started the restructure. They live on
        // the strip below their own shelf now, so the bar does not grow with them.
        expect(hraEl()._pills.map(([, label]) => label)).toEqual(
            ['Favorites', 'Vault', 'Categories', 'Charts', 'Playlists', 'Labels', 'Genres'],
        );
    });

    it('is the same bar before the categories have arrived', () => {
        expect(makeEl({ sourceId: 'src_highresaudio', _hraCategories: [] })._pills)
            .toEqual(hraEl()._pills);
    });

    it('shows the label but keys the strip on the title HRA answers with', () => {
        expect(hraEl()._categoryPills).toContainEqual(['Hörtipps', 'Listening Tips']);
    });

    it('leads the strip with the entries HIGHRESAUDIO asked for, keeping the rest behind', () => {
        // Their six named first, in their order; everything else they publish follows,
        // in theirs. Nothing is dropped: the three absent from their own plan all serve
        // real albums, and hiding them would put catalogue out of reach.
        const el = makeEl({
            sourceId: 'src_highresaudio',
            _hraCategories: [
                { title: 'Bestsellers', label: 'Bestsellers' },
                { title: 'Editors Choice', label: 'Editors Choice' },
                { title: 'UNAMAS', label: 'UNAMAS' },
                { title: 'Neuheiten', label: 'New Release' },
            ],
        });
        expect(el._categoryPills.map(([, label]) => label))
            .toEqual(['New Release', 'Editors Choice', 'Bestsellers', 'UNAMAS']);
    });

    it('_fetchPage asks for the category by title', async () => {
        apiGetMock.mockResolvedValue([]);
        const el = hraEl();
        el._filter = 'categories';
        el._category = 'Hörtipps';
        await el._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/highresaudio-category?');
        expect(url).toContain(`category=${encodeURIComponent('Hörtipps')}`);
    });

    it('_fetchPage asks for nothing while the categories are still in flight', async () => {
        // The shelf has no "everything" view to fall back on, so an unchosen category
        // must not become a request without one — which the core would answer with the
        // whole library.
        apiGetMock.mockResolvedValue([]);
        const el = makeEl({ sourceId: 'src_highresaudio', _hraCategories: [] });
        el._filter = 'categories';

        expect(await el._fetchPage(0)).toEqual([]);
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('_fetchPage still routes the Favorites pill to the generic album list', async () => {
        apiGetMock.mockResolvedValue([]);
        const el = hraEl();
        el._filter = 'favorites';
        await el._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/albums?');
        expect(url).toContain('source_id=src_highresaudio');
    });

    it('_sectionLabel titles the grid with the displayed label, not the German title', () => {
        const el = hraEl();
        el._filter = 'categories';
        el._category = 'Hörtipps';
        expect(el._sectionLabel).toBe('Listening Tips');
    });

    it('takes the list from the store, which owns the caching', async () => {
        getHraCategoriesMock.mockResolvedValue(CATEGORIES);
        const el = makeEl({ sourceId: 'src_highresaudio', _hraCategories: [] });
        await el._loadHraCategories();
        expect(el._hraCategories).toEqual(CATEGORIES);
    });

    it('a failed list leaves an empty strip, never a broken bar', async () => {
        getHraCategoriesMock.mockResolvedValue([]);
        const el = makeEl({ sourceId: 'src_highresaudio', _hraCategories: [] });
        await el._loadHraCategories();
        expect(el._categoryPills).toEqual([]);
        expect(el._pills.map(([f]) => f)).toContain('categories');
    });

    it('asks again on every load while the list is missing — Refresh repairs the strip', async () => {
        // The categories used to be fetched on a source CHANGE only. A source restored
        // at boot changes once: if that one attempt failed (an HRA session still warming
        // up), nothing in the app could ask again short of switching source and back.
        getHraCategoriesMock.mockReset().mockResolvedValue([]);
        apiGetMock.mockResolvedValue([]);
        const el = makeEl({
            sourceId: 'src_highresaudio', _hraCategories: [], _filter: 'categories',
            _detachObserver() {}, _fav: { load() {} },
        });
        await el._load();
        await el._load();
        expect(getHraCategoriesMock).toHaveBeenCalledTimes(2);
    });

    it('does not fetch the categories on a browse that is not showing them', async () => {
        // The bar no longer holds them, so a browse landing on Favorites has no use for
        // the list — one request per browse that bought nothing (sobriety).
        getHraCategoriesMock.mockReset().mockResolvedValue([]);
        apiGetMock.mockResolvedValue([]);
        const el = makeEl({
            sourceId: 'src_highresaudio', _hraCategories: [], _filter: 'favorites',
            _detachObserver() {}, _fav: { load() {} },
        });
        await el._load();
        expect(getHraCategoriesMock).not.toHaveBeenCalled();
    });

    it('asks for the genre tree again on every load while it is missing', async () => {
        // The Genres pill cannot ask again once it is the chosen one — _setFilter
        // returns early on the same filter — so a tree that failed to arrive would
        // stay missing for good. Refresh reloads, and Refresh must repair it.
        getHraGenresMock.mockReset().mockResolvedValue([]);
        getHraCategoriesMock.mockResolvedValue([]);
        apiGetMock.mockResolvedValue([]);
        const el = makeEl({
            sourceId: 'src_highresaudio', _hraCategories: [], _genres: [],
            _filter: 'genres', _genre: null, _detachObserver() {}, _fav: { load() {} },
        });
        await el._load();
        await el._load();
        expect(getHraGenresMock).toHaveBeenCalledTimes(2);
    });

    it('does not fetch the genre tree while another pill is chosen', async () => {
        getHraGenresMock.mockReset().mockResolvedValue([]);
        getHraCategoriesMock.mockResolvedValue([]);
        apiGetMock.mockResolvedValue([]);
        const el = makeEl({
            sourceId: 'src_highresaudio', _hraCategories: [], _genres: [],
            _filter: 'favorites', _detachObserver() {}, _fav: { load() {} },
        });
        await el._load();
        expect(getHraGenresMock).not.toHaveBeenCalled();
    });

    it('stops asking once the list is there', async () => {
        getHraCategoriesMock.mockReset().mockResolvedValue(CATEGORIES);
        apiGetMock.mockResolvedValue([]);
        const el = makeEl({
            sourceId: 'src_highresaudio', _hraCategories: CATEGORIES, _filter: 'favorites',
            _detachObserver() {}, _fav: { load() {} },
        });
        await el._load();
        expect(getHraCategoriesMock).not.toHaveBeenCalled();
    });
});


describe('ag-library-browse — HIGHRESAUDIO Vault', () => {
    // The purchases: a second tree with its own route, and the only thing an account
    // without a subscription may play. HRA signs such an account in all the same and
    // answers NO SUBSCRIPTION to everything else, so the bar must not offer the rest.
    const CATEGORIES = [{ title: 'Editors Choice', label: 'Editors Choice' }];

    /** An HRA instance ready for _load(): the collaborators _load touches, stubbed. */
    function loadable(overrides = {}) {
        return makeEl({
            sourceId: 'src_highresaudio', _hraCategories: [], _genres: [],
            _filter: 'favorites', _detachObserver() {}, _fav: { load() {} }, ...overrides,
        });
    }

    beforeEach(() => {
        apiGetMock.mockReset().mockResolvedValue([]);
        getHraCategoriesMock.mockReset().mockResolvedValue(CATEGORIES);
        getHraConnectionMock.mockReset();
    });

    it('_fetchPage asks the Vault route, paged like the others', async () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'vault' });
        await el._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/highresaudio-vault?');
        expect(url).toContain('offset=0');
        expect(url).not.toContain('source_id');
    });

    it('a subscribed account sees the Vault beside Favorites, ahead of the shelves', async () => {
        getHraConnectionMock.mockResolvedValue({ connected: true, has_subscription: true });
        const el = loadable();
        await el._load();
        expect(el._pills.map(([f]) => f)).toEqual(
            ['favorites', 'vault', 'categories', 'charts', 'playlists', 'labels', 'genres']);
        expect(el._filter).toBe('favorites');
    });

    it('an account without a subscription gets the Vault alone, and lands on it', async () => {
        getHraConnectionMock.mockResolvedValue({ connected: true, has_subscription: false });
        const el = loadable();
        await el._load();
        expect(el._pills).toEqual([['vault', 'Vault']]);
        expect(el._filter).toBe('vault');
    });

    it('never asks for the shelves on an account that cannot play them', async () => {
        getHraConnectionMock.mockResolvedValue({ connected: true, has_subscription: false });
        await loadable()._load();
        expect(getHraCategoriesMock).not.toHaveBeenCalled();
    });

    it('reads the connection before fetching a page, so the first request is the right one', async () => {
        // Without the wait the fresh source would fire a Favorites request the account
        // cannot make, then correct itself. The order of the two calls is the proof.
        const order = [];
        getHraConnectionMock.mockImplementation(async () => {
            order.push('connection');
            return { connected: true, has_subscription: false };
        });
        const el = loadable({ _fetchPage: async () => { order.push('page'); return []; } });
        await el._load();
        expect(order[0]).toBe('connection');
    });

    it('an answer it cannot read is "subscribed" — the state every account had before the field', async () => {
        for (const answer of [null, undefined, { connected: true }]) {
            getHraConnectionMock.mockResolvedValue(answer);
            const el = loadable();
            await el._load();
            expect(el._hraSubscribed).toBe(true);
            expect(el._pills.map(([f]) => f)).toContain('favorites');
        }
    });

    it('a load superseded during the connection wait does not blank what its successor rendered', async () => {
        // The await put a resumption point before the state resets. Token taken
        // late, two quick loads — Refresh then a pill switch, say — ended with the
        // FIRST one resuming after the second had filled the grid, and wiping it:
        // its resets ran unconditionally, only its page fetch checked the token.
        let answerConnection;
        getHraConnectionMock.mockReturnValue(new Promise((r) => { answerConnection = r; }));
        const el = loadable();
        const staleLoad = el._load();                  // parked on the connection await
        // The successor has come and gone: newer generation, grid rendered.
        el._loadToken += 1;
        el._albums = [{ id: 'fresh' }];
        el._offset = 1;
        el._hasMore = true;
        answerConnection({ connected: true, has_subscription: true });
        await staleLoad;
        expect(el._albums).toEqual([{ id: 'fresh' }]); // not blanked by the loser
        expect(el._offset).toBe(1);
        expect(el._hasMore).toBe(true);
    });

    it('does not ask for the ★ Set of an account whose favourites are refused', async () => {
        // The request fails upstream and is never cached, so it would repeat on
        // every single load — the comment above the guard said "must never ask"
        // while the line below it asked anyway.
        const favLoad = vi.fn();
        getHraConnectionMock.mockResolvedValue({ connected: true, has_subscription: false });
        await loadable({ _fav: { load: favLoad } })._load();
        expect(favLoad).not.toHaveBeenCalled();
        getHraConnectionMock.mockResolvedValue({ connected: true, has_subscription: true });
        await loadable({ _fav: { load: favLoad } })._load();
        expect(favLoad).toHaveBeenCalledTimes(1);   // a subscribed account still gets it
    });

    it('offers no ★ on a purchase — a Vault id is not a catalogue id', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'vault' });
        expect(el._showsFavorites).toBe(false);
        el._filter = 'favorites';
        expect(el._showsFavorites).toBe(true);
    });

    it('keeps the ★ on the other streaming sources', () => {
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'favorites' })._showsFavorites).toBe(true);
        expect(makeEl({ sourceId: 'src_mpd', _filter: 'all' })._showsFavorites).toBe(false);
    });

    it('titles the grid after the pill', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'vault', _hraCategories: [] });
        expect(el._sectionLabel).toBe('Vault');
    });

    it('queues a purchase as an album, with the prefixed id exactly as listed', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'vault' });
        const opts = el._albumOpts({ id: 'vault:alb_txn', title: 'Sampler' }, 'play');
        expect(opts.itemId).toBe('vault:alb_txn');
        expect(opts.itemType).toBe('album');
    });
});


describe('ag-library-browse — HIGHRESAUDIO genres', () => {
    // Two shelves sharing a title is the normal case, not an edge one: sixteen
    // sub-genres carry the name of a top-level genre, so the path is the key.
    const GENRES = [
        {
            title: 'Jazz',
            path: 'Jazz',
            subgenres: [
                { title: 'Bebop', path: 'Jazz/Bebop' },
                { title: 'Blues', path: 'Jazz/Blues' },
            ],
        },
        { title: 'Blues', path: 'Blues', subgenres: [] },
    ];

    function genreEl(over = {}) {
        return makeEl({
            sourceId: 'src_highresaudio', _hraCategories: [], _genres: GENRES,
            _filter: 'genres', _genre: null, _detachObserver() {}, _fav: { load() {} },
            ...over,
        });
    }

    beforeEach(() => { apiGetMock.mockReset(); getHraGenresMock.mockReset(); });

    it('offers the genres while none is chosen', () => {
        expect(genreEl()._genrePills).toEqual([['Jazz', 'Jazz'], ['Blues', 'Blues']]);
    });

    it('offers the genre as "All", then its sub-genres', () => {
        // HRA gives two of its genres a sub-genre of the same name, which used to put
        // two identical buttons side by side (Soundtrack, Soundtrack).
        expect(genreEl({ _genre: 'Jazz' })._genrePills)
            .toEqual([['Jazz', 'All'], ['Jazz/Bebop', 'Bebop'], ['Jazz/Blues', 'Blues']]);
    });

    it('never repeats a label when a sub-genre carries its genre\'s name', () => {
        const labels = genreEl({ _genre: 'Jazz/Blues' })._genrePills.map(([, l]) => l);
        expect(new Set(labels).size).toBe(labels.length);
    });

    it('stays on the genre of the chosen sub-genre', () => {
        // Drilling down must not empty the strip: the way back up is on it.
        expect(genreEl({ _genre: 'Jazz/Bebop' })._genrePills.map(([p]) => p))
            .toEqual(['Jazz', 'Jazz/Bebop', 'Jazz/Blues']);
    });

    it('asks for the album grid by path, not by title', async () => {
        apiGetMock.mockResolvedValue([]);
        await genreEl({ _genre: 'Jazz/Blues' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/highresaudio-genre?');
        expect(url).toContain(`genre=${encodeURIComponent('Jazz/Blues')}`);
    });

    it('fetches nothing while no genre is chosen', async () => {
        expect(await genreEl()._fetchPage(0)).toEqual([]);
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('titles the grid with the whole path, so "All" still says which genre', () => {
        expect(genreEl({ _genre: 'Jazz/Bebop' })._sectionLabel).toBe('Jazz · Bebop');
        expect(genreEl({ _genre: 'Jazz' })._sectionLabel).toBe('Jazz');
        expect(genreEl()._sectionLabel).toBe('Genres');
    });

    it('fetches the tree on the first visit only', async () => {
        getHraGenresMock.mockResolvedValue(GENRES);
        const el = genreEl({ _filter: 'favorites', _genres: [] });
        el._load = vi.fn();
        el._setFilter('genres');
        await Promise.resolve();
        expect(getHraGenresMock).toHaveBeenCalledTimes(1);

        const warm = genreEl({ _filter: 'favorites' });
        warm._load = vi.fn();
        warm._setFilter('genres');
        expect(getHraGenresMock).toHaveBeenCalledTimes(1);
    });

    it('returns to the list of genres when the pill is chosen again', () => {
        const el = genreEl({ _filter: 'favorites', _genre: 'Jazz/Bebop' });
        el._load = vi.fn();
        el._setFilter('genres');
        expect(el._genre).toBeNull();
    });
});


describe('ag-library-browse — HIGHRESAUDIO playlists', () => {
    // HRA keeps two playlist trees with independent id sequences, so the id carries
    // its own family and the interface never builds one.
    function plEl(over = {}) {
        return makeEl({
            sourceId: 'src_highresaudio', _hraCategories: [], _genres: [],
            _filter: 'playlists', _playlistKind: 'editorial',
            _detachObserver() {}, _fav: { load() {} }, ...over,
        });
    }

    beforeEach(() => apiGetMock.mockReset().mockResolvedValue([]));

    it('offers Playlists among the seven shelves', () => {
        expect(plEl()._pills.map(([f]) => f))
            .toEqual(['favorites', 'vault', 'categories', 'charts', 'playlists',
                      'labels', 'genres']);
    });

    it('asks for the tree that is on screen', async () => {
        await plEl()._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).toContain('/library/highresaudio-playlists?');
        expect(apiGetMock.mock.calls[0][0]).toContain('type=editorial');
    });

    it('switching tree reloads with the other one', async () => {
        const el = plEl();
        el._load = vi.fn();
        el._setPlaylistKind('mine');
        expect(el._playlistKind).toBe('mine');
        expect(el._load).toHaveBeenCalledTimes(1);
        await el._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).toContain('type=mine');
    });

    it('queues a playlist as a playlist, with the id exactly as listed', () => {
        const opts = plEl({ _playlistKind: 'mine' })
            ._albumOpts({ id: 'mine:5549', title: 'Audiogravity test' }, 'play');
        expect(opts.itemType).toBe('playlist');
        expect(opts.itemId).toBe('mine:5549');
    });

    it('an album on any other pill is still an album', () => {
        const opts = plEl({ _filter: 'favorites' })._albumOpts({ id: 'alb1' }, 'play');
        expect(opts.itemType).toBe('album');
    });

    it('names the Tidal surface on screen, as the other two do', () => {
        // Tidal has three playlist surfaces on one strip — its editors' selections, the
        // account's own, and its charts — so the heading says which is up rather than
        // repeating the word the pill above already shows.
        const el = (kind) => makeEl({ sourceId: 'src_tidal', _filter: 'playlists',
                                      _playlistKind: kind })._sectionLabel;
        expect(el('mine')).toBe('My playlists');
        expect(el('editorial')).toBe('Editorial playlists');
        expect(el('charts')).toBe('Charts');
    });

    it('names the Qobuz tree on screen, as HRA does', () => {
        // Qobuz has the same two trees, so the heading says which one is up rather
        // than repeating the word the pill above already shows.
        const mine = makeEl({ sourceId: 'src_qobuz', _filter: 'playlists', _playlistKind: 'mine' });
        expect(mine._sectionLabel).toBe('My playlists');
        const editorial = makeEl({
            sourceId: 'src_qobuz', _filter: 'playlists', _playlistKind: 'editorial',
        });
        expect(editorial._sectionLabel).toBe('Editorial playlists');
    });

    it('forgets which tree was open, and which shelf, when the source changes', () => {
        const el = plEl({ _playlistKind: 'mine', _playlistCategory: 'Popular' });
        el._syncObserver = () => {};
        el._edges = { attach() {}, measure() {} };
        el._genreEdges = { attach() {}, measure() {} };
        el._playlistEdges = { attach() {}, measure() {} };
        el._shelfEdges = { attach() {}, measure() {} };
        el._entryEdges = { attach() {}, measure() {} };
        el.querySelector = () => null;
        el.updated(new Map([['sourceId', 'src_qobuz']]));
        expect(el._playlistKind).toBe('editorial');
        expect(el._playlistCategory).toBe('');
        expect(el._playlistGroup).toBe('');
        expect(el._category).toBe('');
        expect(el._label).toBe('');
    });

    it('titles the grid with the tree on screen', () => {
        // The heading is its own wording, not the pill label plus a word: the pill
        // reads "Mine", the shelf above the grid must read "My playlists".
        expect(plEl()._sectionLabel).toBe('Editorial playlists');
        expect(plEl({ _playlistKind: 'mine' })._sectionLabel).toBe('My playlists');
    });
});

describe('ag-library-browse — a playlist is told from an album', () => {
    // Every streaming service maps its playlists onto the album model, so one grid
    // renders both — and nothing on a card said which was which. HIGHRESAUDIO's
    // audit named it first: "it is very important that you differentiate".

    it('knows the playlist grids of all three services, and no other pill', () => {
        expect(makeEl({ sourceId: 'src_highresaudio', _filter: 'playlists' })._showsPlaylists).toBe(true);
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'playlists' })._showsPlaylists).toBe(true);
        expect(makeEl({ sourceId: 'src_tidal', _filter: 'playlists' })._showsPlaylists).toBe(true);
        // Moods hold playlists and never albums — Tidal says so itself.
        expect(makeEl({ sourceId: 'src_tidal', _filter: 'moods' })._showsPlaylists).toBe(true);
        expect(makeEl({ sourceId: 'src_highresaudio', _filter: 'favorites' })._showsPlaylists).toBe(false);
        expect(makeEl({ sourceId: 'src_highresaudio', _filter: 'vault' })._showsPlaylists).toBe(false);
        expect(makeEl({ sourceId: 'src_mpd', _filter: 'all' })._showsPlaylists).toBe(false);
    });

    it('tags a playlist card, in the slot an album gives its year', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'playlists', _fav: { has: () => false } });
        const card = text(el._renderAlbumCard({ id: 'editorial:1', title: 'Montreux', artist: 'Jazz' }));
        expect(card).toContain('Playlist');
    });

    it('leaves an album card alone — its year, or nothing', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'favorites', _fav: { has: () => false } });
        const card = text(el._renderAlbumCard({ id: 'alb1', title: 'Kind of Blue', year: 1959 }));
        expect(card).toContain('1959');
        // The tag slot, not the whole card: an album card now carries an "Add to
        // playlist" control, whose handler's source is part of this flattened text.
        expect(card).not.toContain('<div class="lib-ac-fmt">Playlist');
    });

    it('says it on a list row too, ahead of the byline', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'playlists' });
        const row = el._renderListRow({ id: 'editorial:1', title: 'Montreux', artist: 'Editor’s Pick' });
        expect(row.values).toContain('Playlist · Editor’s Pick');
        expect(row.values).toContain('playlist');   // named a playlist to the cover, not an album
    });

    it('queues from the same answer it renders from', () => {
        const el = makeEl({ sourceId: 'src_tidal', _filter: 'playlists' });
        expect(el._albumOpts({ id: 'p1', title: 'x' }, 'play').itemType).toBe('playlist');
    });
});

describe('ag-library-browse — the ★ is offered only where the grid holds albums', () => {
    // The star writes the item id to the service's ALBUM favourites. On a playlist
    // grid it sent 'editorial:42' to HRA's My Album — an id that route has never
    // heard of. Same album/playlist conflation as the untagged card.
    it('is withheld on every playlist grid', () => {
        expect(makeEl({ sourceId: 'src_highresaudio', _filter: 'playlists' })._showsFavorites).toBe(false);
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'playlists' })._showsFavorites).toBe(false);
        expect(makeEl({ sourceId: 'src_tidal', _filter: 'playlists' })._showsFavorites).toBe(false);
        expect(makeEl({ sourceId: 'src_tidal', _filter: 'moods' })._showsFavorites).toBe(false);
    });

    it('is withheld on the Vault — a purchase id is not a catalogue id', () => {
        expect(makeEl({ sourceId: 'src_highresaudio', _filter: 'vault' })._showsFavorites).toBe(false);
    });

    it('stays on the album grids it was written for', () => {
        expect(makeEl({ sourceId: 'src_highresaudio', _filter: 'favorites' })._showsFavorites).toBe(true);
        // 'shelves' and 'genres', not the retired 'new-releases' pill: a filter the
        // Qobuz bar can no longer hold asserts nothing about the grids that exist.
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'shelves' })._showsFavorites).toBe(true);
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'genres' })._showsFavorites).toBe(true);
        expect(makeEl({ sourceId: 'src_mpd', _filter: 'all' })._showsFavorites).toBe(false);
    });

    it('shows one glyph for one coverless item, card and row alike', () => {
        // The grid on top and the list below render the SAME item in one viewport, so
        // the card and the row name the same kind of item to the cover, which picks the
        // picture. The card used to hardcode the album's.
        const pl = makeEl({ sourceId: 'src_highresaudio', _filter: 'playlists', _fav: { has: () => false } });
        const alb = makeEl({ sourceId: 'src_highresaudio', _filter: 'favorites', _fav: { has: () => false } });
        expect(pl._playlistFallback).toBe('playlist');
        expect(alb._playlistFallback).toBe('album');
        const item = { id: 'editorial:1', title: 'Montreux' };
        // Flattened, so a hardcoded attribute is seen: it would read fallback="album".
        expect(text(pl._renderAlbumCard(item))).toContain('fallback=playlist');
        expect(text(pl._renderListRow(item))).toContain('fallback=playlist');
        expect(text(alb._renderAlbumCard({ ...item, id: 'alb1' }))).toContain('fallback=album');
    });
});

describe('ag-library-browse — banner covers', () => {
    // HRA's editorial covers are teasers, 410 × 205 on all 32 sampled across their
    // catalogue (2026-08-30). A square cell cropped them to their middle half, which is
    // what Lothar reported. The same reasoning as the fallback glyph above: the card and
    // the row show the same item in one viewport, so they must agree.
    const el = (o = {}) => makeEl({
        sourceId: 'src_highresaudio', _filter: 'playlists', _playlistKind: 'editorial',
        _fav: { has: () => false }, ...o,
    });
    const item = { id: 'editorial:1845', title: 'Montreux Jazz Festival' };

    it('marks HRA editorial artwork as a banner, card and row alike', () => {
        const pl = el();
        expect(pl._bannerCovers).toBe(true);
        expect(text(pl._renderAlbumCard(item))).toContain('?wide=true');
        expect(text(pl._renderListRow(item))).toContain('?wide=true');
    });

    it("leaves the account's own HRA playlists square — their artwork has no measured shape", () => {
        const mine = el({ _playlistKind: 'mine' });
        expect(mine._bannerCovers).toBe(false);
        expect(text(mine._renderAlbumCard(item))).toContain('?wide=false');
        expect(text(mine._renderListRow(item))).toContain('?wide=false');
    });

    it("draws Qobuz's selections as banners too — the core hands over their landscape artwork", () => {
        const qobuz = el({ sourceId: 'src_qobuz' });
        expect(qobuz._bannerCovers).toBe(true);
        expect(text(qobuz._renderAlbumCard(item))).toContain('?wide=true');
        expect(text(qobuz._renderListRow(item))).toContain('?wide=true');
    });

    it("leaves the account's own Qobuz playlists and Tidal's square — their covers are square", () => {
        expect(el({ sourceId: 'src_qobuz', _playlistKind: 'mine' })._bannerCovers).toBe(false);
        expect(el({ sourceId: 'src_qobuz', _filter: 'favorites' })._bannerCovers).toBe(false);
        expect(el({ sourceId: 'src_tidal', _filter: 'editorial' })._bannerCovers).toBe(false);
        expect(el({ sourceId: 'src_tidal' })._bannerCovers).toBe(false);
    });

    it('leaves the HRA album grids square — only the playlists are banners', () => {
        expect(el({ _filter: 'favorites' })._bannerCovers).toBe(false);
        expect(el({ _filter: 'vault' })._bannerCovers).toBe(false);
    });
});

describe('ag-library-browse — HIGHRESAUDIO editorial shelves', () => {
    // 1762 editorial selections arrived as one undifferentiated pile. HRA files them
    // on four shelves via its own `category` field, filtered server-side.
    const shelfEl = (over = {}) => makeEl({
        sourceId: 'src_highresaudio', _filter: 'playlists',
        _playlistKind: 'editorial', _playlistCategory: '',
        // The real constructor gives every strip its own overflow controller; a bare
        // instance has none, and _renderStrip reads `.overflows` off it.
        _shelfEdges: { overflows: false, attach() {}, measure() {} },
        _detachObserver() {}, _fav: { load() {} }, ...over,
    });

    beforeEach(() => apiGetMock.mockReset().mockResolvedValue([]));

    it('offers All ahead of the four shelves — nothing can be hidden', () => {
        const el = shelfEl();
        expect(el._showsEditorialShelves).toBe(true);
        // "All" first and selected by default: fourteen selections carry no category,
        // so a bar of shelves alone would silently drop them.
        const strip = text(el._renderPlaylistCategories());
        for (const label of ['All', 'New Releases', 'Recommended', 'Popular', 'Moods']) {
            expect(strip).toContain(label);
        }
        expect(strip.indexOf('All')).toBeLessThan(strip.indexOf('New Releases'));
        expect(el._playlistCategory).toBe('');
    });

    it('asks HRA for the shelf rather than filtering 1762 here', async () => {
        const el = shelfEl({ _playlistCategory: 'Popular' });
        await el._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/highresaudio-playlists?');
        expect(url).toContain('type=editorial');
        expect(url).toContain('category=Popular');
    });

    it('sends no shelf on All, which is the only view holding the uncategorised', async () => {
        await shelfEl({ _playlistCategory: '' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).not.toContain('category=');
    });

    it('shows no shelf strip over the account\'s own tree, and asks for none', async () => {
        const el = shelfEl({ _playlistKind: 'mine', _playlistCategory: 'Popular' });
        expect(el._showsEditorialShelves).toBe(false);
        expect(el._renderPlaylistCategories()).toBe(null);   // `nothing` is mocked to null
        await el._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).not.toContain('category=');
    });

    it('shows no shelf strip on any other pill', () => {
        expect(shelfEl({ _filter: 'favorites' })._showsEditorialShelves).toBe(false);
        expect(shelfEl({ _filter: 'vault' })._showsEditorialShelves).toBe(false);
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'playlists' })._showsEditorialShelves).toBe(false);
    });

    it('leaving the editorial tree drops its shelf — a narrowed tree with no strip is a dead end', () => {
        const el = shelfEl({ _playlistCategory: 'Popular', _load() { this.loaded = true; } });
        el._setPlaylistKind('mine');
        expect(el._playlistCategory).toBe('');
        expect(el.loaded).toBe(true);
    });

    it('picking a shelf reloads; picking the one already open does not', () => {
        const el = shelfEl({ _load() { this.loads = (this.loads ?? 0) + 1; } });
        // Through the strip's own handler, not a method called beside it.
        el._renderStrip = (opts) => opts;
        const { pick } = el._renderPlaylistCategories();
        pick('Moods');
        pick('Moods');
        expect(el.loads).toBe(1);
        expect(el._playlistCategory).toBe('Moods');
    });

    it('the chosen shelf names the grid, and All gives the tree its name back', () => {
        expect(shelfEl({ _playlistCategory: 'Popular' })._sectionLabel).toBe('Popular');
        expect(shelfEl({ _playlistCategory: '' })._sectionLabel).toBe('Editorial playlists');
        expect(shelfEl({ _playlistKind: 'mine' })._sectionLabel).toBe('My playlists');
    });
});

describe('ag-library-browse — the Labels and Charts shelves', () => {
    // What the core answers on /library/highresaudio-labels: HRA's own order.
    const LABELS = [
        { title: 'ECM', label: 'ECM' },
        { title: '2L', label: '2L' },
        { title: 'audite', label: 'audite' },
    ];

    const el = (o = {}) => makeEl({ sourceId: 'src_highresaudio', _hraLabels: LABELS, ...o });

    beforeEach(() => {
        apiGetMock.mockReset().mockResolvedValue([]);
        getHraLabelsMock.mockReset().mockResolvedValue(LABELS);
    });

    it('leads the strip with the labels HIGHRESAUDIO asked for', () => {
        expect(el()._labelPills.map(([, label]) => label)).toEqual(['2L', 'audite', 'ECM']);
    });

    it('asks for one label by title', async () => {
        const it_ = el({ _filter: 'labels', _label: '2L' });
        await it_._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/highresaudio-label?');
        expect(url).toContain('label=2L');
    });

    it('asks for nothing while the labels are still in flight', async () => {
        const it_ = el({ _hraLabels: [], _filter: 'labels', _label: '' });
        expect(await it_._fetchPage(0)).toEqual([]);
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('opens on the first label once the list lands, without waiting for a tap', async () => {
        // HRA serves no "every label" view, so a shelf that waited would just be empty.
        const it_ = el({ _hraLabels: [], _filter: 'labels', _label: '', _load: vi.fn() });
        await it_._loadHraLabels();
        expect(it_._label).toBe('2L');       // the strip's first, not the answer's first
        expect(it_._load).toHaveBeenCalled();
    });

    it('leaves the choice alone when the reader has already made one', async () => {
        const it_ = el({ _filter: 'labels', _label: 'ECM', _load: vi.fn() });
        await it_._loadHraLabels();
        expect(it_._label).toBe('ECM');
        expect(it_._load).not.toHaveBeenCalled();
    });

    it('titles the grid with the label on screen', () => {
        expect(el({ _filter: 'labels', _label: 'audite' })._sectionLabel).toBe('audite');
    });

    it('Charts asks for the chart route and needs no second choice', async () => {
        await el({ _filter: 'charts' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).toContain('/library/highresaudio-charts?');
    });

    it('Charts is titled by its own shelf, having no strip to name it', () => {
        expect(el({ _filter: 'charts' })._sectionLabel).toBe('Charts');
    });
});

describe('ag-library-browse — playlists by genre and by theme', () => {
    const GROUPS = { genre: [{ title: 'Jazz', label: 'Jazz' }], theme: [{ title: 'Relax', label: 'Relax' }] };

    const el = (o = {}) => makeEl({
        sourceId: 'src_highresaudio', _filter: 'playlists',
        _playlistKind: 'genre', _playlistGroup: 'Jazz',
        _hraPlaylistGroups: GROUPS, _fav: { has: () => false }, ...o,
    });

    beforeEach(() => {
        apiGetMock.mockReset().mockResolvedValue([]);
        getHraPlaylistGroupsMock.mockReset().mockResolvedValue(GROUPS.genre);
    });

    it('browses the editorial tree, naming the grouping beside it', async () => {
        // A grouping is not a third tree: asking for `type=genre` would be a tree HRA
        // has never heard of.
        await el()._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/highresaudio-playlists?');
        expect(url).toContain('type=editorial');
        expect(url).toContain('group_type=genre');
        expect(url).toContain('group=Jazz');
    });

    it('sends no shelf alongside a grouping — HRA serves them from different endpoints', async () => {
        await el({ _playlistCategory: 'Popular' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).not.toContain('category=');
    });

    it('asks for nothing until a group is chosen', async () => {
        expect(await el({ _playlistGroup: '' })._fetchPage(0)).toEqual([]);
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('shows the shelf strip over the editorial tree and the group strip over a grouping', () => {
        expect(el({ _playlistKind: 'editorial' })._showsEditorialShelves).toBe(true);
        expect(el({ _playlistKind: 'editorial' })._showsPlaylistGroups).toBe(false);
        expect(el()._showsPlaylistGroups).toBe(true);
        expect(el()._showsEditorialShelves).toBe(false);
        expect(el({ _playlistKind: 'mine' })._showsPlaylistGroups).toBe(false);
    });

    it('treats a grouping as editorial artwork — those are the 2:1 teasers too', () => {
        expect(el()._bannerCovers).toBe(true);
        expect(el({ _playlistKind: 'theme', _playlistGroup: 'Relax' })._bannerCovers).toBe(true);
        expect(el({ _playlistKind: 'mine' })._bannerCovers).toBe(false);
    });

    it('opens a grouping on its first entry when its list is already in memory', () => {
        const it_ = el({ _playlistKind: 'editorial', _load: vi.fn() });
        it_._setPlaylistKind('theme');
        expect(it_._playlistGroup).toBe('Relax');
        expect(getHraPlaylistGroupsMock).not.toHaveBeenCalled();
    });

    it('fetches a grouping the first time it is opened, then opens on its first entry', async () => {
        const it_ = el({
            _playlistKind: 'editorial', _hraPlaylistGroups: { genre: [], theme: [] },
            _load: vi.fn(),
        });
        it_._setPlaylistKind('genre');
        expect(getHraPlaylistGroupsMock.mock.calls.map(([kind]) => kind)).toEqual(['genre']);
        await it_._loadHraPlaylistGroups('genre');
        expect(it_._playlistGroup).toBe('Jazz');
    });

    it('keeps the two groupings apart in state', async () => {
        const it_ = el({ _hraPlaylistGroups: { genre: [], theme: [] }, _load: vi.fn() });
        getHraPlaylistGroupsMock.mockResolvedValue(GROUPS.theme);
        await it_._loadHraPlaylistGroups('theme');
        expect(it_._hraPlaylistGroups.theme).toEqual(GROUPS.theme);
        expect(it_._hraPlaylistGroups.genre).toEqual([]);
    });

    it('titles the grid with the group, not with the grouping', () => {
        expect(el()._sectionLabel).toBe('Jazz');
        expect(el({ _playlistGroup: '' })._sectionLabel).toBe('Playlists by genre');
    });

    it('leaving a grouping takes its choice with it', () => {
        const it_ = el({ _load: vi.fn() });
        it_._setPlaylistKind('mine');
        expect(it_._playlistGroup).toBe('');
    });
});

describe('ag-library-browse — review fixes on the shelves', () => {
    beforeEach(() => apiGetMock.mockReset());

    it('a groups list landing after the reader left Playlists changes nothing on screen', async () => {
        // _playlistKind survives leaving the shelf, so without the visibility guard a
        // slow fetch picked a group and reloaded — blanking the Favorites grid the
        // reader had moved to. The guard its sibling _openFirstEntry always had.
        getHraPlaylistGroupsMock.mockResolvedValue([{ title: 'Jazz', label: 'Jazz' }]);
        const el = makeEl({
            sourceId: 'src_highresaudio', _filter: 'favorites',
            _playlistKind: 'genre', _playlistGroup: '',
            _hraPlaylistGroups: { genre: [], theme: [] }, _load: vi.fn(),
        });

        await el._loadHraPlaylistGroups('genre');

        expect(el._hraPlaylistGroups.genre).toEqual([{ title: 'Jazz', label: 'Jazz' }]);
        expect(el._playlistGroup).toBe('');
        expect(el._load).not.toHaveBeenCalled();
    });

    it('still opens the grouping when its shelf IS on screen', async () => {
        getHraPlaylistGroupsMock.mockResolvedValue([{ title: 'Jazz', label: 'Jazz' }]);
        const el = makeEl({
            sourceId: 'src_highresaudio', _filter: 'playlists',
            _playlistKind: 'genre', _playlistGroup: '',
            _hraPlaylistGroups: { genre: [], theme: [] }, _load: vi.fn(),
        });

        await el._loadHraPlaylistGroups('genre');

        expect(el._playlistGroup).toBe('Jazz');
        expect(el._load).toHaveBeenCalled();
    });

    it('re-measures the filter bar when the subscription state is learned', () => {
        // The bar jumps between one pill (Vault) and seven on that flag; the old code
        // only healed the overflow markers by accident, via the categories arriving.
        const measured = vi.fn();
        const el = makeEl({
            sourceId: 'src_highresaudio',
            _syncObserver() {},
            _edges: { attach() {}, measure: measured },
            _genreEdges: { attach() {}, measure() {} },
            _playlistEdges: { attach() {}, measure() {} },
            _shelfEdges: { attach() {}, measure() {} },
            _entryEdges: { attach() {}, measure() {} },
        });
        el.querySelector = () => null;

        el.updated(new Map([['_hraSubscribed', false]]));

        expect(measured).toHaveBeenCalled();
    });

    it('keeps a category in its asked-for place even when the core re-words its label', () => {
        // The order is keyed on the TITLE — the stable addressing key — so a display
        // relabel ('New Release' → 'New Releases') cannot silently send the category
        // to the back of the strip and change where the shelf lands.
        const el = makeEl({
            sourceId: 'src_highresaudio',
            _hraCategories: [
                { title: 'Editors Choice', label: 'Editors Choice' },
                { title: 'Neuheiten', label: 'New Releases' },   // drifted wording
            ],
        });
        expect(el._categoryPills[0]).toEqual(['Neuheiten', 'New Releases']);
    });
});

describe('ag-library-browse — the two design calls settled with the user', () => {
    beforeEach(() => apiGetMock.mockReset());

    it('a shelf reopened finds the entry its reader left it on', () => {
        // Playlists always kept its tree and shelf across the same gesture; Categories
        // and Labels reset to their first entry, so one bar remembered two ways.
        const el = makeEl({
            sourceId: 'src_highresaudio', _filter: 'charts', _category: 'Bestsellers',
            _hraCategories: [{ title: 'Neuheiten', label: 'New Release' },
                             { title: 'Bestsellers', label: 'Bestsellers' }],
            _load: vi.fn(),
        });

        el._setFilter('categories');

        expect(el._category).toBe('Bestsellers');
    });

    it('still opens on the first entry when nothing has been chosen yet', () => {
        const el = makeEl({
            sourceId: 'src_highresaudio', _filter: 'charts', _category: '',
            _hraCategories: [{ title: 'Editors Choice', label: 'Editors Choice' },
                             { title: 'Neuheiten', label: 'New Release' }],
            _load: vi.fn(),
        });

        el._setFilter('categories');

        expect(el._category).toBe('Neuheiten');   // the strip's first, in Lothar's order
    });

    it('reads a grouping key that is not a word on its own', () => {
        // ⚠️ What this does NOT pin: that the word comes from the strip's label rather
        // than from the state key. For both kinds that exist today the two coincide
        // ('genre' → 'Genre' → 'genre'), so no assertion can tell them apart — a first
        // version of this test asserted exactly that and passed with the fix reverted.
        // What is left is the half that has content: an unfamiliar key falls back to
        // itself instead of throwing, so the empty state still renders.
        expect(makeEl({ _playlistKind: 'by_mood' })._playlistKindLabel).toBe('by_mood');
        expect(makeEl({ _playlistKind: 'genre' })._playlistKindLabel).toBe('genre');
    });
});

describe('ag-library-browse — Qobuz shelves', () => {
    // What the core answers on /library/qobuz-shelves: its own reading order.
    const SHELVES = [
        { title: 'new-releases', label: 'New Releases' },
        { title: 'editor-picks', label: 'Selection' },
        { title: 'harmonia-mundi', label: 'Harmonia Mundi' },
    ];

    function qEl(over = {}) {
        return makeEl({ sourceId: 'src_qobuz', _qobuzShelves: SHELVES, _genres: [], ...over });
    }

    beforeEach(() => {
        apiGetMock.mockReset();
        getQobuzShelvesMock.mockReset();
        getQobuzGenresMock.mockReset();
    });

    it('offers five shelves, each opening a strip of its own', () => {
        // Four pills used to sit here, two of which were single hard-coded shelves out
        // of the nine the catalogue holds — the other seven were unreachable.
        expect(qEl()._pills.map(([, label]) => label)).toEqual(
            ['Favorites', 'Purchases', 'Shelves', 'Playlists', 'Genres'],
        );
    });

    it('is the same bar before the shelves have arrived', () => {
        expect(qEl({ _qobuzShelves: [] })._pills).toEqual(qEl()._pills);
    });

    it('keys the strip on the shelf title and shows its label', () => {
        expect(qEl()._shelfPills).toEqual([
            ['new-releases', 'New Releases'],
            ['editor-picks', 'Selection'],
            ['harmonia-mundi', 'Harmonia Mundi'],
        ]);
    });

    it('does not reorder what the core listed', () => {
        // The core holds the closed list; a second opinion on its order would drift.
        expect(qEl()._shelfPills.map(([t]) => t)).toEqual(SHELVES.map((s) => s.title));
    });

    it('asks the shelf endpoint with the chosen shelf as the type', async () => {
        apiGetMock.mockResolvedValue([]);
        await qEl({ _filter: 'shelves', _category: 'harmonia-mundi' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/qobuz-featured?');
        expect(url).toContain('type=harmonia-mundi');
    });

    it('asks for nothing until a shelf is chosen', async () => {
        expect(await qEl({ _filter: 'shelves', _category: '' })._fetchPage(0)).toEqual([]);
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('names the grid after the chosen shelf, not after the pill above it', () => {
        expect(qEl({ _filter: 'shelves', _category: 'editor-picks' })._sectionLabel)
            .toBe('Selection');
    });

    it('opens on the first shelf when its list lands', async () => {
        getQobuzShelvesMock.mockResolvedValue(SHELVES);
        const el = qEl({ _filter: 'shelves', _category: '', _qobuzShelves: [] });
        el._load = vi.fn();
        await el._loadQobuzShelves();
        expect(el._category).toBe('new-releases');
        expect(el._load).toHaveBeenCalled();
    });

    it('does not fill the strip when the source changed while the list was in flight', async () => {
        getQobuzShelvesMock.mockResolvedValue(SHELVES);
        const el = qEl({ _qobuzShelves: [] });
        el.sourceId = 'src_highresaudio';
        await el._loadQobuzShelves();
        expect(el._qobuzShelves).toEqual([]);
    });
});

describe('ag-library-browse — Qobuz purchases', () => {
    beforeEach(() => apiGetMock.mockReset());

    it('asks the purchases endpoint', async () => {
        apiGetMock.mockResolvedValue([]);
        await makeEl({ sourceId: 'src_qobuz', _filter: 'purchases' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).toContain('/library/qobuz-purchases?');
    });

    it('still offers the ★, unlike the HRA vault', () => {
        // A bought Qobuz album is an ordinary catalogue album — its id is one the
        // favourites route knows, which is what HRA's Vault ids are not.
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'purchases' })._showsFavorites).toBe(true);
    });

    it('holds albums, not playlists', () => {
        expect(makeEl({ sourceId: 'src_qobuz', _filter: 'purchases' })._showsPlaylists).toBe(false);
    });
});

describe('ag-library-browse — Qobuz playlists', () => {
    beforeEach(() => apiGetMock.mockReset());

    function plEl(over = {}) {
        return makeEl({
            sourceId: 'src_qobuz', _filter: 'playlists',
            _playlistEdges: { overflows: false, attach() {}, measure() {} },
            _qobuzPlaylistTags: [],
            ...over,
        });
    }

    it('carries the chosen tree to the core', async () => {
        apiGetMock.mockResolvedValue([]);
        await plEl({ _playlistKind: 'mine' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).toContain('type=mine');
    });

    it('offers exactly two trees — Qobuz has no third', () => {
        // `editor-picks` and `last-created` answer the same playlists, so a third pill
        // would be one shelf under two names.
        const strip = plEl()._renderPlaylistKinds();
        expect(text(strip)).toContain('Editorial');
        expect(text(strip)).toContain('Mine');
        expect(text(strip)).not.toContain('Theme');
    });

    it('queues a playlist as a playlist', () => {
        expect(plEl()._albumOpts({ id: 'pl1' }, 'play').itemType).toBe('playlist');
    });

    it("is not HRA's editorial tree — that one also decides the 2:1 artwork", () => {
        expect(plEl({ _playlistKind: 'editorial' })._showsEditorialShelves).toBe(false);
    });
});

describe('ag-library-browse — Qobuz playlist categories', () => {
    // What the core answers on /library/qobuz-playlist-tags: Qobuz's own order and its
    // English names, keyed by slug (measured 2026-11-16: thirteen of them).
    const TAGS = [
        { title: 'hi-res', label: 'Hi-Res', holds: 'playlists' },
        { title: 'new', label: 'New Releases', holds: 'playlists' },
        { title: 'focus', label: 'Focus', holds: 'playlists' },
        { title: 'mood', label: 'Moods', holds: 'playlists' },
    ];

    // The top level of the Qobuz genre tree, as /library/qobuz-genres lists it.
    const GENRES = [
        { title: 'Classique', path: '10', subgenres: [{ title: 'Opéra', path: '13' }] },
        { title: 'Jazz', path: '80', subgenres: [{ title: 'Be Bop', path: '81' }] },
        { title: 'Pop/Rock', path: '112', subgenres: [] },
    ];

    const tagEl = (over = {}) => makeEl({
        sourceId: 'src_qobuz', _filter: 'playlists',
        _playlistKind: 'editorial', _playlistCategory: '', _qobuzPlaylistTags: TAGS,
        _playlistGenre: '', _genre: null,
        _shelfEdges: { overflows: false, attach() {}, measure() {} },
        _genreEdges: { overflows: false, attach() {}, measure() {} },
        _genres: GENRES, _qobuzShelves: [],
        _detachObserver() {}, _fav: { load() {} }, ...over,
    });

    beforeEach(() => {
        apiGetMock.mockReset().mockResolvedValue([]);
        getQobuzPlaylistTagsMock.mockReset();
        getQobuzGenresMock.mockReset().mockResolvedValue([]);
    });

    it('offers All ahead of the categories, in the order the core listed them', () => {
        const el = tagEl();
        expect(el._showsQobuzEditorial).toBe(true);
        const strip = text(el._renderPlaylistCategories());
        const at = ['All', 'Hi-Res', 'New Releases', 'Focus', 'Moods'].map((l) => strip.indexOf(l));
        expect(at.every((i) => i >= 0)).toBe(true);
        expect([...at].sort((a, b) => a - b)).toEqual(at);
        expect(el._playlistCategory).toBe('');
    });

    it('shows no strip until the list has arrived — All alone chooses nothing', () => {
        expect(tagEl({ _qobuzPlaylistTags: [] })._renderPlaylistCategories()).toBe(null);
    });

    it("shows no strip over the account's own tree, nor on another pill", () => {
        expect(tagEl({ _playlistKind: 'mine' })._renderPlaylistCategories()).toBe(null);
        expect(tagEl({ _filter: 'favorites' })._showsQobuzEditorial).toBe(false);
        expect(tagEl({ sourceId: 'src_tidal' })._showsQobuzEditorial).toBe(false);
    });

    it('asks Qobuz for the category by its slug rather than filtering here', async () => {
        await tagEl({ _playlistCategory: 'mood' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/qobuz-playlists?');
        expect(url).toContain('type=editorial');
        expect(url).toContain('tag=mood');
    });

    it('sends no category on All', async () => {
        await tagEl()._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).not.toContain('tag=');
    });

    it("sends none for the account's own tree, whatever is left in the state", async () => {
        await tagEl({ _playlistKind: 'mine', _playlistCategory: 'mood' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).not.toContain('tag=');
    });

    it('picking a category reloads; leaving the editorial tree drops it', () => {
        const el = tagEl({ _load() { this.loads = (this.loads ?? 0) + 1; } });
        el._renderStrip = (opts) => opts;
        el._renderPlaylistCategories().pick('focus');
        expect(el._playlistCategory).toBe('focus');
        el._setPlaylistKind('mine');
        expect(el._playlistCategory).toBe('');
        expect(el.loads).toBe(2);
    });

    it('the chosen category names the grid, by its label', () => {
        expect(tagEl({ _playlistCategory: 'mood' })._sectionLabel).toBe('Moods');
        expect(tagEl()._sectionLabel).toBe('Editorial playlists');
        expect(tagEl({ _playlistKind: 'mine' })._sectionLabel).toBe('My playlists');
    });

    it('never prints a slug as a heading, should the list not hold it', () => {
        expect(tagEl({ _playlistCategory: 'danslecasque' })._sectionLabel)
            .toBe('Editorial playlists');
    });

    it('draws the selections as banners whatever narrows them', () => {
        expect(tagEl({ _playlistCategory: 'mood', _playlistGenre: '80' })._bannerCovers).toBe(true);
    });

    it('a playlist opened from the grid keeps the banner shape on its own page', () => {
        const el = tagEl();
        el.updateComplete = Promise.resolve();
        el.querySelectorAll = () => [];
        Object.defineProperty(el, '_scroller', { get: () => null });
        el._openPlaylist({ id: '72780212', title: 'Hi-Res Masters : 1956' });
        expect(el._openedPlaylist.wide).toBe(true);
    });

    it('fills the strip when the list lands, without reloading the grid already up', async () => {
        getQobuzPlaylistTagsMock.mockResolvedValue(TAGS);
        const el = tagEl({ _qobuzPlaylistTags: [], _load: vi.fn() });
        await el._loadQobuzPlaylistTags();
        expect(el._qobuzPlaylistTags).toEqual(TAGS);
        expect(el._load).not.toHaveBeenCalled();
    });

    it('does not fill the strip when the source changed while the list was in flight', async () => {
        getQobuzPlaylistTagsMock.mockResolvedValue(TAGS);
        const el = tagEl({ _qobuzPlaylistTags: [] });
        el.sourceId = 'src_highresaudio';
        await el._loadQobuzPlaylistTags();
        expect(el._qobuzPlaylistTags).toEqual([]);
    });

    it('asks for the list on every load while it is missing — Refresh repairs the strip', async () => {
        getQobuzPlaylistTagsMock.mockResolvedValue([]);
        const el = tagEl({ _qobuzPlaylistTags: [] });
        await el._load();
        await el._load();
        expect(getQobuzPlaylistTagsMock).toHaveBeenCalledTimes(2);
    });

    it('does not ask for it once it is there, nor where the strip is not shown', async () => {
        await tagEl()._load();
        await tagEl({ _qobuzPlaylistTags: [], _playlistKind: 'mine' })._load();
        await tagEl({ _qobuzPlaylistTags: [], _filter: 'favorites' })._load();
        expect(getQobuzPlaylistTagsMock).not.toHaveBeenCalled();
    });
});

describe('ag-library-browse — Qobuz playlists by genre', () => {
    // A category crosses with a genre: Jazz alone is 1,098 selections, Jazz in Hi-Res 89
    // (measured 2026-11-16). The genres are the top level of the Genres pill's own tree.
    const GENRES = [
        { title: 'Classique', path: '10', subgenres: [{ title: 'Opéra', path: '13' }] },
        { title: 'Jazz', path: '80', subgenres: [{ title: 'Be Bop', path: '81' }] },
        { title: 'Pop/Rock', path: '112', subgenres: [] },
    ];
    const TAGS = [{ title: 'hi-res', label: 'Hi-Res' }, { title: 'mood', label: 'Moods' }];

    const genreEl = (over = {}) => makeEl({
        sourceId: 'src_qobuz', _filter: 'playlists',
        _playlistKind: 'editorial', _playlistCategory: '', _playlistGenre: '', _genre: null,
        _qobuzPlaylistTags: TAGS, _genres: GENRES, _qobuzShelves: [],
        _shelfEdges: { overflows: false, attach() {}, measure() {} },
        _genreEdges: { overflows: false, attach() {}, measure() {} },
        _detachObserver() {}, _fav: { load() {} }, ...over,
    });

    beforeEach(() => {
        apiGetMock.mockReset().mockResolvedValue([]);
        getQobuzGenresMock.mockReset().mockResolvedValue([]);
        getQobuzPlaylistTagsMock.mockReset().mockResolvedValue([]);
    });

    it('offers All genres, then the top-level genres in the order the core listed them', () => {
        const strip = text(genreEl()._renderQobuzPlaylistGenres());
        const at = ['All genres', 'Classique', 'Jazz', 'Pop/Rock'].map((l) => strip.indexOf(l));
        expect(at.every((i) => i >= 0)).toBe(true);
        expect([...at].sort((a, b) => a - b)).toEqual(at);
    });

    it('offers no sub-genre — they almost never hold a selection', () => {
        const strip = text(genreEl()._renderQobuzPlaylistGenres());
        expect(strip).not.toContain('Be Bop');
        expect(strip).not.toContain('Opéra');
    });

    it('shows no strip before the tree has arrived, over Mine, or on another pill', () => {
        expect(genreEl({ _genres: [] })._renderQobuzPlaylistGenres()).toBe(null);
        expect(genreEl({ _playlistKind: 'mine' })._renderQobuzPlaylistGenres()).toBe(null);
        expect(genreEl({ _filter: 'genres' })._renderQobuzPlaylistGenres()).toBe(null);
        expect(genreEl({ sourceId: 'src_highresaudio' })._renderQobuzPlaylistGenres()).toBe(null);
    });

    it('asks Qobuz for the genre by its path', async () => {
        await genreEl({ _playlistGenre: '80' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/qobuz-playlists?');
        expect(url).toContain('genre=80');
        expect(url).not.toContain('tag=');
    });

    it('crosses the genre with the category in one request', async () => {
        await genreEl({ _playlistCategory: 'hi-res', _playlistGenre: '80' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('tag=hi-res');
        expect(url).toContain('genre=80');
    });

    it('sends no genre on All genres, nor for the account tree', async () => {
        await genreEl()._fetchPage(0);
        await genreEl({ _playlistKind: 'mine', _playlistGenre: '80' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).not.toContain('genre=');
        expect(apiGetMock.mock.calls[1][0]).not.toContain('genre=');
    });

    it("is not narrowed by the genre browsed under the Genres pill — that is another pill's", async () => {
        await genreEl({ _genre: '80' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).not.toContain('genre=');
    });

    it('picking a genre reloads; leaving the editorial tree drops it', () => {
        const el = genreEl({ _load() { this.loads = (this.loads ?? 0) + 1; } });
        el._renderStrip = (opts) => opts;
        const { pick } = el._renderQobuzPlaylistGenres();
        pick('80');
        pick('80');
        expect(el._playlistGenre).toBe('80');
        el._setPlaylistKind('mine');
        expect(el._playlistGenre).toBe('');
        expect(el.loads).toBe(2);
    });

    it('names the grid after the category and the genre, in the order of the strips', () => {
        expect(genreEl({ _playlistCategory: 'mood', _playlistGenre: '80' })._sectionLabel)
            .toBe('Moods · Jazz');
        expect(genreEl({ _playlistGenre: '80' })._sectionLabel).toBe('Jazz');
        expect(genreEl({ _playlistCategory: 'mood' })._sectionLabel).toBe('Moods');
        expect(genreEl({ _playlistGenre: '999' })._sectionLabel).toBe('Editorial playlists');
    });

    it('asks for the genre tree on every load while it is missing, and only on Editorial', async () => {
        await genreEl({ _genres: [] })._load();
        await genreEl({ _genres: [] })._load();
        expect(getQobuzGenresMock).toHaveBeenCalledTimes(2);
        getQobuzGenresMock.mockClear();
        await genreEl()._load();
        await genreEl({ _genres: [], _playlistKind: 'mine' })._load();
        await genreEl({ _genres: [], _filter: 'favorites' })._load();
        expect(getQobuzGenresMock).not.toHaveBeenCalled();
    });
});

describe('ag-library-browse — Qobuz genres', () => {
    // What the core answers: paths are opaque ids, and four genre names carry a '/'.
    const QOBUZ_GENRES = [
        { title: 'Pop/Rock', path: '112', subgenres: [
            { title: 'Pop', path: '117' },
            { title: 'Rock', path: '118' },
        ] },
        { title: 'Hip-Hop/Rap', path: '133', subgenres: [] },
    ];

    function gEl(over = {}) {
        return makeEl({
            sourceId: 'src_qobuz', _filter: 'genres', _genres: QOBUZ_GENRES,
            _genre: null, ...over,
        });
    }

    beforeEach(() => {
        apiGetMock.mockReset();
        getQobuzGenresMock.mockReset();
        getHraGenresMock.mockReset();
    });

    it('offers the genres while none is chosen', () => {
        expect(gEl()._genrePills).toEqual([['112', 'Pop/Rock'], ['133', 'Hip-Hop/Rap']]);
    });

    it('offers the genre as "All", then its sub-genres', () => {
        expect(gEl({ _genre: '112' })._genrePills).toEqual([
            ['112', 'All'], ['117', 'Pop'], ['118', 'Rock'],
        ]);
    });

    it('stays on the genre of the chosen sub-genre', () => {
        expect(gEl({ _genre: '118' })._topGenre.title).toBe('Pop/Rock');
    });

    it('finds the genre of a name that carries a slash', () => {
        // The regression this guards: the strip used to find the parent by splitting
        // the path on '/', which looks up "Pop" for a genre actually called "Pop/Rock"
        // and finds nothing — an empty strip. Four of the thirteen are like this.
        expect(gEl({ _genre: '112' })._topGenre.title).toBe('Pop/Rock');
        expect(gEl({ _genre: '112' })._genrePills.length).toBe(3);
    });

    it('titles the grid with the genre and its sub-genre, never with the raw path', () => {
        expect(gEl({ _genre: '118' })._sectionLabel).toBe('Pop/Rock · Rock');
        expect(gEl({ _genre: '112' })._sectionLabel).toBe('Pop/Rock');
        // The path is a numeric id here — printing it would read as "112 · 118".
        expect(gEl({ _genre: '118' })._sectionLabel).not.toContain('118');
    });

    it('keeps the list of genres when the chosen one has nothing under it', () => {
        // It used to collapse to a single inert "All" — a strip of one button that goes
        // back to where it already is. The list keeps the next genre one tap away.
        expect(gEl({ _genre: '133' })._genrePills).toEqual([
            ['112', 'Pop/Rock'], ['133', 'Hip-Hop/Rap'],
        ]);
    });

    it('asks the Qobuz genre endpoint with the opaque path', async () => {
        apiGetMock.mockResolvedValue([]);
        await gEl({ _genre: '117' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/qobuz-genre?');
        expect(url).toContain('genre=117');
    });

    it('asks for nothing until a genre is picked', async () => {
        expect(await gEl()._fetchPage(0)).toEqual([]);
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('fetches the Qobuz tree, not the HRA one', async () => {
        getQobuzGenresMock.mockResolvedValue(QOBUZ_GENRES);
        const el = gEl({ _genres: [] });
        await el._loadGenres();
        expect(getQobuzGenresMock).toHaveBeenCalled();
        expect(getHraGenresMock).not.toHaveBeenCalled();
        expect(el._genres).toEqual(QOBUZ_GENRES);
    });

    it('does not fill the strip when the source changed while the tree was in flight', async () => {
        // One property holds whichever source's genres are up, so a slow answer must
        // not drop Qobuz's thirteen into an HRA strip.
        let resolve;
        getQobuzGenresMock.mockReturnValue(new Promise((r) => { resolve = r; }));
        const el = gEl({ _genres: [] });
        const pending = el._loadGenres();
        el.sourceId = 'src_highresaudio';
        resolve(QOBUZ_GENRES);
        await pending;
        expect(el._genres).toEqual([]);
    });
});

describe('ag-library-browse — Tidal', () => {
    const SHELVES = [
        { title: 'exclusive', label: 'Exclusif' },
        { title: 'new', label: 'Nouveautés' },
        { title: 'top', label: 'Top 20' },
    ];
    const MOODS = [
        { title: 'concentrate', label: 'Concentration' },
        { title: 'relax', label: 'Détente' },
    ];
    const GENRES = [
        { title: 'Bandes originales', path: 'Film', subgenres: [] },
        { title: 'Hip Hop / Rap', path: 'Hiphop', subgenres: [] },
    ];

    function tEl(over = {}) {
        return makeEl({
            sourceId: 'src_tidal', _tidalShelves: SHELVES, _tidalMoods: MOODS,
            _genres: GENRES, _genre: null, _category: '', _mood: '',
            _playlistEdges: { overflows: false, attach() {}, measure() {} },
            ...over,
        });
    }

    beforeEach(() => {
        apiGetMock.mockReset();
        getTidalShelvesMock.mockReset();
        getTidalGenresMock.mockReset();
        getTidalMoodsMock.mockReset();
        // The other two sources' loaders share `_loadGenres`, so their call counts are
        // what proves this source asked its own.
        getQobuzGenresMock.mockReset();
        getHraGenresMock.mockReset();
    });

    it('offers six shelves, not five flat pills', () => {
        // Two of the five it had were dead: the core found their content by matching
        // words in Tidal's own headings, and Tidal had renamed them.
        expect(tEl()._pills.map(([, label]) => label)).toEqual(
            ['Favorites', 'Shelves', 'Playlists', 'Genres', 'Moods', 'Explore'],
        );
    });

    it('has no Purchases pill — AG reads no Tidal purchases', () => {
        expect(tEl()._pills.map(([f]) => f)).not.toContain('purchases');
    });

    it('reads a shelf through the one list route, naming which list', async () => {
        apiGetMock.mockResolvedValue([]);
        await tEl({ _filter: 'shelves', _category: 'exclusive' })._fetchPage(0);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/tidal-list?');
        expect(url).toContain('kind=shelves');
        expect(url).toContain('path=exclusive');
    });

    it('reads a genre and a mood through that same route', async () => {
        apiGetMock.mockResolvedValue([]);
        await tEl({ _filter: 'genres', _genre: 'Hiphop' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).toContain('kind=genres&path=Hiphop');
        apiGetMock.mockClear();
        await tEl({ _filter: 'moods', _mood: 'relax' })._fetchPage(0);
        expect(apiGetMock.mock.calls[0][0]).toContain('kind=moods&path=relax');
    });

    it('asks for nothing until an entry is chosen', async () => {
        for (const f of ['shelves', 'genres', 'moods']) {
            expect(await tEl({ _filter: f })._fetchPage(0)).toEqual([]);
        }
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('routes the three playlist surfaces to their own endpoints', async () => {
        apiGetMock.mockResolvedValue([]);
        const ask = async (kind) => {
            apiGetMock.mockClear();
            await tEl({ _filter: 'playlists', _playlistKind: kind })._fetchPage(0);
            return apiGetMock.mock.calls[0][0];
        };
        expect(await ask('mine')).toContain('/library/tidal-playlists?');
        expect(await ask('charts')).toContain('/library/tidal-charts?');
        expect(await ask('editorial')).toContain('/library/tidal-editorial?');
    });

    it('puts the charts in the playlist strip, not on the bar', () => {
        // They are a third shelf of playlists beside the editors' and the account's,
        // which is what they are; the bar stays five pills long.
        const strip = text(tEl({ _filter: 'playlists' })._renderPlaylistKinds());
        expect(strip).toContain('Editorial');
        expect(strip).toContain('Mine');
        expect(strip).toContain('Charts');
        expect(tEl()._pills.map(([f]) => f)).not.toContain('charts');
    });

    it('shares the shelf strip with Qobuz rather than growing one of its own', () => {
        expect(tEl({ _filter: 'shelves' })._shelfPills).toEqual([
            ['exclusive', 'Exclusif'], ['new', 'Nouveautés'], ['top', 'Top 20'],
        ]);
    });

    it('keeps the moods on their own state, not on the shelves', () => {
        // Two pills of the SAME source: a shared choice would carry a shelf key into
        // the moods on a tap.
        const el = tEl({ _filter: 'shelves', _category: 'new' });
        el._load = vi.fn();          // _setEntry reloads; the real one wants a live host
        el._setEntry('_mood', 'relax');
        expect(el._category).toBe('new');
        expect(el._mood).toBe('relax');
    });

    it('names the grid after the chosen entry on every strip', () => {
        expect(tEl({ _filter: 'shelves', _category: 'top' })._sectionLabel).toBe('Top 20');
        expect(tEl({ _filter: 'moods', _mood: 'relax' })._sectionLabel).toBe('Détente');
        expect(tEl({ _filter: 'genres', _genre: 'Film' })._sectionLabel)
            .toBe('Bandes originales');
    });

    it('actually renders its genre strip', () => {
        // It did not: `_hasGenreShelf` listed HRA and Qobuz only, so the tree loaded,
        // the grid said "Choose a genre", and the strip that IS the choice never
        // appeared. Found on screen; the pill and fetch assertions all passed.
        const strip = text(tEl({
            _filter: 'genres',
            _genreEdges: { overflows: false, attach() {}, measure() {} },
        })._renderGenres());
        expect(strip).toContain('Bandes originales');
        expect(strip).toContain('Hip Hop / Rap');
    });

    it('drills nowhere in the genres — Tidal publishes no sub-genre', () => {
        // Every Tidal genre is childless, so the strip stays the list with the chosen
        // one marked, and offers no way back out of a level it never entered.
        const el = tEl({
            _filter: 'genres', _genre: 'Film',
            _genreEdges: { overflows: false, attach() {}, measure() {} },
        });
        expect(el._genrePills).toEqual([
            ['Film', 'Bandes originales'], ['Hiphop', 'Hip Hop / Rap'],
        ]);
        expect(text(el._renderGenres())).not.toContain('← Genres');
    });

    it('fetches the Tidal tree, not another service’s', async () => {
        getTidalGenresMock.mockResolvedValue(GENRES);
        const el = tEl({ _genres: [] });
        await el._loadGenres();
        expect(getTidalGenresMock).toHaveBeenCalled();
        expect(getQobuzGenresMock).not.toHaveBeenCalled();
        expect(getHraGenresMock).not.toHaveBeenCalled();
    });

    it('does not fill a strip when the source changed while it was in flight', async () => {
        let resolve;
        getTidalShelvesMock.mockReturnValue(new Promise((r) => { resolve = r; }));
        const el = tEl({ _tidalShelves: [] });
        const pending = el._loadTidalShelves();
        el.sourceId = 'src_qobuz';
        resolve(SHELVES);
        await pending;
        expect(el._tidalShelves).toEqual([]);
    });

    it('opens on the first entry when a strip lands', async () => {
        getTidalMoodsMock.mockResolvedValue(MOODS);
        const el = tEl({ _filter: 'moods', _tidalMoods: [] });
        el._load = vi.fn();
        await el._loadTidalMoods();
        expect(el._mood).toBe('concentrate');
        expect(el._load).toHaveBeenCalled();
    });
});

describe('ag-library-browse — Tidal Explore', () => {
    const ENTRIES = [
        { title: 'pages/genre_jazz', label: 'Jazz' },
        { title: 'pages/record_labels', label: 'Record Labels' },
        { title: 'pages/hires', label: 'HiRes' },
    ];
    const HIRES = {
        title: 'HiRes', links: [],
        sections: [
            { title: 'pages/data/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', label: 'Headphone Classics' },
            { title: 'pages/data/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', label: 'Classic Albums' },
        ],
    };
    const LABELS = {
        title: 'Record Labels', sections: [],
        links: [{ title: 'pages/m_def_jam_40', label: 'Def Jam' }],
    };

    function xEl(over = {}) {
        return makeEl({
            sourceId: 'src_tidal', _filter: 'explore', _explore: ENTRIES,
            _page: null, _pageEntry: '', _pageLinks: [], _section: '',
            _entryEdges: { overflows: false, attach() {}, measure() {} },
            _shelfEdges: { overflows: false, attach() {}, measure() {} },
            ...over,
        });
    }

    beforeEach(() => { apiGetMock.mockReset(); getTidalExploreMock.mockReset();
                       getTidalPageMock.mockReset(); });

    it('shows the entries while none is open', () => {
        expect(xEl()._explorePills.map(([, l]) => l)).toEqual(
            ['Jazz', 'Record Labels', 'HiRes'],
        );
    });

    it('drills a page of links in place, with a way back', () => {
        // Record Labels leads to 52 more pages; that is navigation, not a grid.
        const el = xEl({ _pageLinks: LABELS.links, _pageEntry: '', _page: LABELS });
        expect(el._explorePills).toEqual([['pages/m_def_jam_40', 'Def Jam']]);
        expect(text(el._renderExplore())).toContain('← Explore');
    });

    it('offers no way back from a strip that was never replaced', () => {
        // Seen on screen: a page of sections still shows the tree's entries with one
        // active, so a back button emptied the grid and changed nothing visible.
        const el = xEl({ _pageEntry: 'pages/hires', _page: HIRES });
        expect(el._showsPageLinks).toBe(false);
        expect(text(el._renderExplore())).not.toContain('← Explore');
    });

    it('shows a page of sections on the strip below, not in place', () => {
        const el = xEl({ _pageEntry: 'pages/hires', _page: HIRES });
        // The entries stay on the first strip: a page of sections leads nowhere.
        expect(el._explorePills.map(([, l]) => l)).toEqual(['Jazz', 'Record Labels', 'HiRes']);
        expect(text(el._renderSections())).toContain('Classic Albums');
    });

    it('has no section strip on a page that only leads on', () => {
        expect(xEl({ _pageLinks: LABELS.links, _page: LABELS })
            ._renderSections()).toBe(null);
    });

    it('pages the grid through the section key', async () => {
        apiGetMock.mockResolvedValue([]);
        await xEl({ _page: HIRES, _section: HIRES.sections[1].title })._fetchPage(50);
        const url = apiGetMock.mock.calls[0][0];
        expect(url).toContain('/library/tidal-section?');
        expect(url).toContain(encodeURIComponent(HIRES.sections[1].title));
        expect(url).toContain('offset=50');
    });

    it('asks for nothing until a section is chosen', async () => {
        expect(await xEl({ _pageLinks: LABELS.links, _page: LABELS })
            ._fetchPage(0)).toEqual([]);
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('names the grid with the page and the section', () => {
        const el = xEl({ _page: HIRES, _section: HIRES.sections[1].title });
        expect(el._sectionLabel).toBe('HiRes · Classic Albums');
    });

    it('keeps the level when a linked page is opened', () => {
        // Record Labels → Def Jam: Def Jam has sections and no links, and deriving the
        // strip from the open page snapped the reader back to the 42 root entries with
        // nothing active and no way back.
        const el = xEl({ _pageLinks: LABELS.links, _pageEntry: 'pages/m_def_jam_40',
                         _page: HIRES });
        expect(el._explorePills).toEqual([['pages/m_def_jam_40', 'Def Jam']]);
        expect(text(el._renderExplore())).toContain('← Explore');
    });

    it('queues a shelf of playlists as playlists, because the core says so', () => {
        // Tidal's *Exclusif* shelf is 281 playlists and no album. Taken for albums, a
        // card there queued a playlist id through the album route — 404 — and offered a
        // ★ that files it in the album favourites.
        const el = makeEl({
            sourceId: 'src_tidal', _filter: 'shelves', _category: 'exclusive',
            _tidalShelves: [{ title: 'exclusive', label: 'Exclusif', holds: 'playlists' }],
        });
        expect(el._showsPlaylists).toBe(true);
        expect(el._showsFavorites).toBe(false);
        expect(el._albumOpts({ id: 'uuid-1' }, 'play').itemType).toBe('playlist');
    });

    it('leaves a shelf of albums alone', () => {
        const el = makeEl({
            sourceId: 'src_tidal', _filter: 'shelves', _category: 'new',
            _tidalShelves: [{ title: 'new', label: 'Nouveautés', holds: 'albums' }],
        });
        expect(el._showsPlaylists).toBe(false);
        expect(el._showsFavorites).toBe(true);
    });

    it('reads the same statement on an Explore section', () => {
        const el = xEl({
            _page: { title: 'HiRes', links: [], sections: [
                { title: 'pages/data/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                  label: 'Headphone Classics', holds: 'playlists' }] },
            _section: 'pages/data/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        });
        expect(el._showsPlaylists).toBe(true);
        expect(el._albumOpts({ id: 'uuid-2' }, 'play').itemType).toBe('playlist');
    });
});

describe('ag-library-browse — opening a page of Tidal Explore', () => {
    // From the tap to the grid, through the real loader: what is on screen meanwhile, and
    // what an answer finds when the reader has not waited for it.
    const CUT = 'Tidal could not be reached';
    const HIRES = { title: 'HiRes', links: [], sections: [
        { title: 'pages/data/1', label: 'Headphone Classics', holds: 'albums' },
        { title: 'pages/data/2', label: 'Classic Albums', holds: 'albums' }] };
    const JAZZ = { title: 'Jazz', links: [], sections: [
        { title: 'pages/data/3', label: 'Blue Note', holds: 'albums' }] };
    const LABELS = { title: 'Record Labels', sections: [],
        links: [{ title: 'pages/m_def_jam_40', label: 'Def Jam' }] };

    /** @type {Array<{path: string, comes: Function, fails: Function}>} The pages asked for. */
    let asked;
    const settled = () => new Promise((done) => { setTimeout(done); });
    const edges = () => ({ overflows: false, attach() {}, measure() {} });
    const says = (el) => text(el.render()).match(
        /Error: [^<]*|Loading…|Choose a \w+|No albums found|Kind of Blue|Giant Steps/)?.[0];

    const explore = (over = {}) => makeEl({
        sourceId: 'src_tidal', _filter: 'explore', _error: null, _loading: false, _albums: [],
        _explore: [{ title: 'pages/hires', label: 'HiRes' },
            { title: 'pages/genre_jazz', label: 'Jazz' },
            { title: 'pages/record_labels', label: 'Record Labels' }],
        _page: null, _pageEntry: '', _pageLinks: [], _section: '', _category: '', _mood: '',
        _genre: null, _genres: [], _tidalShelves: [], _tidalMoods: [], _openedPlaylist: null,
        _edges: edges(), _genreEdges: edges(), _entryEdges: edges(), _shelfEdges: edges(),
        _playlistEdges: edges(), _detachObserver() {},
        _fav: { load() {}, has: () => false }, ...over,
    });

    beforeEach(async () => {
        const { loadWithState } = await import('../utils-lit.js');
        const real = await vi.importActual('../utils-lit.js');
        loadWithState.mockImplementation(real.loadWithState);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        asked = [];
        getTidalPageMock.mockReset().mockImplementation((path) => new Promise((resolve, reject) => {
            asked.push({ path, comes: resolve, fails: () => reject(new Error(CUT)) });
        }));
        apiGetMock.mockReset().mockImplementation(async (url) => [{ id: '1',
            title: url.includes('tidal-section') ? 'Kind of Blue' : 'Giant Steps' }]);
    });
    afterEach(async () => {
        (await import('../utils-lit.js')).loadWithState.mockReset();
        console.error.mockRestore();
    });

    it('says it is loading, then opens on the first section', async () => {
        const el = explore();
        el._openPage('pages/hires');
        expect(says(el)).toBe('Loading…');
        asked[0].comes(HIRES);
        await settled();
        expect([el._page, el._section]).toEqual([HIRES, 'pages/data/1']);
        expect(apiGetMock.mock.calls.at(-1)[0]).toContain(encodeURIComponent('pages/data/1'));
        expect(says(el)).toBe('Kind of Blue');
    });

    it('offers no section of the page before under the new one', async () => {
        const el = explore({ _page: HIRES, _pageEntry: 'pages/hires', _section: 'pages/data/2' });
        el._openPage('pages/genre_jazz');
        expect(el._renderSections()).toBe(null);
        asked[0].comes(JAZZ);
        await settled();
        expect(text(el._renderSections())).toContain('Blue Note');
    });

    it('puts the pages a page leads to on the strip, and asks for no albums', async () => {
        const el = explore();
        el._openPage('pages/record_labels');
        asked[0].comes(LABELS);
        await settled();
        expect(el._explorePills).toEqual([['pages/m_def_jam_40', 'Def Jam']]);
        expect([el._pageEntry, says(el)]).toEqual(['', 'Choose a page']);
        expect(apiGetMock).not.toHaveBeenCalled();
        expect(asked).toHaveLength(1);
    });

    it('says why a page did not open, and keeps the level it was reached from', async () => {
        const el = explore({ _pageLinks: LABELS.links, _page: LABELS });
        el._openPage('pages/m_def_jam_40');
        asked[0].fails();
        await settled();
        expect(says(el)).toBe(`Error: ${CUT}`);
        expect(el._explorePills).toEqual([['pages/m_def_jam_40', 'Def Jam']]);
    });

    it.each([
        ['a tap on it', (el) => el._openPage('pages/hires')],
        ['Refresh', (el) => el._load({ refresh: true })],
    ])('asks again on %s, and shows that it does', async (_name, again) => {
        const el = explore();
        el._openPage('pages/hires');
        asked[0].fails();
        await settled();
        again(el);
        expect(says(el)).toBe('Loading…');      // the reason of the first try stood there
        asked[1].comes(HIRES);
        await settled();
        expect(says(el)).toBe('Kind of Blue');
    });

    it('is not undone by a first try that fails once the second has opened it', async () => {
        const el = explore();
        el._openPage('pages/hires');
        el._openPage('pages/hires');
        asked[1].comes(HIRES);
        await settled();
        asked[0].fails();
        await settled();
        expect([el._page, says(el)]).toEqual([HIRES, 'Kind of Blue']);
    });

    it('drops a page that lands after another was tapped', async () => {
        const el = explore();
        el._openPage('pages/hires');
        el._openPage('pages/genre_jazz');
        asked[0].comes(HIRES);
        await settled();
        expect([el._page, says(el)]).toEqual([null, 'Loading…']);
        asked[1].comes(JAZZ);
        await settled();
        expect([el._page, el._section]).toEqual([JAZZ, 'pages/data/3']);
    });

    it.each(['comes', 'fails'])('leaves alone the shelf the reader moved to when it %s, and asks again when they are back', async (ends) => {
        // It blanked that grid; then, back on Explore, said "Choose a section" with none
        // offered, under the pill of a page nobody would ask for any more.
        const el = explore();
        el._openPage('pages/hires');
        el._setFilter('favorites');
        await settled();
        asked[0][ends](HIRES);
        await settled();
        expect([el._page, el._error, says(el)]).toEqual([null, null, 'Giant Steps']);

        el._setFilter('explore');
        expect(says(el)).toBe('Loading…');
        expect(asked.map((x) => x.path)).toEqual(['pages/hires', 'pages/hires']);
        asked[1].comes(HIRES);
        await settled();
        expect(says(el)).toBe('Kind of Blue');
    });

    it('goes back to the entries without asking the core for anything', async () => {
        const el = explore({ _page: HIRES, _pageEntry: 'pages/m_def_jam_40',
            _pageLinks: LABELS.links, _section: 'pages/data/1' });
        el._openPage('');
        await settled();
        expect(el._explorePills.map(([, label]) => label)).toEqual(['HiRes', 'Jazz', 'Record Labels']);
        expect([el._page, el._section, says(el)]).toEqual([null, '', 'Choose a page']);
        expect([asked, apiGetMock.mock.calls]).toEqual([[], []]);
    });

    it('reads again only the section of a page that is open', async () => {
        const el = explore({ _page: HIRES, _pageEntry: 'pages/hires', _section: 'pages/data/2' });
        await el._load({ refresh: true });
        expect(asked).toEqual([]);
        expect(apiGetMock.mock.calls.at(-1)[0]).toContain(encodeURIComponent('pages/data/2'));
    });
});

describe('ag-library-browse — a strip whose list does not come says why', () => {
    // With the box's internet out, these shelves stood on "Loading…", or on "Choose a
    // genre" with none offered: the strip is their only way in, and its failure was lost.
    const CUT = 'Tidal could not be reached: check the box\'s internet connection, then try again.';

    /** Have a list fail as the store hands it over: later, empty, the reason told apart. */
    const fails = (mock) => mock.mockReset().mockImplementation(async (...args) => {
        await null;
        args.at(-1).onFailure(new Error(CUT));
        return [];
    });

    const edges = () => ({ overflows: false, attach() {}, measure() {} });
    const strip = (sourceId, filter, over = {}) => makeEl({
        sourceId, _filter: filter, _error: null, _loading: false, _albums: [],
        _category: '', _label: '', _mood: '', _genre: null, _section: '', _page: null,
        _pageEntry: '', _pageLinks: [], _playlistKind: 'genre', _playlistGroup: '',
        _genres: [], _tidalShelves: [], _tidalMoods: [], _explore: [], _qobuzShelves: [],
        _hraCategories: [], _hraLabels: [], _hraPlaylistGroups: {}, _openedPlaylist: null,
        _edges: edges(), _genreEdges: edges(), _entryEdges: edges(), _shelfEdges: edges(),
        _playlistEdges: edges(), _detachObserver() {}, _fav: { load() {} }, ...over,
    });

    const STRIPS = [
        // the shelf, its source, what fills its strip, the list it asks for
        ['shelves', 'src_tidal', '_loadTidalShelves', getTidalShelvesMock],
        ['moods', 'src_tidal', '_loadTidalMoods', getTidalMoodsMock],
        ['explore', 'src_tidal', '_loadExplore', getTidalExploreMock],
        ['genres', 'src_tidal', '_loadGenres', getTidalGenresMock],
        ['genres', 'src_qobuz', '_loadGenres', getQobuzGenresMock],
        ['shelves', 'src_qobuz', '_loadQobuzShelves', getQobuzShelvesMock],
        ['genres', 'src_highresaudio', '_loadGenres', getHraGenresMock],
        ['categories', 'src_highresaudio', '_loadHraCategories', getHraCategoriesMock],
        ['labels', 'src_highresaudio', '_loadHraLabels', getHraLabelsMock],
        ['playlists', 'src_highresaudio', '_loadHraPlaylistGroups', getHraPlaylistGroupsMock],
    ];

    it.each(STRIPS)('%s of %s', async (filter, sourceId, load, mock) => {
        fails(mock);
        const el = strip(sourceId, filter);
        await el[load]('genre');
        const drawn = text(el.render());
        expect(drawn).toContain(`Error: ${CUT}`);
        expect(drawn).not.toContain('Loading…');
        expect(drawn).not.toContain('Choose a');
    });

    it.each(STRIPS)('%s of %s, but not to a reader who has left it', async (filter, sourceId, load, mock) => {
        fails(mock);
        for (const left of [{ _filter: 'favorites' }, { sourceId: 'src_mpd' }]) {
            const el = strip(sourceId, filter);
            const pending = el[load]('genre');
            Object.assign(el, left);
            await pending;
            expect(el._error).toBe(null);
        }
    });

    it('not to a reader on another of the shelf\'s own strips', async () => {
        // HRA's playlists hold two: by genre, by theme.
        fails(getHraPlaylistGroupsMock);
        const el = strip('src_highresaudio', 'playlists');
        const pending = el._loadHraPlaylistGroups('genre');
        el._playlistKind = 'theme';
        await pending;
        expect(el._error).toBe(null);
    });

    it('not over a grid that does not wait for it', async () => {
        // Qobuz's editorial playlists show a genre strip too, above a grid of their own.
        fails(getQobuzGenresMock);
        const el = strip('src_qobuz', 'playlists', { _playlistKind: 'editorial' });
        await el._loadGenres();
        expect(el._error).toBe(null);
    });

    it('from the tap to the reason, then from Refresh to the shelf', async () => {
        const { loadWithState } = await import('../utils-lit.js');
        const real = await vi.importActual('../utils-lit.js');
        loadWithState.mockImplementation(real.loadWithState);
        const settled = () => new Promise((done) => { setTimeout(done); });
        try {
            fails(getTidalShelvesMock);
            const el = strip('src_tidal', 'favorites');
            el._setFilter('shelves');
            await settled();
            expect(text(el.render())).toContain(`Error: ${CUT}`);

            getTidalShelvesMock.mockReset().mockResolvedValue(
                [{ title: 'new', label: 'Nouveautés', holds: 'albums' }]);
            apiGetMock.mockReset().mockResolvedValue([{ id: '1', title: 'Kind of Blue' }]);
            await el._load();       // what Refresh runs
            await settled();
            expect(el._error).toBe(null);
            expect(el._category).toBe('new');
            expect(el._albums).toHaveLength(1);
        } finally {
            loadWithState.mockReset();
        }
    });
});

describe('ag-library-browse — every source with a Genres pill renders its strip', () => {
    // The gap this closes: three sources offer Genres, and whether the strip appears was
    // decided by one getter listing them by hand. One was missing and no test noticed,
    // because they all asserted the strip's CONTENTS and never its presence.
    const GENRES = [{ title: 'Jazz', path: 'Jazz', subgenres: [] }];
    const edges = () => ({ overflows: false, attach() {}, measure() {} });

    for (const sourceId of ['src_highresaudio', 'src_qobuz', 'src_tidal']) {
        it(sourceId, () => {
            const el = makeEl({
                sourceId, _filter: 'genres', _genres: GENRES, _genre: null,
                _genreEdges: edges(),
            });
            expect(el._hasGenreShelf).toBe(true);
            expect(text(el._renderGenres())).toContain('Jazz');
        });
    }

    it('and a source without one renders nothing', () => {
        const el = makeEl({ sourceId: 'src_mpd', _filter: 'genres', _genres: GENRES,
                            _genreEdges: edges() });
        expect(el._hasGenreShelf).toBe(false);
        expect(el._renderGenres()).toBe(null);
    });
});

describe('ag-library-browse — "Add to playlist" on an album', () => {
    beforeEach(() => requestPlaylistAddMock.mockReset());

    const card = (el, album) => text(el._renderAlbumCard(album));

    it('is offered on a HIGHRESAUDIO album card', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'favorites', _fav: { has: () => false } });
        expect(card(el, { id: 'alb1', title: 'Ritornare' })).toContain('<ag-library-playlist-btn');
    });

    it('is not offered on a playlist card — a playlist is not an album', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'playlists', _fav: { has: () => false } });
        // The card carries the "open" button instead, the one playlist button it has.
        expect(card(el, { id: 'editorial:1', title: 'Montreux' })).not.toContain('@playlist-add');
    });

    it('is not offered on a purchase, which HIGHRESAUDIO files elsewhere', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'vault', _fav: { has: () => false } });
        expect(card(el, { id: 'vault:alb1_tx', title: 'Sampler' })).not.toContain('<ag-library-playlist-btn');
    });

    it('is not offered on a source whose playlists the core cannot write', () => {
        const el = makeEl({ sourceId: 'src_tidal', _filter: 'favorites', _fav: { has: () => false } });
        expect(card(el, { id: '123', title: 'Kind of Blue' })).not.toContain('<ag-library-playlist-btn');
    });

    it('is offered on a Qobuz album', () => {
        const el = makeEl({ sourceId: 'src_qobuz', _filter: 'favorites', _fav: { has: () => false } });
        expect(card(el, { id: 'a6w83poc2ia4a', title: 'Kind of Blue' })).toContain('<ag-library-playlist-btn');
    });

    it('asks the picker for the album, with what it shows', () => {
        const el = makeEl({ sourceId: 'src_highresaudio', _filter: 'favorites' });
        el._albumToPlaylist({ id: 'alb1', title: 'Ritornare', artist: 'Enzo Favata', cover_token: 'url:x' });
        expect(requestPlaylistAddMock).toHaveBeenCalledWith({
            sourceId: 'src_highresaudio', itemType: 'album', itemId: 'alb1',
            title: 'Ritornare', subtitle: 'Enzo Favata', coverToken: 'url:x',
        });
    });

    it('marks the list row of an album, and not of a playlist', () => {
        const albums = makeEl({ sourceId: 'src_highresaudio', _filter: 'favorites' });
        const playlists = makeEl({ sourceId: 'src_highresaudio', _filter: 'playlists' });
        const row = (el, album) => text(el._renderListRow(album));
        expect(row(albums, { id: 'alb1', title: 'Ritornare' })).toContain('?playlistable=true');
        expect(row(playlists, { id: 'editorial:1', title: 'Montreux' })).toContain('?playlistable=false');
    });
});

describe('ag-library-browse — a playlist\'s page', () => {
    const card = (el, album) => text(el._renderAlbumCard(album));
    const row = (el, album) => text(el._renderListRow(album));
    const hra = (overrides = {}) => makeEl({
        sourceId: 'src_highresaudio', _filter: 'playlists', _playlistKind: 'mine',
        _fav: { has: () => false }, ...overrides,
    });

    it('offers "open" on a HIGHRESAUDIO playlist card, the account\'s and the service\'s', () => {
        expect(card(hra(), { id: 'mine:5549', title: 'Audiogravity test' }))
            .toContain('@playlist-open');
        expect(card(hra({ _playlistKind: 'editorial' }), { id: 'editorial:791', title: 'Songs' }))
            .toContain('@playlist-open');
    });

    it('keeps the tap on the card itself for playing it', () => {
        const el = hra();
        el._playAlbum = vi.fn();
        const tpl = el._renderAlbumCard({ id: 'mine:5549', title: 'Audiogravity test' });
        // The card's own click handler is the first value of its template.
        tpl.values[0]();
        expect(el._playAlbum).toHaveBeenCalledWith({ id: 'mine:5549', title: 'Audiogravity test' });
    });

    it('offers no "open" on an album, nor on a source AG cannot open playlists of', () => {
        expect(card(hra({ _filter: 'favorites' }), { id: 'alb1', title: 'Ritornare' }))
            .not.toContain('@playlist-open');
        expect(card(makeEl({ sourceId: 'src_tidal', _filter: 'playlists', _fav: { has: () => false } }),
            { id: 'uuid-1', title: 'Tidal picks' })).not.toContain('@playlist-open');
    });

    it('offers "open" on a Qobuz playlist, the account\'s or Qobuz\'s', () => {
        const qobuz = makeEl({ sourceId: 'src_qobuz', _filter: 'playlists', _fav: { has: () => false } });
        expect(card(qobuz, { id: '123', title: 'Qobuz picks' })).toContain('@playlist-open');
        expect(card(qobuz, { id: 'mine:37381361', title: 'Paris' })).toContain('@playlist-open');
    });

    it('marks a playlist\'s list row as openable, and an album\'s not', () => {
        expect(row(hra(), { id: 'mine:5549', title: 'Audiogravity test' })).toContain('?openable=true');
        expect(row(hra({ _filter: 'favorites' }), { id: 'alb1', title: 'Ritornare' }))
            .toContain('?openable=false');
    });

    it('opens the page with the grid\'s heading as its way back', () => {
        const el = hra();
        el.updateComplete = Promise.resolve();
        el.querySelectorAll = () => [];
        const playlist = { id: 'mine:5549', title: 'Audiogravity test' };
        el._openPlaylist(playlist);
        expect(el._openedPlaylist).toEqual({ playlist, wide: false, backLabel: 'My playlists' });
    });

    it('opens an editorial selection with its banner artwork', () => {
        const el = hra({ _playlistKind: 'editorial', _playlistCategory: 'Recommended' });
        el.updateComplete = Promise.resolve();
        el.querySelectorAll = () => [];
        el._openPlaylist({ id: 'editorial:791', title: 'Songs for Audiophiles' });
        expect(el._openedPlaylist.wide).toBe(true);
        expect(el._openedPlaylist.backLabel).toBe('Recommended');
    });

    it('goes back to the grid where the reader left it — its scroll and its strips', async () => {
        const scroller = { scrollTop: 640 };
        const strip = { dataset: { strip: 'filters' }, scrollLeft: 212 };
        const el = hra();
        el.updateComplete = Promise.resolve();
        el.querySelectorAll = () => [strip];
        // The container that scrolls, found once when the page opens (.main-content in
        // the app) — and aimed at again on the way back, whatever the page did to it.
        Object.defineProperty(el, '_scroller', { get: () => scroller });
        el._openPlaylist({ id: 'mine:5549', title: 'Audiogravity test' });
        await el.updateComplete;
        expect(scroller.scrollTop).toBe(0);         // the page starts at its top
        strip.scrollLeft = 0;                       // what a browser may do meanwhile
        el._closePlaylist();
        await el.updateComplete;
        expect(el._openedPlaylist).toBe(null);
        expect(scroller.scrollTop).toBe(640);
        expect(strip.scrollLeft).toBe(212);
    });

    it('rereads the account\'s playlists on the way back when they changed meanwhile', () => {
        const el = hra({ _openedPlaylist: { playlist: { id: 'mine:5549' } }, _gridScroll: { top: 5, strips: {} } });
        el._load = vi.fn();
        el._onPlaylistsChanged({ detail: { sourceId: 'src_highresaudio', playlistId: 'mine:5549' } });
        expect(el._load).not.toHaveBeenCalled();    // nobody sees the grid yet
        el._closePlaylist();
        expect(el._load).toHaveBeenCalledTimes(1);
        expect(el._ownPlaylistsStale).toBe(false);
    });

    it('rereads the account\'s playlists at once when their grid is on screen', () => {
        const el = hra({ _openedPlaylist: null });
        el._load = vi.fn();
        el._onPlaylistsChanged({ detail: { sourceId: 'src_highresaudio', playlistId: 'mine:1' } });
        expect(el._load).toHaveBeenCalledTimes(1);
    });

    it('ignores a change on another source, or while another grid is on screen', () => {
        const other = hra({ _openedPlaylist: null });
        other._load = vi.fn();
        other._onPlaylistsChanged({ detail: { sourceId: 'src_qobuz', playlistId: 'x' } });
        const editorial = hra({ _openedPlaylist: null, _playlistKind: 'editorial' });
        editorial._load = vi.fn();
        editorial._onPlaylistsChanged({ detail: { sourceId: 'src_highresaudio', playlistId: 'mine:1' } });
        expect(other._load).not.toHaveBeenCalled();
        expect(editorial._load).not.toHaveBeenCalled();
    });

    it('leads the account\'s own playlists with a "New playlist" tile that opens the dialog', () => {
        const el = hra({ _creatingPlaylist: false });
        const tpl = el._renderNewPlaylistTile();
        expect(text(tpl)).toContain('New playlist');
        tpl.values[0]();                            // the tile's click handler
        expect(el._creatingPlaylist).toBe(true);
        el._onPlaylistCreated();
        expect(el._creatingPlaylist).toBe(false);
    });

    it('keeps the "New playlist" dialog for the account\'s own playlists', () => {
        expect(text(hra()._renderCreateDialog())).toContain('<ag-playlist-details');
        expect(hra({ _playlistKind: 'editorial' })._renderCreateDialog()).toBe(null);
        expect(text(makeEl({ sourceId: 'src_qobuz', _filter: 'playlists', _playlistKind: 'mine' })
            ._renderCreateDialog())).toContain('<ag-playlist-details');
        expect(makeEl({ sourceId: 'src_tidal', _filter: 'playlists', _playlistKind: 'mine' })
            ._renderCreateDialog()).toBe(null);
    });

    it('shows the tile only over the account\'s own playlists, on a source that can make one', () => {
        expect(hra()._showsOwnPlaylists).toBe(true);
        expect(hra({ _playlistKind: 'editorial' })._showsOwnPlaylists).toBe(false);
        expect(hra({ _filter: 'favorites' })._showsOwnPlaylists).toBe(false);
        expect(hra({ artistId: 'Miles Davis' })._showsOwnPlaylists).toBe(false);
    });
});

describe('ag-library-browse — Refresh has MPD read the music folder first', () => {
    const RESCAN = '/library/rescan?source_id=src_mpd';

    beforeEach(() => {
        apiGetMock.mockReset();
        apiPostMock.mockReset();
        showToast.mockClear();
    });

    /** A browse on the local library whose reload is recorded rather than run. */
    const local = (overrides = {}) => {
        const order = [];
        const el = makeEl({
            sourceId: 'src_mpd', readsFolder: true, isConnected: true, _refreshing: false,
            _refreshToken: 0,
            _load: vi.fn(async () => { order.push('reload'); }),
            dispatchEvent: vi.fn(),
            ...overrides,
        });
        apiPostMock.mockImplementation(async (...args) => { order.push(['POST', ...args]); return { scanning: false }; });
        return { el, order };
    };

    it('asks MPD to read the folder, then reloads — the database stamp decides the walk', async () => {
        const { el, order } = local();
        await el.refresh();
        // No transport retry: a replayed POST could start a second full scan.
        expect(order).toEqual([['POST', RESCAN, {}, false], 'reload']);
        // The scan ended, so its stamp has moved if anything changed (review).
        expect(el._load).toHaveBeenCalledWith({ refresh: false });
        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('a refusal to keep the library is shown to the reader, the list left as it is', async () => {
        const { el } = local();
        showToast.mockClear();
        const refused = Object.assign(new Error('The music folder is empty or out of reach'), {
            status: 409, detail: 'The music folder is empty or out of reach — is the NAS switched on?',
        });
        apiPostMock.mockRejectedValue(refused);
        await el.refresh();
        expect(showToast).toHaveBeenCalledWith('warning', 'Library not refreshed', refused.detail);
        expect(showToast).toHaveBeenCalledTimes(1);   // no "refreshed" after the refusal
        expect(el._load).toHaveBeenCalledWith({ refresh: true });
        expect(el._refreshing).toBe(false);
    });

    it('other failures stay with the list, which shows MPD\'s own words', async () => {
        const { el } = local();
        showToast.mockClear();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        apiPostMock.mockRejectedValue(Object.assign(new Error('MPD is not running.'),
            { status: 503, detail: 'MPD is not running. Start it from the Services tab.' }));
        await el.refresh();
        warn.mockRestore();
        expect(showToast).not.toHaveBeenCalled();
        expect(el._load).toHaveBeenCalledWith({ refresh: true });
    });

    it('a scan that could not end gives the full rebuild, as before', async () => {
        const { el } = local();
        apiPostMock.mockResolvedValue({ scanning: true });
        apiGetMock.mockRejectedValue(new Error('503'));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await el.refresh();
        warn.mockRestore();
        expect(el._load).toHaveBeenCalledWith({ refresh: true });
        expect(showToast).not.toHaveBeenCalled();
    });

    describe('once the list is back, a toast says the scan is over (site issue #15)', () => {
        it.each([
            ['changed the library', true,
                ['success', 'Library refreshed', 'The list now shows what the music folder holds.']],
            ['found nothing new', false,
                ['info', 'Library up to date', 'The music folder has not changed since it was last read.']],
            ['cannot tell', null,
                ['success', 'Library refreshed', 'The music folder was read again.']],
            // A core from before the field: the same words as "cannot tell".
            ['says nothing of it', undefined,
                ['success', 'Library refreshed', 'The music folder was read again.']],
        ])('the core %s', async (_case, changed, toast) => {
            const { el, order } = local();
            apiPostMock.mockImplementation(async (...args) => {
                order.push(['POST', ...args]);
                return changed === undefined ? { scanning: false } : { scanning: false, changed };
            });
            showToast.mockImplementation(() => { order.push('toast'); });
            await el.refresh();
            expect(showToast.mock.calls).toEqual([toast]);
            // After the reload: the message speaks of the list on screen.
            expect(order).toEqual([['POST', RESCAN, {}, false], 'reload', 'toast']);
            showToast.mockImplementation(() => {});
        });

        it('a scan the GET sees end speaks with the GET\'s answer', async () => {
            const { el } = local();
            apiPostMock.mockResolvedValue({ scanning: true, changed: null });
            apiGetMock.mockResolvedValueOnce({ scanning: true, changed: null })
                .mockResolvedValueOnce({ scanning: false, changed: false });
            await el.refresh();
            expect(showToast.mock.calls).toEqual([
                ['info', 'Library up to date', 'The music folder has not changed since it was last read.']]);
        });

        it('says nothing when the reload fails: the list shows why', async () => {
            const { el } = local({
                _load: vi.fn(async () => { el._error = 'MPD is not running.'; }),
            });
            apiPostMock.mockResolvedValue({ scanning: false, changed: true });
            await el.refresh();
            expect(showToast).not.toHaveBeenCalled();
            expect(el._refreshing).toBe(false);
        });

        it('says nothing for a source with no folder to read', async () => {
            const { el } = local({ sourceId: 'src_qobuz', readsFolder: false });
            await el.refresh();
            expect(showToast).not.toHaveBeenCalled();
        });

        it('says nothing once the page is left mid-scan', async () => {
            const { el } = local();
            apiPostMock.mockResolvedValue({ scanning: true });
            // "Still scanning" twice only, so a loop that ignored the page ends (and fails
            // the count below) instead of hanging the run.
            let asked = 0;
            apiGetMock.mockImplementation(async () => {
                el.isConnected = false;
                return { scanning: ++asked < 2 };
            });
            await el.refresh();
            expect(apiGetMock).toHaveBeenCalledTimes(1);
            expect(showToast).not.toHaveBeenCalled();
            expect(el._load).toHaveBeenCalledWith({ refresh: true });
        });

        it('says nothing either once the page is left during the first wait (review)', async () => {
            const { el } = local();
            // An artist's page, left while the POST still waited for the scan (40 s at
            // most): its answer then says the scan is over, and no GET follows.
            apiPostMock.mockImplementation(async () => {
                el.isConnected = false;
                return { scanning: false, changed: true };
            });
            await el.refresh();
            expect(apiGetMock).not.toHaveBeenCalled();
            expect(showToast).not.toHaveBeenCalled();
            expect(el._refreshing).toBe(false);
        });
    });

    it('while the scan runs, waits with GET and never starts a second one', async () => {
        const { el, order } = local();
        // A second POST is refused rather than answered "still scanning": a loop that
        // re-posted would otherwise never end, and the test would hang instead of fail.
        apiPostMock.mockResolvedValueOnce({ scanning: true }).mockRejectedValue(new Error('second POST'));
        apiGetMock.mockResolvedValueOnce({ scanning: true }).mockResolvedValueOnce({ scanning: false });
        await el.refresh();
        expect(apiPostMock).toHaveBeenCalledTimes(1);
        expect(apiGetMock.mock.calls).toEqual([[RESCAN], [RESCAN]]);
        expect(order).toEqual(['reload']);   // the reload came after both waits
        expect(el._load).toHaveBeenCalledWith({ refresh: false });
    });

    it('a streaming source reloads without asking for a scan', async () => {
        const { el } = local({ sourceId: 'src_qobuz', readsFolder: false });
        await el.refresh();
        expect(apiPostMock).not.toHaveBeenCalled();
        expect(el._load).toHaveBeenCalledWith({ refresh: true });
    });

    it('a second press while one runs is ignored', async () => {
        const { el } = local();
        let finish;
        apiPostMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        const first = el.refresh();
        await el.refresh();
        expect(apiPostMock).toHaveBeenCalledTimes(1);
        finish({ scanning: false });
        await first;
        expect(el._load).toHaveBeenCalledTimes(1);
    });

    it('says when it starts and when it ends, even when the scan fails', async () => {
        const { el } = local();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        apiPostMock.mockRejectedValue(new Error('MPD is not running.'));
        await el.refresh();
        expect(warn).toHaveBeenCalled();
        // The reload still runs: it is what shows the reader why (MPD stopped).
        expect(el._load).toHaveBeenCalledWith({ refresh: true });
        const told = el.dispatchEvent.mock.calls.map(([e]) => [e.type, e.detail.refreshing]);
        expect(told).toEqual([['lib-refreshing', true], ['lib-refreshing', false]]);
        expect(el._refreshing).toBe(false);
        warn.mockRestore();
    });

    it('stops waiting, and reloads nothing, once the reader moves to another source', async () => {
        const { el } = local();
        apiPostMock.mockResolvedValue({ scanning: true });
        // "Still scanning" three times only, so a loop that ignored the switch ends
        // (and fails the count below) instead of hanging the run.
        let asked = 0;
        apiGetMock.mockImplementation(async () => {
            el.sourceId = 'src_qobuz';
            el._abandonRefresh();          // what the switch runs (see the next case)
            return { scanning: ++asked < 3 };
        });
        await el.refresh();
        expect(apiGetMock).toHaveBeenCalledTimes(1);
        expect(el._load).not.toHaveBeenCalled();   // the switch loaded the new source itself
        expect(showToast).not.toHaveBeenCalled();
    });

    it('a source switch frees the new source at once, before the old request returns', async () => {
        const { el } = local();
        let answer;
        apiPostMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        const pending = el.refresh();
        expect(el._refreshing).toBe(true);

        // The real reset a switch runs, on the stubs it needs.
        const edges = { overflows: false, attach() {}, measure() {} };
        Object.assign(el, {
            sourceId: 'src_qobuz', readsFolder: false,
            _edges: edges, _genreEdges: edges, _playlistEdges: edges,
            _shelfEdges: edges, _entryEdges: edges,
            _syncObserver: vi.fn(), querySelector: () => null,
        });
        el.updated(new Map([['sourceId', 'src_mpd']]));
        expect(el._refreshing).toBe(false);
        const told = el.dispatchEvent.mock.calls.map(([e]) => e.detail.refreshing);
        expect(told).toEqual([true, false]);
        await Promise.resolve();   // the switch's own load, queued as a microtask

        // The new source's own Refresh is not refused.
        apiPostMock.mockClear();
        el._load.mockClear();
        await el.refresh();
        expect(el._load).toHaveBeenCalledWith({ refresh: true });

        // The old request coming back changes nothing — and says nothing.
        answer({ scanning: false, changed: true });
        await pending;
        expect(el._load).toHaveBeenCalledTimes(1);
        expect(el._refreshing).toBe(false);
        expect(showToast).not.toHaveBeenCalled();
    });

    it('gives up waiting after ten minutes, reloads, and stops turning', async () => {
        const { el } = local();
        apiPostMock.mockResolvedValue({ scanning: true });
        // A scan that "never ends" — for five answers, so a loop that lost its bound
        // fails the count below rather than hanging the run.
        let asked = 0;
        apiGetMock.mockImplementation(async () => ({ scanning: ++asked < 6 }));
        let now = 0;
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 4 * 60 * 1000));
        try {
            await el.refresh();
        } finally {
            clock.mockRestore();
        }
        expect(apiGetMock.mock.calls.length).toBeLessThanOrEqual(3);
        expect(el._load).toHaveBeenCalledWith({ refresh: true });
        expect(el._refreshing).toBe(false);
        expect(showToast).not.toHaveBeenCalled();
    });

    it('the section title\'s Refresh says when it is at work', () => {
        const link = (refreshing) => {
            const el = local({ _refreshing: refreshing }).el;
            // The strips' overflow markers, which the whole render reads.
            const edges = { overflows: false, attach() {}, measure() {} };
            Object.assign(el, {
                _albums: [], _loading: false, _error: null, _filter: 'all',
                _edges: edges, _genreEdges: edges, _playlistEdges: edges,
                _shelfEdges: edges, _entryEdges: edges,
                _fav: { has: () => false }, _dialogs: { attach() {} },
            });
            return text(el.render());
        };
        expect(link(false)).toContain('>Refresh</span>');
        expect(link(true)).toContain('>Refreshing…</span>');
    });

    it('the section title\'s Refresh goes through refresh(), not a bare reload', () => {
        const el = local().el;
        const edges = { overflows: false, attach() {}, measure() {} };
        Object.assign(el, {
            _albums: [], _loading: false, _error: null, _filter: 'all',
            _edges: edges, _genreEdges: edges, _playlistEdges: edges,
            _shelfEdges: edges, _entryEdges: edges,
            _fav: { has: () => false }, _dialogs: { attach() {} },
            refresh: vi.fn(),
        });
        /** The handler bound just before the link's own markup. */
        const handler = (node) => {
            if (Array.isArray(node)) return node.map(handler).find(Boolean);
            if (!node || typeof node !== 'object' || !node.strings) return undefined;
            const i = node.strings.findIndex(s => s.includes('class="lib-sh-more" @click='));
            if (i !== -1) return node.values[i];
            return (node.values ?? []).map(handler).find(Boolean);
        };
        const onClick = handler(el.render());
        expect(onClick).toBeTypeOf('function');
        onClick();
        expect(el.refresh).toHaveBeenCalledTimes(1);
        expect(el._load).not.toHaveBeenCalled();
    });
});

describe('ag-library-browse — the next page, as the reader nears the end', () => {
    // The observer moved to InfiniteScrollController, shared with the media server
    // browser; the grid keeps its two entry points and hands them on.
    const withScroll = (over = {}) => {
        const scroll = { sync: vi.fn(), detach: vi.fn() };
        return { el: makeEl({ _scroll: scroll, ...over }), scroll };
    };

    it('watches its sentinel while more albums remain', () => {
        const { el, scroll } = withScroll({ _hasMore: true });
        el._syncObserver();
        expect(scroll.sync).toHaveBeenCalledWith(true);
    });

    it('stops watching once the grid holds every album', () => {
        const { el, scroll } = withScroll({ _hasMore: false });
        el._syncObserver();
        expect(scroll.sync).toHaveBeenCalledWith(false);
    });

    it('lets go of it on a reload', () => {
        const { el, scroll } = withScroll();
        el._detachObserver();
        expect(scroll.detach).toHaveBeenCalledTimes(1);
    });
});

describe('ag-library-browse — _loadMore tells whether a page landed', () => {
    // InfiniteScrollController looks at the end again only after a page that landed:
    // a grid whose page left the sentinel in reach (a tall screen) used to stop there.
    const PAGE = 50;
    const albums = (n, from = 0) => Array.from({ length: n }, (_, k) => ({ id: `a${from + k}`, title: `A${from + k}` }));

    it('answers true when the next page is appended', async () => {
        const el = makeEl({ _hasMore: true, _offset: PAGE, _albums: albums(PAGE), _loadingMore: false });
        el._fetchPage = vi.fn(async () => albums(PAGE, PAGE));
        expect(await el._loadMore()).toBe(true);
        expect(el._albums).toHaveLength(2 * PAGE);
    });

    it('answers false for a page that a reload made stale, and keeps it out', async () => {
        const el = makeEl({ _hasMore: true, _offset: PAGE, _albums: albums(PAGE), _loadingMore: false });
        el._fetchPage = vi.fn(async () => { el._loadToken += 1; return albums(PAGE, PAGE); });
        expect(await el._loadMore()).toBe(false);
        expect(el._albums).toHaveLength(PAGE);
    });

    it('answers false when the page failed, so nothing asks again in a loop', async () => {
        const el = makeEl({ _hasMore: true, _offset: PAGE, _albums: albums(PAGE), _loadingMore: false });
        el._fetchPage = vi.fn(async () => { throw new Error('gone'); });
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(await el._loadMore()).toBe(false);
        quiet.mockRestore();
    });

    it('answers false with nothing left to load', async () => {
        const el = makeEl({ _hasMore: false, _loadingMore: false });
        el._fetchPage = vi.fn();
        expect(await el._loadMore()).toBe(false);
        expect(el._fetchPage).not.toHaveBeenCalled();
    });
});

describe('ag-library-browse — where a shelf ends', () => {
    // HIGHRESAUDIO → Categories → Recently Added stopped at 249 albums of 46,415: its
    // fifth page held 49 albums where 50 were asked (seen in Chromium, 2026-12-25).
    const PAGE = 50;
    const album = (n) => ({ id: `a${n}`, title: `A${n}` });
    const edges = () => ({ overflows: false, attach() {}, measure() {} });

    /**
     * A grid over a service that pages by rank and drops the ranks it will not serve.
     * @param {string} sourceId
     * @param {number} held - How many albums the service counts.
     * @param {number[]} [missing] - The ranks it leaves out of their page.
     */
    const shelf = (sourceId, held, missing = []) => {
        const el = makeEl({
            sourceId, zoneId: 'z-box', _filter: 'favorites', _error: null, _loading: false, _loadingMore: false,
            _albums: [], _offset: 0, _hasMore: false, _genres: [], _openedPlaylist: null,
            _edges: edges(), _genreEdges: edges(), _entryEdges: edges(), _shelfEdges: edges(),
            _playlistEdges: edges(), _detachObserver() {},
            _fav: { load() {}, has: () => false },
        });
        el.asked = [];
        el._fetchPage = vi.fn(async (offset) => {
            el.asked.push(offset);
            const ranks = Array.from({ length: PAGE }, (_, k) => offset + k);
            return ranks.filter((r) => r < held && !missing.includes(r)).map(album);
        });
        return el;
    };
    /** Load the first page, then the next ones for as long as the grid has more. */
    const readAll = async (el, most = 20) => {
        await el._load();
        while (el._hasMore && el.asked.length < most) await el._loadMore();
        return el._albums.map((a) => a.id);
    };

    beforeEach(async () => {
        getHraConnectionMock.mockResolvedValue({ connected: true, has_subscription: true });
        const { loadWithState } = await import('../utils-lit.js');
        loadWithState.mockImplementation(async (_host, fn) => fn());
    });
    afterEach(async () => {
        (await import('../utils-lit.js')).loadWithState.mockReset();
    });

    it.each(['src_highresaudio', 'src_qobuz', 'src_tidal', 'src_mono-sgen'])(
        '%s: a page short of an album does not end the shelf', async (source) => {
            const el = shelf(source, 312, [230]);
            const ids = await readAll(el);
            expect(ids).toHaveLength(311);
            expect(ids.at(-1)).toBe('a311');
            expect(el.asked).toEqual([0, 50, 100, 150, 200, 250, 300, 350]);
        });

    it('nor does a first page short of one', async () => {
        const el = shelf('src_highresaudio', 120, [3, 4]);
        expect(await readAll(el)).toHaveLength(118);
        expect(el.asked).toEqual([0, 50, 100, 150]);
    });

    it('an empty shelf is asked for once', async () => {
        const el = shelf('src_qobuz', 0);
        expect(await readAll(el)).toEqual([]);
        expect(el.asked).toEqual([0]);
    });

    it('an album handed again by the next page is shown once', async () => {
        // The shelf took two albums at its head between the two pages.
        const el = shelf('src_highresaudio', 100);
        const served = el._fetchPage;
        el._fetchPage = (offset) => served(offset < PAGE ? offset : offset - 2);
        await el._load();
        await el._loadMore();
        expect(el._albums.map((a) => a.id)).toEqual(Array.from({ length: 98 }, (_, n) => `a${n}`));
    });

    it('a page of nothing but albums already shown does not end the shelf', async () => {
        // Sixty new releases came out once two pages were read: the third holds albums of
        // those two again, and nothing else. The rest of the shelf was lost.
        const el = shelf('src_highresaudio', 300);
        const served = el._fetchPage;
        el._fetchPage = (offset) => served(offset < 2 * PAGE ? offset : offset - 60);
        const ids = await readAll(el);
        expect(ids).toEqual(Array.from({ length: 300 }, (_, n) => `a${n}`));
    });

    it('a service that answers the same page for ever is not asked for ever', async () => {
        const el = shelf('src_tidal', 30);
        el._fetchPage = vi.fn(async () => Array.from({ length: 30 }, (_, n) => album(n)));
        await el._load();
        for (let i = 0; i < 20; i += 1) await el._loadMore();
        expect(el._hasMore).toBe(false);
        expect(el._albums).toHaveLength(30);
        expect(el._fetchPage).toHaveBeenCalledTimes(5);
    });

    it('only pages in a row count: a shelf that keeps moving is read to its end', async () => {
        // Three pages of albums already shown before each one that brings some.
        const el = shelf('src_highresaudio', 0);
        el._fetchPage = vi.fn(async (offset) => {
            el.asked.push(offset);
            const n = offset / PAGE;
            const from = n % 4 ? 0 : (n / 4) * PAGE;
            return n > 12 ? [] : Array.from({ length: PAGE }, (_, k) => album(from + k));
        });
        expect(await readAll(el)).toEqual(Array.from({ length: 4 * PAGE }, (_, n) => `a${n}`));
    });

    it('a shelf loaded again is counted from its start', async () => {
        const el = shelf('src_tidal', 30);
        el._fetchPage = vi.fn(async () => Array.from({ length: 30 }, (_, n) => album(n)));
        for (let turn = 0; turn < 6; turn += 1) {
            await el._load();
            await el._loadMore();
            expect(el._hasMore).toBe(true);
        }
    });

    it('the box\'s own library: a short page is the end, and nothing past it is asked', async () => {
        const el = shelf('src_mpd', 70);
        expect(await readAll(el)).toHaveLength(70);
        expect(el.asked).toEqual([0, 50]);
    });

    it('the box\'s own albums are all kept, two of one name included', async () => {
        const el = shelf('src_mpd', 60);
        el._fetchPage = vi.fn(async () => [{ id: 'Greatest Hits' }, { id: 'Greatest Hits' }]);
        await el._load();
        expect(el._albums).toHaveLength(2);
        el._hasMore = true;
        await el._loadMore();
        expect(el._albums).toHaveLength(4);
    });

    it('a page that fails can be asked for again, where it was', async () => {
        const el = shelf('src_highresaudio', 120);
        const served = el._fetchPage;
        await el._load();
        el._fetchPage = async () => { throw new Error('HTTP 503'); };
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(await el._loadMore()).toBe(false);
        quiet.mockRestore();
        el._fetchPage = served;
        expect([el._hasMore, el._offset]).toEqual([true, 50]);
        while (el._hasMore) await el._loadMore();
        expect(el._albums).toHaveLength(120);
    });

    it('says "Loading…" for a page to come, not for the check that nothing follows', async () => {
        const full = shelf('src_qobuz', 80);
        await full._load();
        full._loadingMore = true;
        expect(text(full.render())).toContain('Loading…');

        const short = shelf('src_qobuz', 12);
        await short._load();
        short._loadingMore = true;                      // the page that will come empty
        expect(short._hasMore).toBe(true);
        expect(text(short.render())).not.toContain('Loading…');
        expect(text(short.render())).toContain('lib-browse-sentinel');
    });
});

describe('ag-library-browse — Roon goes through a zone', () => {
    // Seen on the box Roon Server: "ERROR: ZONE_ID REQUIRED FOR ROON" in the grid, and
    // picking a zone in the sources afterwards reloaded nothing.
    const stubbed = (over = {}) => {
        const el = makeEl({ sourceId: 'src_mono-sgen', zoneId: 'z-box', _albums: [], ...over });
        el._syncObserver = () => {};
        el._detachObserver = () => {};
        el._abandonRefresh = () => {};
        for (const k of ['_edges', '_genreEdges', '_playlistEdges', '_shelfEdges', '_entryEdges']) {
            el[k] = { attach() {}, measure() {} };
        }
        el.querySelector = () => null;
        return el;
    };

    beforeEach(() => apiGetMock.mockReset().mockResolvedValue([]));

    it('names the album it plays or adds: its id dies when Roon opens the list again', () => {
        const album = { id: '57:5', title: 'Fantaisie militaire', artist: 'Alain Bashung' };
        for (const action of ['play', 'add']) {
            expect(stubbed()._albumOpts(album, action)).toMatchObject({
                itemId: '57:5', itemTitle: album.title, artistId: album.artist, hierarchy: 'browse', action });
        }
        // Elsewhere the id says it all, and the core refuses a title past 512 characters.
        expect(stubbed({ sourceId: 'src_qobuz' })._albumOpts(album, 'play')).not.toHaveProperty('itemTitle');
    });

    it('another zone is asked for the albums the one before did not give', async () => {
        const el = stubbed();
        el._load = vi.fn();

        el.updated(new Map([['zoneId', 'z-salon']]));
        await Promise.resolve();

        expect(el._load).toHaveBeenCalledTimes(1);
    });

    it('albums listed stay, and the reader among them: they are the same through every zone', async () => {
        // The zone may have been chosen on another screen, while this one was being read.
        const listed = [{ id: '57:0' }, { id: '57:1' }];
        const el = stubbed({ _albums: listed, _offset: 50, _hasMore: true, _filter: 'all' });
        el._load = vi.fn();

        el.updated(new Map([['zoneId', 'z-salon']]));
        await Promise.resolve();

        expect(el._load).not.toHaveBeenCalled();
        expect([el._albums, el._offset, el._hasMore]).toEqual([listed, 50, true]);
        expect(el._albumOpts(listed[0], 'play')).toMatchObject({ zoneId: 'z-box' });
        await el._loadMore();
        expect(apiGetMock.mock.calls.map(([url]) => url)).toEqual([
            expect.stringMatching(/offset=50.*zone_id=z-box/)]);
    });

    it('a zone change on another source reloads nothing', async () => {
        const el = stubbed({ sourceId: 'src_qobuz' });
        el._load = vi.fn();

        el.updated(new Map([['zoneId', 'z-salon']]));
        await Promise.resolve();

        expect(el._load).not.toHaveBeenCalled();
    });

    it('a source and its zone arriving together load once', async () => {
        const el = stubbed();
        el._load = vi.fn();

        el.updated(new Map([['sourceId', 'src_mpd'], ['zoneId', '']]));
        await Promise.resolve();

        expect(el._load).toHaveBeenCalledTimes(1);
    });

    it('without a zone nothing is asked, and the grid is emptied', async () => {
        const { loadWithState } = await import('../utils-lit.js');
        loadWithState.mockClear();
        const el = stubbed({ zoneId: '', _albums: [{ id: 'a' }], _offset: 1, _hasMore: true });

        await el._load();

        expect(loadWithState).not.toHaveBeenCalled();
        expect(apiGetMock).not.toHaveBeenCalled();
        expect(el._albums).toEqual([]);
        expect(el._hasMore).toBe(false);
    });

    it('with a zone the albums are asked through it', async () => {
        const { loadWithState } = await import('../utils-lit.js');
        loadWithState.mockImplementationOnce(async (_host, fn) => fn());
        const el = stubbed();

        await el._load();

        expect(apiGetMock.mock.calls[0][0]).toContain('zone_id=z-box');
    });

    it('a page still out for the zone left is dropped when it answers', async () => {
        const { loadWithState } = await import('../utils-lit.js');
        let answer;
        apiGetMock.mockReturnValueOnce(new Promise((res) => { answer = res; }));
        loadWithState.mockImplementationOnce(async (_host, fn) => fn());
        const el = stubbed();
        const first = el._load();
        el.zoneId = '';
        await el._load();

        answer([{ id: 'from-salon' }]);
        await first;

        expect(el._albums).toEqual([]);
    });

    it('the grid says to pick a zone, rather than showing the refusal', () => {
        const el = stubbed({ zoneId: '', _albums: [], _error: 'zone_id required for Roon',
                             _filter: 'all', _genres: [], _openedPlaylist: null });

        const drawn = text(el.render());

        expect(drawn).toContain('Select a Roon zone first');
        expect(drawn).not.toContain('Error:');
    });

    it('with a zone the grid draws as before', () => {
        const el = stubbed({ _albums: [], _error: null, _loading: true,
                             _filter: 'all', _genres: [], _openedPlaylist: null });

        const drawn = text(el.render());

        expect(drawn).not.toContain('Select a Roon zone first');
        expect(drawn).toContain('Loading…');
    });
});
