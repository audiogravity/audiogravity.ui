/**
 * @module AgLibraryBrowse
 * @description Library browse home view. Shows albums with infinite-scroll pagination.
 * Loads the first PAGE_SIZE albums on mount, then fetches subsequent pages as the user
 * scrolls toward the bottom (IntersectionObserver on a sentinel element).
 *
 * For streaming sources, displays category pills that each fetch from a different
 * backend endpoint — a fixed set for Qobuz and Tidal, and for HIGHRESAUDIO the shop
 * categories as the service publishes them. The bar scrolls sideways when the pills
 * outgrow it, and fades the edge that still hides some (ScrollEdgesController).
 *
 * @element ag-library-browse
 *
 * @attr {string} source-id  - Active library source ID (e.g. 'src_mpd', 'src_roon')
 * @attr {string} zone-id    - Roon zone ID (required for Roon sources)
 *
 * A playlist that can be opened (`canOpenPlaylist`) carries an "open" button: its page
 * (ag-playlist-page) is then drawn in the grid's place, the grid kept underneath as it
 * was, so going back finds the same shelf at the same scroll. A tap on the card itself
 * still plays it. The grid of the account's own playlists leads with a "New playlist"
 * tile, and reads itself again after any change to them (PLAYLISTS_CHANGED_EVENT).
 *
 * @fires lib-open-album  - Bubbles. detail: { album } — user tapped an album
 * @fires lib-queue-album - Bubbles. detail: { albumId, artistId, action } — play or add
 * @fires lib-open-np     - Bubbles. No detail — navigate to Now Playing after play
 */
import { LitElement, html, nothing } from 'lit';
import { apiGet, apiPost } from '../../api.js';
import { showToast } from '../../ui-helpers.js';
import { coverUrl, loadWithState, svgIcon } from '../utils-lit.js';
import {
    getHraCategories, getHraGenres, getHraLabels, getHraPlaylistGroups,
    getHraConnection, hasSubscription,
    getQobuzShelves, getQobuzGenres, getQobuzPlaylistTags,
    getTidalShelves, getTidalGenres, getTidalMoods, getTidalExplore, getTidalPage,
} from '../../library-store.js';
import {
    PLAYLISTS_CHANGED_EVENT, queueItem, queueWithFeedback, playWithFeedback,
} from '../../library-api.js';
import { FavoritesController } from '../../core/FavoritesController.js';
import { ScrollEdgesController } from '../../core/ScrollEdgesController.js';
import { InfiniteScrollController } from '../../core/InfiniteScrollController.js';
import { keepInView, scrollParent } from '../../core/keep-in-view.js';
import { BodyPortalController } from '../../core/BodyPortalController.js';
import { iconBack, iconChevronRight, iconPlus } from '../../ag-icons.js';
import '../atoms/ag-library-cover.js';
import '../atoms/ag-library-add-btn.js';
import '../atoms/ag-library-fav-btn.js';
import '../atoms/ag-library-playlist-btn.js';
import '../molecules/ag-library-list-row.js';
import '../molecules/ag-playlist-details.js';
import '../molecules/ag-playlist-page.js';
import { requestPlaylistAdd } from '../molecules/ag-playlist-picker.js';
import {
    ROON_IDS, ROON_ZONE_NEEDED, canAddToPlaylist, canCreatePlaylist, canOpenPlaylist, needsRoonZone,
} from '../library-constants.js';

const PAGE_SIZE = 50;
/** Pages in a row holding only albums already shown before a list is taken to be over. */
const REPEATED_PAGES_MAX = 4;

// Longest a Refresh waits for MPD to finish reading the music folder before it reloads
// the list as it stands and stops turning. A scan that never ends (a NAS share that
// hangs) must not keep the control busy for as long as the page is open (review). The
// same ~10 min cap as the library-change indicator (ag-library-scan-indicator MAX_POLLS);
// the scan itself carries on in MPD.
const RESCAN_MAX_WAIT_MS = 10 * 60 * 1000;

// Local-library pills map to a server-side `sort`, not to client-side juggling.
// Pagination is server-side — 50 albums a page — so anything the client sorts orders a
// window, not the library. 'Recent' was worse than redundant: it sliced the first 50
// alphabetically and labelled them recent.
//
// MPD only. Roon browses its own library through its own paged API, so the core never
// holds the full list and cannot order it; there is no add-date either. Offering these
// pills there gave three buttons that could not work — which is the defect being fixed,
// reproduced on another source.
const MPD_PILLS    = [['all', 'All'], ['recent', 'Recent'], ['az', 'A–Z']];
/** Local-library pill → the `sort` the core applies over the whole library before paging. */
const MPD_SORT     = { all: 'title', az: 'title', recent: 'added' };
// Two filter values shared by both streaming catalogues. HIGHRESAUDIO and Qobuz each
// put a Genres and a Playlists pill on their own bar, and the two arrange themselves
// through the same strip and the same state — so the pills carry the same value, and
// the places that do not care which source is up read these rather than either
// source's own constant. Writing `HRA_GENRES_PILL[0]` in a branch Qobuz also takes
// would be true and misleading at once.
const GENRES_FILTER = 'genres';
const PLAYLISTS_FILTER = 'playlists';
/**
 * The playlist tree a source publishes itself, as opposed to the account's own — one
 * key on all three streaming sources, and the tree a playlist browse opens on. HRA's
 * and Qobuz's are the ones narrowed by a strip below, and drawn as banners.
 */
const PLAYLIST_EDITORIAL = 'editorial';
// Qobuz, laid out the way HIGHRESAUDIO is: five shelves, each opening a strip of its
// own. Four pills used to sit here, two of which were single hard-coded shelves out of
// the nine the catalogue holds — the same defect the HRA menu had before it was
// restructured, and the same remedy.
const QOBUZ_FAVORITES_PILL = ['favorites', 'Favorites'];
// The albums the account bought. Beside Favorites, ahead of the ways of arranging the
// catalogue, because both are the listener's own — the position HRA's Vault holds.
// Unlike the Vault it needs no id marker: a bought Qobuz album plays like any other.
const QOBUZ_PURCHASES_PILL = ['purchases', 'Purchases'];
// The nine shelves of the catalogue, fetched rather than written here: the core holds
// the closed list (six of the fifteen types Qobuz accepts are empty, duplicated or
// unnameable), and a second copy in the interface would drift from it.
const QOBUZ_SHELVES_PILL = ['shelves', 'Shelves'];
const QOBUZ_PLAYLISTS_PILL = [PLAYLISTS_FILTER, 'Playlists'];
const QOBUZ_GENRES_PILL = [GENRES_FILTER, 'Genres'];
// Qobuz keeps two playlist trees, as HRA does — the selections it publishes and the
// account's own. It has no third: `editor-picks` and `last-created` answer the same
// playlists, so offering both would be one shelf under two names.
const QOBUZ_PLAYLIST_KINDS = [
    [PLAYLIST_EDITORIAL, 'Editorial', 'Editorial playlists'],
    ['mine', 'Mine', 'My playlists'],
];
// Tidal, laid out like the other two: five shelves, each opening a strip of its own.
// Five flat pills used to sit here — and two of them were dead, because the core found
// their content by matching words in Tidal's own headings and Tidal had renamed them.
const TIDAL_FAVORITES_PILL = ['favorites', 'Favorites'];
// The catalogue's shelves, fetched: the core drops the ones that hold nothing, which it
// settles by asking rather than by trusting Tidal's flags.
const TIDAL_SHELVES_PILL = ['shelves', 'Shelves'];
const TIDAL_PLAYLISTS_PILL = [PLAYLISTS_FILTER, 'Playlists'];
const TIDAL_GENRES_PILL = [GENRES_FILTER, 'Genres'];
// Moods hold playlists and never albums — the shelf HIGHRESAUDIO has and Qobuz could
// not offer, since Qobuz publishes nothing of the kind.
const TIDAL_MOODS_PILL = ['moods', 'Moods'];
// Tidal's own navigation, the tree its app calls Explore: 42 entries — its genres,
// its moods and activities, its decades, HiRes, the Top and New pages. It is the one
// shelf with a THIRD strip under it, because its pages carry sections rather than a
// grid: a page leads on (Record Labels leads to 52 more) or it holds lists of its own.
const TIDAL_EXPLORE_PILL = ['explore', 'Explore'];
// Tidal's three playlist surfaces, in one strip rather than three pills: its editors'
// selections, the account's own, and its charts. Charts are here and not on the bar
// because that is what they are — a third shelf of playlists, beside the other two.
// Third entry: the grid's heading, for the reason HRA's has one.
const TIDAL_PLAYLIST_KINDS = [
    [PLAYLIST_EDITORIAL, 'Editorial', 'Editorial playlists'],
    ['mine', 'Mine', 'My playlists'],
    ['charts', 'Charts', 'Charts'],
];
// HIGHRESAUDIO publishes fourteen shop categories and the core lists them, so the
// pills are built from the answer rather than hard-coded. Three were hard-coded
// before — under names we had invented ('Discover' for High-Res Essentials,
// "Editor's Picks" for Editors Choice) — which showed three of the fourteen and
// renamed two of the three. HRA's own wording is what their listeners recognise.
const HRA_FAVORITES_PILL = ['favorites', 'Favorites'];
// Genres are HRA's second way of arranging the same catalogue — 26 of them, 186
// sub-genres. They do not belong on the shelf bar: that bar is HRA's shop in HRA's
// order, and 212 more buttons on the end of it would bury the fourteen shelves. The
// pill opens a second strip instead, which drills one level down in place.
const HRA_GENRES_PILL = [GENRES_FILTER, 'Genres'];
// HRA keeps two separate playlist trees — the selections it publishes, and the
// account's own — with independent id sequences. They share the second strip, the
// way the genres do, rather than doubling the shelf bar.
const HRA_PLAYLISTS_PILL = [PLAYLISTS_FILTER, 'Playlists'];
// Third entry: the shelf heading. It is NOT the pill label plus the word "playlists" —
// that reading gave "Mine playlists". A button and a heading are not the same sentence.
const HRA_PLAYLIST_KINDS = [
    [PLAYLIST_EDITORIAL, 'Editorial', 'Editorial playlists'],
    ['mine', 'Mine', 'My playlists'],
    ['genre', 'Genre', 'Playlists by genre'],
    ['theme', 'Theme', 'Playlists by theme'],
];
// The last two are not trees of their own: they are HRA's own groupings OF the
// editorial tree, so they ask for `editorial` and name the grouping beside it. Kept in
// the same strip because that is what they are to a reader — a fourth way into the same
// selections, beside the account's own.
const HRA_PLAYLIST_GROUP_KINDS = new Set(['genre', 'theme']);
// The albums the account bought — HRA's VirtualVault, a second tree beside the
// streaming catalogue with its own routes. It sits with Favorites, ahead of the two
// ways of arranging the catalogue: both are the listener's own. And it is the ONLY
// pill an account without a subscription gets: HRA still signs such an account in,
// and answers NO SUBSCRIPTION to everything but its purchases — so a bar that
// offered Favorites or a shelf would offer buttons that fail.
const HRA_VAULT_PILL = ['vault', 'Vault'];
// The shelves HRA files its editorial selections on — its own `category` field,
// filtered server-side. Hard-coded rather than fetched: HRA publishes no endpoint
// listing them, and the four are documented (three at §5.4 of their spec, `Moods`
// measured live on 2026-08-28). Leading with "All" is what makes them a filter and
// not a partition: fourteen selections carry no category at all — measured by
// walking the whole tree, and they are titles like *Mr. Slowhand — Eric Clapton*,
// not rubbish. Any shelf HRA adds later still appears under All until it is listed
// here, and asking for an unknown one answers empty rather than failing.
// Qobuz's editorial tree gets the same strip, from the categories Qobuz lists itself.
/** The unnarrowed editorial tree, on both sources that narrow it. */
const PLAYLIST_ALL = '';
const PLAYLIST_ALL_PILL = [PLAYLIST_ALL, 'All'];
// Qobuz's genre strip sits right under its categories, so its "All" says what it widens.
const PLAYLIST_ALL_GENRES_PILL = [PLAYLIST_ALL, 'All genres'];
const HRA_PLAYLIST_CATEGORIES = [
    PLAYLIST_ALL_PILL,
    ['New Releases', 'New Releases'],
    ['Recommended', 'Recommended'],
    ['Popular', 'Popular'],
    ['Moods', 'Moods'],
];
// HIGHRESAUDIO's menu, as its publisher laid it out: seven shelves, each opening a
// strip of its own, instead of the eighteen pills that used to run in a single bar with
// the fourteen shop categories spilling off the end of it.
const HRA_CATEGORIES_PILL = ['categories', 'Categories'];
const HRA_CHARTS_PILL     = ['charts', 'Charts'];
const HRA_LABELS_PILL     = ['labels', 'Labels'];
// The order HIGHRESAUDIO asked for, for the entries they named. Everything they publish
// and did not name follows, in their own order: the shelf shows the catalogue as it is,
// it does not curate it. Keyed on the TITLE — the stable half of the pair, the one that
// already addresses the endpoint — not on the label, which is display text the core is
// free to re-word (four of these are German keys it relabels; a wording tweak there
// would silently send the category to the back of the strip and change where the shelf
// lands). Lothar wrote 'New Release', 'Recently Added'… — these are those six, by key.
const HRA_CATEGORY_ORDER = [
    'Neuheiten',                 // New Release
    'Neue Alben hinzugefügt',    // Recently Added
    'Top Alben',                 // Top Albums
    'Hörtipps',                  // Listening Tips
    'High-Res Essentials',
    'Editors Choice',
];
const HRA_LABEL_ORDER = ['2L', 'audite', 'ECM', 'Pentatone', 'Warner', 'Universal', 'Sony'];

/**
 * Order a listed shelf by a preferred sequence, keeping everything else behind it.
 *
 * @param {Array<{title: string, label: string}>} items - What the core listed.
 * @param {Array<string>} preferred - Titles to bring to the front, in that order.
 * @returns {Array<{title: string, label: string}>} A new array; nothing is dropped.
 */
function orderByTitle(items, preferred) {
    const rank = (it) => {
        const i = preferred.indexOf(it.title);
        return i === -1 ? preferred.length : i;
    };
    return [...items].sort((a, b) => rank(a) - rank(b));
}

/** Label of the pill that stands for a whole genre rather than one of its sub-genres. */
const HRA_WHOLE_GENRE_LABEL = 'All';
/** What a card or a row says to tell a playlist from an album, on every streaming source. */
const PLAYLIST_TAG = 'Playlist';


export class AgLibraryBrowse extends LitElement {
    static properties = {
        sourceId:     { type: String, attribute: 'source-id' },
        zoneId:       { type: String, attribute: 'zone-id' },
        // Artist drill-down: when set, the browse lists only this artist's albums
        // (via /library/albums?artist_id=…) with an "Albums by <name>" header.
        artistId:     { type: String, attribute: 'artist-id' },
        artistName:   { type: String, attribute: 'artist-name' },
        // The source's albums come from a music folder MPD indexes (the local library):
        // Refresh then has MPD read the folder before the list is reloaded.
        readsFolder:  { type: Boolean, attribute: 'reads-folder' },
        _refreshing:  { state: true },
        _albums:      { state: true },
        _hraCategories: { state: true },
        _qobuzShelves: { state: true },
        _qobuzPlaylistTags: { state: true },
        _tidalShelves: { state: true },
        _tidalMoods:  { state: true },
        _mood:        { state: true },
        _explore:     { state: true },
        _page:        { state: true },
        _pageEntry:   { state: true },
        _pageLinks:   { state: true },
        _section:     { state: true },
        _genres:      { state: true },
        _hraLabels:   { state: true },
        _hraPlaylistGroups: { state: true },
        _genre:       { state: true },
        _category:    { state: true },
        _label:       { state: true },
        _playlistKind: { state: true },
        _playlistCategory: { state: true },
        _playlistGenre: { state: true },
        _playlistGroup: { state: true },
        _hraSubscribed: { state: true },
        _filter:      { state: true },
        _loading:     { state: true },
        _loadingMore: { state: true },
        _hasMore:     { state: true },
        _error:       { state: true },
        _openedPlaylist:   { state: true },
        _creatingPlaylist: { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.sourceId     = '';
        this.zoneId       = '';
        this.artistId     = '';
        this.artistName   = '';
        this.readsFolder  = false;
        this._refreshing  = false;
        /** Which Refresh is current; a source switch abandons the one under way. */
        this._refreshToken = 0;
        this._albums      = [];
        /** @type {Array<{title: string, label: string}>} HRA shop categories, one pill each. */
        this._hraCategories = [];
        /** @type {Array<{title: string, label: string}>} Qobuz shelves, one pill each. */
        this._qobuzShelves = [];
        /** @type {Array<{title: string, label: string}>} Qobuz playlist categories, one pill each. */
        this._qobuzPlaylistTags = [];
        /** @type {Array<{title: string, label: string}>} Tidal shelves, one pill each. */
        this._tidalShelves = [];
        /** @type {Array<{title: string, label: string}>} Tidal moods, one pill each. */
        this._tidalMoods = [];
        /**
         * @type {string} Chosen Tidal mood (its addressing key); '' = none yet. Its own
         * state rather than `_category`: Shelves and Moods are two pills of the SAME
         * source, so a shared one would carry a shelf key into the moods on a tap.
         */
        this._mood = '';
        /** @type {Array<{title: string, label: string}>} Tidal's Explore entries. */
        this._explore = [];
        /**
         * @type {{title: string, links: Array<object>, sections: Array<object>}|null}
         * The Explore page on screen. Null while its strip is the list of entries.
         */
        this._page = null;
        /** @type {string} The page path the strip is standing on; '' = the root list. */
        this._pageEntry = '';
        /**
         * @type {Array<{title: string, label: string}>} The pages the Explore strip is
         * showing when it has been replaced — *Record Labels* puts its 52 here. Its own
         * state, and not read from `_page`: opening one of those 52 replaces `_page`
         * with a page that has no links, and deriving the strip from it snapped the
         * reader back to the root with nothing active and no way back.
         */
        this._pageLinks = [];
        /** @type {string} The chosen section's key, which the grid pages through. */
        this._section = '';
        /**
         * @type {Array<{title: string, path: string, subgenres: Array<object>}>} The genre
         * tree of whichever source is on screen. Both publish the same shape, so one strip
         * renders both; only where it is fetched from differs.
         */
        this._genres      = [];
        /**
         * @type {string|null} Selected genre path, null while the list itself is up. The
         * path is the source's own addressing key and is NEVER parsed here — HRA's reads
         * as `Jazz/Bebop`, Qobuz's is a bare numeric id.
         */
        this._genre       = null;
        /** @type {string} Which playlist tree is shown: 'editorial' or 'mine' on both sources. */
        this._playlistKind = PLAYLIST_EDITORIAL;
        /**
         * @type {string} What the editorial tree is narrowed to — an HRA shelf, or a
         * Qobuz category's title; '' = all.
         */
        this._playlistCategory = PLAYLIST_ALL;
        /**
         * @type {string} The genre Qobuz's editorial tree is narrowed to — a top-level
         * genre's path; '' = all. Its own state, not `_genre`: that one is the Genres
         * pill's, and a genre browsed there must not silently narrow the playlists.
         */
        this._playlistGenre = PLAYLIST_ALL;
        /** @type {Array<{title: string, label: string}>} HRA record labels, one pill each. */
        this._hraLabels   = [];
        /** @type {Record<string, Array<{title: string, label: string}>>} Playlist groupings. */
        this._hraPlaylistGroups = { genre: [], theme: [] };
        /** @type {string} Chosen shop category (its addressing title); '' = none yet. */
        this._category    = '';
        /** @type {string} Chosen record label (its title); '' = none yet. */
        this._label       = '';
        /** @type {string} Chosen playlist genre or theme (its title); '' = none yet. */
        this._playlistGroup = '';
        /**
         * @type {boolean} Whether the HRA account may stream the catalogue — always
         * `hasSubscription(...)` of the last connection read, so "unknown" is
         * already folded to true (the state every account had before the core
         * reported it) and every reader may treat this as a plain boolean.
         */
        this._hraSubscribed = true;
        this._fav         = new FavoritesController(this);   // streaming album ★ state
        this._edges       = new ScrollEdgesController(this); // filter-bar overflow markers
        this._genreEdges  = new ScrollEdgesController(this); // genre-strip overflow markers
        this._playlistEdges = new ScrollEdgesController(this); // playlist-strip markers
        this._shelfEdges  = new ScrollEdgesController(this); // shelf-strip markers
        this._entryEdges  = new ScrollEdgesController(this); // categories / labels strip
        this._filter      = 'all';
        this._loading     = false;
        this._loadingMore = false;
        this._hasMore     = false;
        this._error       = null;
        this._offset      = 0;
        /**
         * Whether the last page landed came short: most often the end of the list, which
         * the page asked for next only confirms — so nothing under the grid says "Loading…".
         */
        this._shortPage   = false;
        /** Pages landed in a row with nothing that was not already on screen (_addPage). */
        this._repeatedPages = 0;
        /** Generation counter: a page that resolves under an older token is dropped. */
        this._loadToken   = 0;
        /** The next page, asked for as the reader nears the end of the grid. */
        this._scroll      = new InfiniteScrollController(this, {
            selector: '#lib-browse-sentinel',
            onNearEnd: () => this._loadMore(),
        });
        /**
         * @type {{playlist: object, wide: boolean, backLabel: string}|null} The playlist
         * whose page is on screen, in the grid's place; null while the grid is.
         */
        this._openedPlaylist = null;
        /** @type {boolean} Whether the "New playlist" dialog is open. */
        this._creatingPlaylist = false;
        /**
         * Where the reader was when the page opened — the container that scrolls the
         * browse, its offset, and each strip's — so going back puts them there again.
         * The page is taller or shorter than the grid, and scrolls the same container.
         * @type {{scroller: Element|null, top: number, strips: Record<string, number>}|null}
         */
        this._gridScroll = null;
        /** The account's playlists changed while their page hid the grid: reread on return. */
        this._ownPlaylistsStale = false;
        /** One reference for the window listener, so it can be taken off again. */
        this._playlistsListener = (e) => this._onPlaylistsChanged(e);
        // The "New playlist" dialog lives on <body>: inside the library tab it would stay
        // under the top bar and the player bar (see BodyPortalController).
        this._dialogs = new BodyPortalController(this, () => this._renderCreateDialog());
    }

    /** @returns {boolean} Whether the active source is Qobuz. */
    get _isQobuz() { return this.sourceId === 'src_qobuz'; }

    /** @returns {boolean} Whether the active source is Tidal. */
    get _isTidal() { return this.sourceId === 'src_tidal'; }

    /** @returns {boolean} Whether the active source is HIGHRESAUDIO. */
    get _isHighresaudio() { return this.sourceId === 'src_highresaudio'; }

    /** @returns {boolean} Whether the active source is Roon (paged and ordered by Roon). */
    get _isRoon() { return ROON_IDS.has(this.sourceId); }

    /** @returns {boolean} Whether the active source is a streaming service (pills-driven). */
    get _isStreaming() { return this._isQobuz || this._isTidal || this._isHighresaudio; }

    /** @returns {boolean} Whether the HRA purchases are on screen. */
    get _isVault() { return this._isHighresaudio && this._filter === HRA_VAULT_PILL[0]; }

    /**
     * @returns {boolean} Whether the grid offers the ★. The star writes the item id to
     * the service's ALBUM favourites, so it may only be offered where the grid holds
     * albums. A purchase is not one — a Vault id is not a catalogue id, and an account
     * without a subscription is refused the favourites anyway. Nor is a playlist: the
     * star on a playlist card sent `editorial:42` to HRA's My Album, an id that route
     * has never heard of. Same conflation as the untagged card, same answer.
     */
    get _showsFavorites() {
        return this._isStreaming && !this._isVault && !this._showsPlaylists;
    }

    /**
     * @param {{id: string}} album - A grid entry.
     * @returns {boolean} Whether the entry is offered "Add to playlist". An album only:
     * a playlist card is not one, for the reason the ★ gives above. Which sources,
     * and which ids (never a purchase), is decided once in `canAddToPlaylist`.
     */
    _offersPlaylistAdd(album) {
        return !this._showsPlaylists && canAddToPlaylist(this.sourceId, album.id);
    }

    /**
     * Open the playlist picker for an album of the grid.
     * @param {{id: string, title: string, artist?: string, cover_token?: string}} album
     */
    _albumToPlaylist(album) {
        requestPlaylistAdd({
            sourceId: this.sourceId,
            itemType: 'album',
            itemId: album.id,
            title: album.title,
            subtitle: album.artist ?? '',
            coverToken: album.cover_token,
        });
    }

    /**
     * @param {{id: string}} entry - A grid entry.
     * @returns {boolean} Whether the entry is a playlist that has a page to open.
     */
    _offersPlaylistOpen(entry) {
        return this._showsPlaylists && canOpenPlaylist(this.sourceId, entry.id);
    }

    /**
     * @returns {boolean} Whether the grid on screen is the account's own playlists — the
     * one to lead with "New playlist" and to read again after a change. The same filter
     * value and the same kind on every streaming source.
     */
    get _showsOwnPlaylists() {
        return this._isStreaming && !this.artistId
            && this._filter === PLAYLISTS_FILTER && this._playlistKind === 'mine';
    }

    /**
     * @private The container that scrolls the browse — `.main-content`, several levels
     * up; the library's `.lib-scroll` only wraps it and grows with its content. Null
     * while nothing overflows.
     * @returns {Element|null}
     */
    get _scroller() { return scrollParent(this, 'y'); }

    /**
     * Open a playlist's page in the grid's place. The grid stays in the DOM, hidden, so
     * nothing of it is fetched or drawn again on the way back.
     * @param {{id: string, title: string, artist?: string, cover_token?: string}} playlist
     */
    _openPlaylist(playlist) {
        const strips = {};
        this.querySelectorAll('[data-strip]').forEach((el) => {
            strips[el.dataset.strip] = el.scrollLeft;
        });
        const scroller = this._scroller;
        this._gridScroll = { scroller, top: scroller?.scrollTop ?? 0, strips };
        this._openedPlaylist = {
            playlist,
            wide: this._bannerCovers,
            backLabel: this._sectionLabel,
        };
        this.updateComplete.then(() => { if (scroller) scroller.scrollTop = 0; });
    }

    /** Back from a playlist's page to the grid, where the reader left it. */
    _closePlaylist() {
        if (!this._openedPlaylist) return;
        this._openedPlaylist = null;
        if (this._ownPlaylistsStale) {
            // The list itself changed — a playlist renamed, deleted — so the old scroll
            // position points into a list that is being replaced.
            this._ownPlaylistsStale = false;
            this._gridScroll = null;
            this._load();
            return;
        }
        const saved = this._gridScroll;
        this._gridScroll = null;
        this.updateComplete.then(() => {
            if (!saved) return;
            this.querySelectorAll('[data-strip]').forEach((el) => {
                const left = saved.strips[el.dataset.strip];
                if (left !== undefined) el.scrollLeft = left;
            });
            if (saved.scroller) saved.scroller.scrollTop = saved.top;
        });
    }

    /**
     * @private Read the account's playlists again after a change to them, made here or
     * on another screen. While a page hides the grid, the read waits for the way back:
     * nobody sees the grid until then, and a page can make several changes in a row.
     * @param {CustomEvent<{sourceId: string}>} e
     */
    _onPlaylistsChanged(e) {
        if (e.detail?.sourceId !== this.sourceId || !this._showsOwnPlaylists) return;
        if (this._openedPlaylist) {
            this._ownPlaylistsStale = true;
            return;
        }
        this._load();
    }

    /**
     * @private The "New playlist" dialog created one: the grid is read again through the
     * change it announced; only the dialog is left to close.
     */
    _onPlaylistCreated() { this._creatingPlaylist = false; }

    connectedCallback() {
        super.connectedCallback();
        window.addEventListener(PLAYLISTS_CHANGED_EVENT, this._playlistsListener);
    }

    updated(changed) {
        // Reload on a source switch or when entering/leaving/changing artist mode — and
        // on another Roon zone while no album is listed: Roon's albums are asked through a
        // zone, and a grid refused for want of one stayed refused ("zone_id required for
        // Roon") whatever zone was picked afterwards. Listed, they are the same through every
        // zone (a real Roon, 2026-12-27): the grid keeps the reader's place — the zone may
        // have been chosen on another screen —, and what is asked next names the new one.
        const askedInVain = changed.has('zoneId') && this._isRoon && !this._albums.length;
        if ((changed.has('sourceId') || changed.has('artistId') || askedInVain) && this.sourceId) {
            // For HRA the landing pill depends on the account; the last known
            // subscription state decides here, and _load() re-decides once the
            // connection has answered — same expression both times, so the bar and
            // the filter cannot disagree for a frame.
            this._filter = !this._isStreaming ? 'all'
                : this._isHighresaudio ? this._hraLandingFilter : 'favorites';
            this._genre = null;
            // The tree itself, not only the choice in it: one property holds whichever
            // source's genres are on screen, so leaving it filled would show HRA's
            // twenty-six under Qobuz — and its length is what tells the strip it has
            // nothing to fetch.
            this._genres = [];
            this._category = '';
            this._label = '';
            this._mood = '';
            this._tidalShelves = [];
            this._tidalMoods = [];
            this._explore = [];
            this._page = null;
            this._pageEntry = '';
            this._pageLinks = [];
            this._section = '';
            this._playlistKind = PLAYLIST_EDITORIAL;
            this._playlistCategory = PLAYLIST_ALL;
            this._playlistGenre = PLAYLIST_ALL;
            this._playlistGroup = '';
            // A playlist's page belongs to the source it was opened on.
            this._openedPlaylist = null;
            this._creatingPlaylist = false;
            this._gridScroll = null;
            this._ownPlaylistsStale = false;
            this._abandonRefresh();
            Promise.resolve().then(() => this._load());
        }
        this._syncObserver();
        // Each strip is watched by its own controller; the wrapper it marks is the
        // strip's parent, so no second query is needed to find it.
        const watch = (ctrl, strip) => {
            const el = this.querySelector(`[data-strip="${strip}"]`);
            ctrl.attach(el, el?.parentElement ?? null);
        };
        watch(this._edges, 'filters');
        watch(this._genreEdges, 'genres');
        watch(this._playlistEdges, 'playlists');
        watch(this._shelfEdges, 'shelves');
        watch(this._entryEdges, 'entries');
        // Only when the pills themselves can have changed. Measuring on every update
        // would read the strip's geometry right after a DOM mutation — a forced layout
        // per appended album page, and per ★ toggled anywhere in the app.
        // `_hraSubscribed` too: the bar itself jumps between one pill (Vault) and seven
        // when the subscription state is learned, and the old code only healed that by
        // accident — the categories arriving used to re-measure it. Without this, a
        // non-subscribed read followed by a subscribed one left the bar overflowing
        // with its markers still saying it did not (review).
        if (changed.has('sourceId') || changed.has('artistId') || changed.has('_hraSubscribed')) {
            this._edges.measure();
        }
        // `_playlistKind` too: the genre slot also holds Qobuz's playlist genres, which
        // appear when Editorial is chosen with no other change.
        if (changed.has('_genres') || changed.has('_genre') || changed.has('_filter')
            || changed.has('_playlistKind')) {
            this._genreEdges.measure();
        }
        // The entries strip is filled asynchronously, and it holds the fourteen pills
        // that used to overflow the filter bar — so it is the one that most needs its
        // markers remeasured once its list lands.
        if (changed.has('_hraCategories') || changed.has('_hraLabels')
            || changed.has('_qobuzShelves') || changed.has('_tidalShelves')
            || changed.has('_tidalMoods') || changed.has('_filter')) {
            this._entryEdges.measure();
        }
        if (changed.has('_hraPlaylistGroups') || changed.has('_playlistKind')
            || changed.has('_qobuzPlaylistTags')
            || changed.has('_page') || changed.has('_section')) {
            this._shelfEdges.measure();
        }
        if (changed.has('_explore') || changed.has('_pageEntry')
            || changed.has('_pageLinks')) {
            this._entryEdges.measure();
        }
    }

    /**
     * @private What a strip's list is asked with, for one that does not come to say why.
     *
     * The strip is the only way into its shelf: without its list there is nothing to
     * choose, and the shelf stayed on "Loading…", or on "Choose a genre" with none
     * offered, for as long as the service was out of reach. The reason is shown where the
     * grid shows its own, unless the reader has moved on; Refresh asks again.
     *
     * @param {string} filter - The shelf that waits for the list.
     * @param {() => boolean} [waits] - Says so more closely, on a shelf of several strips.
     * @returns {{onFailure: (e: Error) => void}}
     */
    _orSayWhy(filter, waits = () => true) {
        const source = this.sourceId;
        return {
            onFailure: (e) => {
                if (this.sourceId === source && this._filter === filter && waits()) {
                    this._error = e.message;
                }
            },
        };
    }

    /**
     * @private Fill the genre tree of the source on screen; a failure leaves the strip
     * empty and retryable. Which source it came from is checked again on arrival, not
     * only when it was asked for: the two trees are different lists and a slow answer
     * must not fill the strip of the source the reader moved to.
     */
    async _loadGenres() {
        const source = this.sourceId;
        const orSayWhy = this._orSayWhy(GENRES_FILTER);
        const genres = await (this._isQobuz ? getQobuzGenres(orSayWhy)
            : this._isTidal ? getTidalGenres(orSayWhy)
                : getHraGenres(orSayWhy));
        if (this.sourceId === source) this._genres = genres;
    }

    /** @private Fill the Tidal shelf strip; a failure leaves it empty and retryable. */
    async _loadTidalShelves() {
        const shelves = await getTidalShelves(this._orSayWhy(TIDAL_SHELVES_PILL[0]));
        if (!this._isTidal) return;
        this._tidalShelves = shelves;
        this._openFirstEntry(TIDAL_SHELVES_PILL[0], '_category', this._shelfPills);
    }

    /** @private Fill the Tidal Explore strip; a failure leaves it empty and retryable. */
    async _loadExplore() {
        const entries = await getTidalExplore(this._orSayWhy(TIDAL_EXPLORE_PILL[0]));
        if (this._isTidal) this._explore = entries;
    }

    /**
     * @private Open one Explore page: its links replace the strip, its sections become
     * the strip below, and the first section fills the grid.
     *
     * The page is read on the tap rather than cached: there are dozens of them, each is
     * one small request, and a cache of the whole tree is a directory nobody asked for.
     *
     * Read by `_load()`, as part of filling the grid: the grid then says it is loading, or
     * why the page did not come, and a page the reader has left is asked for again when
     * they come back to the shelf.
     *
     * @param {string} path - A page path, or '' to go back to the list of entries.
     */
    async _openPage(path) {
        this._pageEntry = path;
        this._section = '';
        this._page = null;
        if (!path) this._pageLinks = [];
        await this._load();
    }

    /** @private Put an Explore page that has just been read on the strips. */
    _showPage(page) {
        this._page = page;
        if (page.links.length) {
            // A page that leads on REPLACES the strip, and nothing under it is chosen
            // yet. Kept here rather than read back from `_page`, so that opening one of
            // those pages does not lose the level it was reached from.
            this._pageLinks = page.links;
            this._pageEntry = '';
        }
        this._section = page.sections[0]?.title ?? '';
    }

    /** @private Fill the Tidal mood strip; a failure leaves it empty and retryable. */
    async _loadTidalMoods() {
        const moods = await getTidalMoods(this._orSayWhy(TIDAL_MOODS_PILL[0]));
        if (!this._isTidal) return;
        this._tidalMoods = moods;
        this._openFirstEntry(TIDAL_MOODS_PILL[0], '_mood', this._moodPills);
    }

    /** @private Fill the Qobuz shelf strip; a failure leaves it empty and retryable. */
    async _loadQobuzShelves() {
        const shelves = await getQobuzShelves(this._orSayWhy(QOBUZ_SHELVES_PILL[0]));
        // The source can have changed while the answer was in flight.
        if (!this._isQobuz) return;
        this._qobuzShelves = shelves;
        this._openFirstEntry(QOBUZ_SHELVES_PILL[0], '_category', this._shelfPills);
    }

    /**
     * @private Fill the Qobuz playlist category strip; a failure leaves it empty and
     * retryable. Nothing is chosen on arrival: the strip opens on All, whose grid is
     * already on screen, so landing here must not reload it.
     */
    async _loadQobuzPlaylistTags() {
        const tags = await getQobuzPlaylistTags();
        // The source can have changed while the answer was in flight.
        if (this._isQobuz) this._qobuzPlaylistTags = tags;
    }

    /** @private Fill the HRA label strip; a failure leaves it empty and retryable. */
    async _loadHraLabels() {
        const labels = await getHraLabels(this._orSayWhy(HRA_LABELS_PILL[0]));
        // The source can have changed while the answer was in flight.
        if (!this._isHighresaudio) return;
        this._hraLabels = labels;
        this._openFirstEntry(HRA_LABELS_PILL[0], '_label', this._labelPills);
    }

    /**
     * @private Fill one playlist grouping strip.
     * @param {'genre'|'theme'} kind
     */
    async _loadHraPlaylistGroups(kind) {
        const groups = await getHraPlaylistGroups(kind, this._orSayWhy(
            HRA_PLAYLISTS_PILL[0], () => this._playlistKind === kind));
        // A new object, not a mutated one: Lit compares by reference to decide whether
        // to re-render, so writing into the existing map would fill the strip in state
        // and leave the previous one on screen.
        if (!this._isHighresaudio) return;
        this._hraPlaylistGroups = { ...this._hraPlaylistGroups, [kind]: groups };
        // The same visibility test _openFirstEntry leads with, which this inline copy
        // had lost (review): _playlistKind survives leaving the Playlists shelf, so a
        // slow list landing after the reader moved to Favorites would otherwise pick a
        // group and reload — blanking the grid they are reading, for a strip that is
        // no longer on screen.
        if (this._filter === HRA_PLAYLISTS_PILL[0]
            && this._playlistKind === kind && !this._playlistGroup && groups.length) {
            this._playlistGroup = groups[0].title;
            this._load();
        }
    }

    /**
     * @private Fill the HRA category pills. Driven from `_load()` rather than from a
     * source switch: a source restored at boot only changes once, so a core that was
     * still warming up its HRA session would leave the bar showing Favorites alone
     * with nothing able to ask again. Refresh reloads, so Refresh now repairs it.
     */
    async _loadHraCategories() {
        const cats = await getHraCategories(this._orSayWhy(HRA_CATEGORIES_PILL[0]));
        // The source can have changed while the answer was in flight.
        if (!this._isHighresaudio) return;
        this._hraCategories = cats;
        this._openFirstEntry(HRA_CATEGORIES_PILL[0], '_category', this._categoryPills);
    }

    /**
     * @private Choose a shelf's first entry once its list has landed, if that shelf is
     * on screen with nothing chosen. The strip is filled asynchronously, so the reader
     * can be standing in front of it before there is anything to pick — and without
     * this the grid would stay empty until they tapped, on a shelf that has no
     * "everything" view to fall back on.
     *
     * @param {string} filter - The shelf this list belongs to.
     * @param {'_category'|'_label'} prop - Where the choice is kept.
     * @param {Array<[string, string]>} pills - The strip, already ordered.
     */
    _openFirstEntry(filter, prop, pills) {
        if (this._filter !== filter || this[prop] || !pills.length) return;
        this[prop] = pills[0][0];
        this._load();
    }

    /**
     * @private Read whether the account holds a subscription. The absent-means-
     * subscribed contract lives in {@link hasSubscription}, not here.
     */
    async _loadHraConnection() {
        const conn = await getHraConnection();
        if (this._isHighresaudio) this._hraSubscribed = hasSubscription(conn);
    }

    /**
     * @private Where a fresh HRA browse lands: its purchases when the account
     * cannot stream the catalogue, the favourites otherwise. The one home of that
     * decision — `updated()` uses it with the last known subscription state, and
     * `_load()` re-applies it once the connection has actually answered.
     * @returns {string}
     */
    get _hraLandingFilter() {
        return this._hraSubscribed ? HRA_FAVORITES_PILL[0] : HRA_VAULT_PILL[0];
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        // The sentinel's observer is let go by InfiniteScrollController.hostDisconnected.
        window.removeEventListener(PLAYLISTS_CHANGED_EVENT, this._playlistsListener);
    }

    // ------------------------------------------------------------------
    // Data loading
    // ------------------------------------------------------------------

    /**
     * What both Refresh controls run — the library's top bar and the section title.
     *
     * Both used to reload the list from MPD's database alone, so music copied into the
     * folder never appeared: MPD reads the folder only when it is told to. For a source
     * that reads one ({@link readsFolder}), MPD is now asked to read it again first, and
     * the list is reloaded once that scan is over. The wait comes before the reload, so
     * the albums on screen stay there meanwhile — a full scan took 10 to 26 s on the x86
     * box's 6,474 tracks (measured on 2026-10-28). A bubbling `lib-refreshing` event
     * tells the page, whose own Refresh turns too.
     *
     * A second press while one runs is ignored: the scan is already under way. A Refresh
     * belongs to the source it was pressed on — moving to another one abandons it at once
     * ({@link _abandonRefresh}): the new source neither shows it nor waits for it, and
     * gets no reload from it afterwards, the switch having loaded it already.
     *
     * Once the list is back, a toast says the scan is over, and whether the music folder
     * held anything new ({@link _sayRefreshed}): the turning icon is easy to miss on a
     * phone, and nothing said the end (site issue #15). Only a scan that ended speaks: a
     * refusal has had its own toast, a failure shows in the list, and an abandoned
     * Refresh belongs to a source no longer shown — as does one whose page was left (an
     * artist's: the main grid stays in the page), whichever wait it was in (review). A
     * streaming source has no folder to read: its reload is the answer, in a second.
     *
     * @returns {Promise<void>}
     */
    async refresh() {
        if (this._refreshing || !this.sourceId) return;
        const token = ++this._refreshToken;
        this._setRefreshing(true);
        try {
            const scan = this.readsFolder && await this._rescanFolder(this.sourceId, token);
            // After a finished scan the core's database stamp already says whether the
            // list changed — measured, it has moved by the time the scan reports done (15
            // scans out of 15, private MPD 0.24.5, 2026-10-30): forcing the walk would
            // re-enumerate an unchanged library (review). Without one, rebuild as before.
            if (token === this._refreshToken) await this._load({ refresh: !scan });
            if (scan && token === this._refreshToken && this.isConnected && !this._error) {
                this._sayRefreshed(scan.changed);
            }
        } finally {
            if (token === this._refreshToken) this._setRefreshing(false);
        }
    }

    /**
     * @private Say that a Refresh has read the music folder, in the words the core's
     * answer allows.
     *
     * "Not changed since it was last read", rather than "nothing new": the reading may
     * be another screen's. A tablet left on an old list, refreshed after the phone's
     * Refresh brought the albums in, finds nothing new itself — and shows those albums
     * once its list is back (review).
     *
     * @param {boolean|null|undefined} changed - Whether the scan changed the library:
     *   music added, removed or modified. Null or absent when the core cannot tell.
     */
    _sayRefreshed(changed) {
        if (changed === false) {
            showToast('info', 'Library up to date',
                'The music folder has not changed since it was last read.');
        } else {
            showToast('success', 'Library refreshed', changed
                ? 'The list now shows what the music folder holds.'
                : 'The music folder was read again.');
        }
    }

    /**
     * @private End the Refresh under way, if any, without waiting for its requests: they
     * belong to the source being left. Run on a source switch — before it, the new source
     * read "Refreshing…" and refused its own Refresh until the old scan's request came
     * back, up to 40 s later (review).
     */
    _abandonRefresh() {
        if (!this._refreshing) return;
        this._refreshToken++;
        this._setRefreshing(false);
    }

    /**
     * @private Mark a Refresh as running or over, and tell the page.
     * @param {boolean} refreshing
     */
    _setRefreshing(refreshing) {
        this._refreshing = refreshing;
        this.dispatchEvent(new CustomEvent('lib-refreshing', {
            detail: { refreshing }, bubbles: true, composed: true,
        }));
    }

    /**
     * @private Have MPD read the music folder again, and wait for the scan to end.
     *
     * The POST starts the scan and waits for it, 40 s at most; while the answer says it
     * still runs, the GET waits again and never starts one — a second POST there would
     * begin another full scan if the first had just ended. Sent without the transport
     * retry for the same reason. The loop stops as soon as the Refresh is abandoned or
     * the page left, and after {@link RESCAN_MAX_WAIT_MS} at most. When the core refuses
     * the scan to keep the library (409: the music folder reads as empty or does not
     * answer — a NAS that is off), its words are shown to the reader. Any other failure
     * is logged and the list reloaded anyway: what the list then says (MPD stopped, no
     * music folder) is what the reader needs to see.
     *
     * @param {string} sourceId - The source whose folder is read.
     * @param {number} token - The Refresh this wait belongs to.
     * @returns {Promise<{scanning: false, changed: (boolean|null)}|null>} The core's last
     *   answer once MPD said its scans were over — `changed` tells whether they changed
     *   the library; null when the wait failed, was abandoned or gave up.
     */
    async _rescanFolder(sourceId, token) {
        const endpoint = `/library/rescan?source_id=${encodeURIComponent(sourceId)}`;
        const giveUp = Date.now() + RESCAN_MAX_WAIT_MS;
        try {
            let answer = await apiPost(endpoint, {}, false);
            while (answer.scanning && this.isConnected && token === this._refreshToken
                   && Date.now() < giveUp) {
                answer = await apiGet(endpoint);
            }
            return answer.scanning === false ? answer : null;
        } catch (e) {
            if (e?.status === 409 && e.detail) {
                showToast('warning', 'Library not refreshed', e.detail);
            } else {
                console.warn('[browse] rescan of the music folder failed:', e);
            }
            return null;
        }
    }

    /**
     * Reload the browse from its first page.
     *
     * @param {Object}  [opts]
     * @param {boolean} [opts.refresh=false] - Ask the core to rebuild the album list
     *   instead of serving its cached one — from MPD's database, which does not make MPD
     *   read the music folder ({@link refresh} asks for that first, and passes this only
     *   when that scan could not end). Only a Refresh control passes it:
     *   enumerating an MPD library costs one round trip per album, and a reload that
     *   merely changes the order has no use for fresh data. Everything else — landing
     *   on the browse, switching pill, repairing after an account change — reloads
     *   from the cache the core already holds.
     * @private
     */
    async _load({ refresh = false } = {}) {
        if (!this.sourceId) return;
        // Every load opens a new generation. A page requested under the previous sort can
        // still be in flight — switching pill now reloads on MPD too, which it did not
        // before — and it would append onto the fresh list, mixing two orders and pushing
        // _offset past albums nobody ever fetched. The token is checked after each await,
        // where the result comes back, not before it is asked for.
        //
        // Taken BEFORE the connection await below, not after: taken late, a
        // superseded HRA load resumed on a source that had already rendered, wrote
        // its filter, blanked the fresh grid with a newer token and re-fetched under
        // the wrong sort. Everything an older generation does past its await is now
        // refused, connection included.
        const token = ++this._loadToken;
        if (this._isHighresaudio) {
            // Awaited, unlike the two lists below: it decides which pills exist at
            // all, and which one a fresh source lands on. An account without a
            // subscription must land on its purchases, not on a Favorites request
            // that HRA refuses — and it must never ask for the shelves or the tree.
            await this._loadHraConnection();
            if (token !== this._loadToken) return;   // superseded while we waited
            if (!this._hraSubscribed) {
                this._filter = this._hraLandingFilter;
            } else {
                // Each shelf's list is fetched only while that shelf is open — the
                // filter bar no longer holds any of them, so a browse landing on
                // Favorites has no use for the fourteen categories or the seven
                // labels. The condition also repairs a list that failed to arrive:
                // the strip cannot ask again once its shelf is the chosen one
                // (_setFilter returns early), so Refresh is what retries.
                if (this._filter === HRA_CATEGORIES_PILL[0] && !this._hraCategories.length) {
                    this._loadHraCategories();
                }
                if (this._filter === HRA_LABELS_PILL[0] && !this._hraLabels.length) {
                    this._loadHraLabels();
                }
                if (this._filter === HRA_GENRES_PILL[0] && !this._genres.length) {
                    this._loadGenres();
                }
                if (this._showsPlaylistGroups
                    && !(this._hraPlaylistGroups[this._playlistKind] ?? []).length) {
                    this._loadHraPlaylistGroups(this._playlistKind);
                }
            }
        }
        if (this._isTidal) {
            // Same rule as the other two: a list is fetched only while its own shelf is
            // open, and this is what repairs one that failed to arrive — the strip
            // cannot ask again once its shelf is chosen, so Refresh retries.
            if (this._filter === TIDAL_SHELVES_PILL[0] && !this._tidalShelves.length) {
                this._loadTidalShelves();
            }
            if (this._filter === TIDAL_MOODS_PILL[0] && !this._tidalMoods.length) {
                this._loadTidalMoods();
            }
            if (this._filter === GENRES_FILTER && !this._genres.length) {
                this._loadGenres();
            }
            if (this._filter === TIDAL_EXPLORE_PILL[0] && !this._explore.length) {
                this._loadExplore();
            }
        }
        if (this._isQobuz) {
            // Same rule as HRA's shelves: a list is fetched only while its own shelf is
            // open, and this is also what repairs one that failed to arrive — the strip
            // cannot ask again once its shelf is already chosen, so Refresh retries.
            if (this._filter === QOBUZ_SHELVES_PILL[0] && !this._qobuzShelves.length) {
                this._loadQobuzShelves();
            }
            if (this._filter === QOBUZ_GENRES_PILL[0] && !this._genres.length) {
                this._loadGenres();
            }
            if (this._showsQobuzEditorial && !this._qobuzPlaylistTags.length) {
                this._loadQobuzPlaylistTags();
            }
            // The editorial tree's genre strip is the top level of the same tree the
            // Genres pill shows, so it is fetched once for both.
            if (this._showsQobuzEditorial && !this._genres.length) {
                this._loadGenres();
            }
        }
        this._detachObserver();
        this._albums      = [];
        this._offset      = 0;
        this._hasMore     = false;
        this._loadingMore = false;   // a stale in-flight page must not hold the gate shut
        // The ★ Set is the account's too: for a known purchases-only account the
        // request is refused upstream and never cached, so it would be re-sent, and
        // re-refused, on every single load.
        if (this._isStreaming && !(this._isHighresaudio && !this._hraSubscribed)) {
            this._fav.load(this.sourceId);   // non-blocking — star state fills in
        }
        // Without a zone the core refuses Roon's albums (400): nothing is asked, the
        // grid emptied above stays empty and says what to do (render). A page still out
        // for the zone left is dropped by the token when it answers.
        if (needsRoonZone(this.sourceId, this.zoneId)) return;
        await loadWithState(this, async () => {
            // The Explore page the strip stands on first, when it is not here yet: its
            // sections are what the grid is filled from.
            if (this._isTidal && this._filter === TIDAL_EXPLORE_PILL[0]
                && this._pageEntry && !this._page) {
                const opened = await getTidalPage(this._pageEntry);
                if (token !== this._loadToken) return;
                this._showPage(opened);
            }
            const page = await this._fetchPage(0, refresh);
            if (token !== this._loadToken) return;   // superseded while we waited
            this._addPage(page);
        });
    }

    /**
     * Append a page to the grid, and tell whether the list goes on.
     *
     * A streaming service counts out a page and drops afterwards what it will not serve:
     * HIGHRESAUDIO answers 49 albums where 50 were asked, 200 albums into a shelf of
     * 46,415 — taken for the end of the shelf, it hid the 46,166 others (measured on
     * 2026-12-25). So the next page starts where the one asked for ended, however many
     * albums that one held, and only an empty page ends the list. Roon's too: the core
     * leaves out of a page the rows that are no album.
     *
     * The box's own library keeps the short page as its end: the core cuts its pages out
     * of the whole list, in which two albums of one name bear the same id.
     *
     * @param {Array<Object>} page - The albums the core answered.
     * @private
     */
    _addPage(page) {
        this._offset += PAGE_SIZE;
        this._shortPage = page.length < PAGE_SIZE;
        if (!this._isStreaming && !this._isRoon) {
            this._albums = [...this._albums, ...page];
            this._hasMore = !this._shortPage;
            return;
        }
        // An album already on screen is left out: a shelf that moved between two pages
        // hands some twice, and a page of nothing else when fifty came in at its head. The
        // list goes on past that one, but not for ever: a service may answer the same page
        // whatever is asked.
        const shown = new Set(this._albums.map((a) => a.id));
        const fresh = page.filter((a) => !shown.has(a.id));
        this._albums = [...this._albums, ...fresh];
        this._repeatedPages = fresh.length ? 0 : this._repeatedPages + 1;
        this._hasMore = page.length > 0 && this._repeatedPages < REPEATED_PAGES_MAX;
    }

    /**
     * The next page of albums, appended.
     * @returns {Promise<boolean>} Whether a page landed — what has InfiniteScrollController
     *   look at the end again: a page that leaves the sentinel in reach is followed by the
     *   next one, without waiting for the reader to scroll.
     */
    async _loadMore() {
        if (this._loadingMore || !this._hasMore) return false;
        this._loadingMore = true;
        const token = this._loadToken;
        try {
            const page = await this._fetchPage(this._offset);
            if (token !== this._loadToken) return false;   // a reload happened; this page is stale
            this._addPage(page);
            return true;
        } catch (e) {
            // BACKLOG: nothing on screen says the list stopped there —
            // audiogravity.ops/BACKLOG.md (🧷).
            console.error('[browse] load more failed:', e);
            return false;
        } finally {
            if (token === this._loadToken) this._loadingMore = false;
        }
    }

    /**
     * Fetch one page of albums.
     *
     * @param {number}  offset            - First album to ask for.
     * @param {boolean} [refresh=false]   - Forwarded to the core as `refresh=true`, and
     *   only ever on the first page: a page that continues a list must read the same
     *   list, so re-scanning underneath it would renumber what has already been shown.
     * @private
     */
    async _fetchPage(offset, refresh = false) {
        // The two /library/albums calls below differ only in the parameters they build;
        // everything after that was the same three lines twice, which is the duplication
        // rule 9 refuses at the second occurrence rather than at the fifth.
        const albumsPage = (params) => {
            if (refresh && offset === 0) params.set('refresh', 'true');
            if (this.zoneId) params.set('zone_id', this.zoneId);
            return apiGet(`/library/albums?${params}`);
        };
        // Artist drill-down bypasses the per-source pill routing: every source
        // resolves an artist's albums through /library/albums?artist_id=… .
        if (this.artistId) {
            return albumsPage(new URLSearchParams({
                source_id: this.sourceId,
                artist_id: this.artistId,
                offset:    String(offset),
                limit:     String(PAGE_SIZE),
            }));
        }
        if (this._isQobuz) return this._fetchQobuzPage(offset);
        if (this._isTidal) return this._fetchTidalPage(offset);
        if (this._isHighresaudio) return this._fetchHighresaudioPage(offset);
        return albumsPage(new URLSearchParams({
            source_id: this.sourceId,
            offset:    String(offset),
            limit:     String(PAGE_SIZE),
            ...(this._isRoon ? {} : { sort: MPD_SORT[this._filter] ?? 'title' }),
        }));
    }

    /** @private Qobuz-specific fetch: route to different endpoints per pill. */
    async _fetchQobuzPage(offset) {
        const params = new URLSearchParams({
            offset: String(offset),
            limit:  String(PAGE_SIZE),
        });
        if (this._filter === QOBUZ_PURCHASES_PILL[0]) {
            return apiGet(`/library/qobuz-purchases?${params}`);
        }
        if (this._filter === QOBUZ_SHELVES_PILL[0]) {
            // Nothing until the list has landed and its first entry has been chosen.
            if (!this._category) return [];
            params.set('type', this._category);
            return apiGet(`/library/qobuz-featured?${params}`);
        }
        if (this._filter === QOBUZ_PLAYLISTS_PILL[0]) {
            params.set('type', this._playlistKind);
            if (this._showsQobuzEditorial && this._playlistCategory) {
                params.set('tag', this._playlistCategory);
            }
            if (this._showsQobuzEditorial && this._playlistGenre) {
                params.set('genre', this._playlistGenre);
            }
            return apiGet(`/library/qobuz-playlists?${params}`);
        }
        if (this._filter === QOBUZ_GENRES_PILL[0]) {
            // Nothing to show until a genre is picked: the strip below is the choice.
            if (!this._genre) return [];
            params.set('genre', this._genre);
            return apiGet(`/library/qobuz-genre?${params}`);
        }
        params.set('source_id', this.sourceId);
        return apiGet(`/library/albums?${params}`);
    }

    /** @private HRA-specific fetch: favorites (My Album), or one of the shop categories. */
    async _fetchHighresaudioPage(offset) {
        const params = new URLSearchParams({
            offset: String(offset),
            limit:  String(PAGE_SIZE),
        });
        if (this._filter === HRA_VAULT_PILL[0]) {
            return apiGet(`/library/highresaudio-vault?${params}`);
        }
        if (this._filter === HRA_CHARTS_PILL[0]) {
            return apiGet(`/library/highresaudio-charts?${params}`);
        }
        if (this._filter === HRA_PLAYLISTS_PILL[0]) {
            if (this._showsPlaylistGroups) {
                // Nothing to ask for until a genre or a theme is picked — the strip
                // below is the choice, as it is in the genres.
                if (!this._playlistGroup) return [];
                // A grouping browses the editorial tree; it is not a third tree.
                params.set('type', PLAYLIST_EDITORIAL);
                params.set('group_type', this._playlistKind);
                params.set('group', this._playlistGroup);
                return apiGet(`/library/highresaudio-playlists?${params}`);
            }
            params.set('type', this._playlistKind);
            // Only the editorial tree has shelves; the account's own playlists carry
            // no category, and the core ignores the parameter there anyway.
            if (this._showsEditorialShelves && this._playlistCategory) {
                params.set('category', this._playlistCategory);
            }
            return apiGet(`/library/highresaudio-playlists?${params}`);
        }
        if (this._filter === HRA_CATEGORIES_PILL[0]) {
            // Nothing until the list has landed and its first entry has been chosen.
            if (!this._category) return [];
            // Addressed by its title — including the four HRA publishes in German,
            // which the core relabels for display but still keys on.
            params.set('category', this._category);
            return apiGet(`/library/highresaudio-category?${params}`);
        }
        if (this._filter === HRA_LABELS_PILL[0]) {
            if (!this._label) return [];
            params.set('label', this._label);
            return apiGet(`/library/highresaudio-label?${params}`);
        }
        if (this._filter === HRA_GENRES_PILL[0]) {
            // Nothing to show until a genre is picked: the strip below is the choice.
            if (!this._genre) return [];
            params.set('genre', this._genre);
            return apiGet(`/library/highresaudio-genre?${params}`);
        }
        params.set('source_id', this.sourceId);
        return apiGet(`/library/albums?${params}`);
    }

    /** @private Tidal-specific fetch: route to different endpoints per pill. */
    async _fetchTidalPage(offset) {
        const params = new URLSearchParams({
            offset: String(offset),
            limit:  String(PAGE_SIZE),
        });
        // Shelves, genres and moods are three lists of one shape on the core, so they
        // reach it through one route that names which list is being read.
        const list = this._filter === TIDAL_SHELVES_PILL[0] ? ['shelves', this._category]
            : this._filter === GENRES_FILTER ? ['genres', this._genre]
                : this._filter === TIDAL_MOODS_PILL[0] ? ['moods', this._mood] : null;
        if (list) {
            // Nothing until an entry is chosen: the strip below IS the choice.
            if (!list[1]) return [];
            params.set('kind', list[0]);
            params.set('path', list[1]);
            return apiGet(`/library/tidal-list?${params}`);
        }
        if (this._filter === TIDAL_EXPLORE_PILL[0]) {
            // Nothing until a page is open AND one of its sections is chosen: a page of
            // links has no grid of its own, only somewhere further to go.
            if (!this._section) return [];
            params.set('key', this._section);
            return apiGet(`/library/tidal-section?${params}`);
        }
        if (this._filter === PLAYLISTS_FILTER) {
            if (this._playlistKind === 'mine') {
                return apiGet(`/library/tidal-playlists?${params}`);
            }
            if (this._playlistKind === 'charts') {
                return apiGet(`/library/tidal-charts?${params}`);
            }
            return apiGet(`/library/tidal-editorial?${params}`);
        }
        params.set('source_id', this.sourceId);
        return apiGet(`/library/albums?${params}`);
    }

    // ------------------------------------------------------------------
    // Infinite scroll (InfiniteScrollController)
    // ------------------------------------------------------------------

    /** Watch the sentinel while there are more albums to load (called after each render). */
    _syncObserver() {
        // 'Recent' used to cap the list at 50 and disable infinite scroll, because it was
        // a slice rather than an order. It is a sort over the whole library now, so every
        // pill scrolls through everything.
        this._scroll.sync(this._hasMore);
    }

    /** Stop watching: the grid is reloading. Leaving the page is the controller's own affair. */
    _detachObserver() {
        this._scroll.detach();
    }

    // ------------------------------------------------------------------
    // Playback helpers
    // ------------------------------------------------------------------

    /**
     * @returns {string} The kind of item named to ag-library-cover, which draws the
     * picture shown behind a missing cover. One value for the card and the row: the same
     * coverless playlist appears in both — the grid on top, the list below — so two
     * answers would put two pictures side by side in one viewport for one item.
     */
    get _playlistFallback() { return this._showsPlaylists ? 'playlist' : 'album'; }

    /**
     * @returns {boolean} Whether the artwork on screen is a 2:1 banner rather than a
     * square cover. True of the editorial selections of two sources:
     * — HIGHRESAUDIO's: their covers are teasers, measured at 410 × 205 on 32 taken
     *   across the whole catalogue, and a square cell showed the middle half of each;
     * — Qobuz's: the core hands over the landscape artwork Qobuz's own player shows
     *   (800 × 380 or 400 × 190 — 200 of 200 sampled on 2026-11-16 carry one), where it
     *   used to hand over the square cover of the first album in the playlist. The cell
     *   is 2:1, so `object-fit: cover` trims 2.5 % off each side of a 2.1:1 picture.
     * Deliberately NOT extended to:
     * — Tidal playlists, whose covers are square;
     * — the account's own playlists, on HRA (whatever artwork the account gave them,
     *   no shape measured) as on Qobuz (album covers, square).
     * Read by the card and the list row from this one getter, for the reason
     * `_playlistFallback` above exists: the two are shown in the same viewport, so two
     * answers would put a banner beside a crop of it.
     */
    get _bannerCovers() { return this._showsEditorialPlaylists || this._showsQobuzEditorial; }

    /**
     * @returns {boolean} Whether the grid on screen holds playlists rather than albums.
     * Every streaming service maps its playlists onto the album model so one grid
     * renders both — which is why, until this was read at render time, nothing on a
     * card told a playlist from an album. HIGHRESAUDIO's audit named that first.
     */
    get _showsPlaylists() {
        // Moods hold playlists and never albums; the playlist shelf holds all three of
        // Tidal's playlist surfaces. A catalogue shelf or an Explore section holds
        // EITHER, and the core says which — `holds` on the entry. It has to be asked
        // rather than assumed: Tidal's *Exclusif* shelf is 281 playlists and no album,
        // and a card taken for an album there queues a playlist id through the album
        // route, which answers 404, and offers a ★ that files it in the album
        // favourites, which does not. An earlier comment here weighed only the ★.
        if (this._isTidal && this._tidalHolds === 'playlists') return true;
        const TIDAL_PLAYLIST_FILTERS = [PLAYLISTS_FILTER, TIDAL_MOODS_PILL[0]];
        return (this._isQobuz && this._filter === 'playlists')
            || (this._isTidal && TIDAL_PLAYLIST_FILTERS.includes(this._filter))
            // The id the core listed already names its family ('mine:5549'), so it
            // travels back untouched — the interface never builds one.
            || (this._isHighresaudio && this._filter === HRA_PLAYLISTS_PILL[0]);
    }

    _albumOpts(album, action) {
        return {
            sourceId:  this.sourceId,
            zoneId:    this.zoneId,
            itemId:    album.id,
            itemType:  this._showsPlaylists ? 'playlist' : 'album',
            action,
            artistId:  album.artist,
            hierarchy: 'browse',
            // An album's id at Roon dies when its list is opened again, by another screen
            // for one: the core then finds the album by its title, its artist and the cover
            // the id bears.
            ...(this._isRoon ? { itemTitle: album.title } : {}),
        };
    }

    async _playAlbum(album) {
        const ok = await playWithFeedback(() => queueItem(this._albumOpts(album, 'play')));
        // Only reveal the player when something is actually going to play.
        if (ok) this.dispatchEvent(new CustomEvent('lib-open-np', { bubbles: true }));
    }

    async _addAlbumToQueue(album) {
        await queueWithFeedback(
            () => queueItem(this._albumOpts(album, 'add')),
            album.title || 'Album',
        );
    }

    // ------------------------------------------------------------------
    // Filter change
    // ------------------------------------------------------------------

    _setFilter(f) {
        if (f === this._filter) return;
        const previous = this._filter;
        this._filter = f;
        if (f === GENRES_FILTER) {
            // Fetched on the first visit to the genres rather than with the source: 26
            // genres and 186 sub-genres are a page nobody asked for until they do.
            this._genre = null;
            if (!this._genres.length) this._loadGenres();
        }
        // Categories and Labels open on their first entry rather than on an empty grid:
        // HRA serves no "everything" view of either, so asking the reader to choose
        // before showing anything would make the shelf a dead end. When the list has
        // not arrived yet, its loader makes that choice as it lands. The genres are the
        // exception, and were already: their strip IS the choice.
        //
        // Only when nothing is chosen yet, though — a shelf reopened keeps where its
        // reader was, the way Playlists always has (leaving it and coming back finds
        // the same tree and shelf). Resetting here made the two halves of one bar
        // remember differently for the same gesture.
        if (f === HRA_CATEGORIES_PILL[0]) {
            if (!this._category) this._category = this._categoryPills[0]?.[0] ?? '';
            if (!this._hraCategories.length) this._loadHraCategories();
        }
        if (f === HRA_LABELS_PILL[0]) {
            if (!this._label) this._label = this._labelPills[0]?.[0] ?? '';
            if (!this._hraLabels.length) this._loadHraLabels();
        }
        // Qobuz's shelves behave as HRA's categories do — no "every shelf" view, so the
        // pill opens on the first of them — and they share `_category`, the state that
        // already meant "the entry chosen on the strip below".
        if (f === TIDAL_SHELVES_PILL[0] && this._isTidal) {
            if (!this._category) this._category = this._shelfPills[0]?.[0] ?? '';
            if (!this._tidalShelves.length) this._loadTidalShelves();
        }
        if (f === TIDAL_EXPLORE_PILL[0]) {
            // Reopened, Explore comes back where its reader was — the way Playlists
            // always has. Only a source change forgets it.
            if (!this._explore.length) this._loadExplore();
        }
        if (f === TIDAL_MOODS_PILL[0]) {
            if (!this._mood) this._mood = this._moodPills[0]?.[0] ?? '';
            if (!this._tidalMoods.length) this._loadTidalMoods();
        }
        if (f === QOBUZ_SHELVES_PILL[0] && this._isQobuz) {
            if (!this._category) this._category = this._shelfPills[0]?.[0] ?? '';
            if (!this._qobuzShelves.length) this._loadQobuzShelves();
        }
        // Streaming pills hit different endpoints, so they always reloaded. MPD pills used
        // to reorder whatever was already in memory, which is why 'All' and 'A–Z' looked
        // identical (the core already sorts by title) and 'Recent' showed the alphabetical
        // head. They are server-side sorts now, so they reload too — but only when the sort
        // actually changes, so All ⇄ A–Z costs nothing.
        if (this._isStreaming || (!this._isRoon && MPD_SORT[previous] !== MPD_SORT[f])) this._load();
    }

    // ------------------------------------------------------------------
    // Render helpers
    // ------------------------------------------------------------------

    _renderAlbumCard(album) {
        const cover = coverUrl(album.cover_token);
        return html`
            <div class="lib-album-card" @click=${() => this._playAlbum(album)}>
                <div class="lib-ac-wrap">
                    <ag-library-cover
                        cover=${cover}
                        fallback=${this._playlistFallback}
                        ?wide=${this._bannerCovers}
                        size="120"
                    ></ag-library-cover>
                    <ag-library-add-btn
                        variant="card"
                        @click=${(e) => { e.stopPropagation(); this._addAlbumToQueue(album); }}
                    ></ag-library-add-btn>
                    ${this._showsFavorites ? html`
                        <ag-library-fav-btn
                            variant="card"
                            ?favorite=${this._fav.has(album.id)}
                            @fav-toggle=${(e) => this._fav.toggle(this.sourceId, album.id, e.detail.favorite)}
                        ></ag-library-fav-btn>
                    ` : nothing}
                    ${this._offersPlaylistAdd(album) ? html`
                        <ag-library-playlist-btn
                            variant="card"
                            @playlist-add=${() => this._albumToPlaylist(album)}
                        ></ag-library-playlist-btn>
                    ` : nothing}
                    ${this._offersPlaylistOpen(album) ? html`
                        <ag-library-playlist-btn
                            mode="open"
                            variant="card"
                            @playlist-open=${() => this._openPlaylist(album)}
                        ></ag-library-playlist-btn>
                    ` : nothing}
                </div>
                <div class="lib-ac-t">${album.title}</div>
                <div class="lib-ac-a">${album.artist ?? ''}</div>
                ${this._showsPlaylists
                    // The slot an album gives its year, a playlist gives its kind:
                    // the one word that keeps the two apart on an otherwise identical
                    // card. A playlist has no year, so the slot is never contested.
                    ? html`<div class="lib-ac-fmt">${PLAYLIST_TAG}</div>`
                    : album.year ? html`<div class="lib-ac-fmt">${album.year}</div>` : nothing}
            </div>
        `;
    }

    _renderListRow(album) {
        const byline = album.artist ?? '';
        return html`
            <ag-library-list-row
                cover=${coverUrl(album.cover_token)}
                fallback=${this._playlistFallback}
                ?wide=${this._bannerCovers}
                heading=${album.title}
                subtitle=${this._showsPlaylists
                    ? (byline ? `${PLAYLIST_TAG} · ${byline}` : PLAYLIST_TAG)
                    : byline}
                actionable
                ?playlistable=${this._offersPlaylistAdd(album)}
                ?openable=${this._offersPlaylistOpen(album)}
                @row-click=${() => this._playAlbum(album)}
                @row-action=${() => this._addAlbumToQueue(album)}
                @playlist-add=${() => this._albumToPlaylist(album)}
                @playlist-open=${() => this._openPlaylist(album)}
            ></ag-library-list-row>
        `;
    }

    /**
     * @private The "New playlist" dialog, while the account's own playlists are on
     * screen; rendered on <body> by `_dialogs`.
     */
    _renderCreateDialog() {
        if (!this._showsOwnPlaylists || !canCreatePlaylist(this.sourceId)) return nothing;
        return html`
            <ag-playlist-details
                source-id=${this.sourceId}
                .playlist=${null}
                ?show=${this._creatingPlaylist}
                @details-close=${() => { this._creatingPlaylist = false; }}
                @playlist-saved=${this._onPlaylistCreated}
            ></ag-playlist-details>
        `;
    }

    /**
     * @private The first tile of the account's own playlists: a new, empty one. A
     * button, where the cards are not, because it does one thing and nothing inside it
     * competes for the tap.
     */
    _renderNewPlaylistTile() {
        return html`
            <button class="lib-album-card lib-ac-new" @click=${() => { this._creatingPlaylist = true; }}>
                <span class="lib-ac-new-cell" aria-hidden="true">${svgIcon(iconPlus, { size: '28px' })}</span>
                <span class="lib-ac-t">New playlist</span>
            </button>
        `;
    }

    _filtered() {
        // Nothing to do: the core returns the pages already ordered by the requested sort.
        // Re-sorting here would only reorder the pages held in memory — the defect this
        // replaced.
        return this._albums;
    }

    /**
     * @private The pills of the active source: `[filter, label]` pairs, empty for Roon
     * (which pages and orders its own library, so a pill could not act on it).
     * @returns {Array<[string, string]>}
     */
    get _pills() {
        // Five, fixed: what each shelf holds is listed on the strip below it, the way
        // HIGHRESAUDIO's seven work. The nine catalogue shelves used to be two pills on
        // this bar and the other seven unreachable.
        if (this._isQobuz) {
            return [
                QOBUZ_FAVORITES_PILL,
                QOBUZ_PURCHASES_PILL,
                QOBUZ_SHELVES_PILL,
                QOBUZ_PLAYLISTS_PILL,
                QOBUZ_GENRES_PILL,
            ];
        }
        if (this._isTidal) {
            return [
                TIDAL_FAVORITES_PILL,
                TIDAL_SHELVES_PILL,
                TIDAL_PLAYLISTS_PILL,
                TIDAL_GENRES_PILL,
                TIDAL_MOODS_PILL,
                TIDAL_EXPLORE_PILL,
            ];
        }
        if (this._isHighresaudio) {
            // The flag is a plain boolean: hasSubscription() already folded
            // "unknown" to true at the write, so only a connection that SAID
            // no subscription narrows the bar.
            if (!this._hraSubscribed) return [HRA_VAULT_PILL];
            // Seven, fixed: what each shelf holds is listed on the strip below it. The
            // fourteen shop categories used to sit on this very bar, which is what made
            // it eighteen pills long and unreadable — HIGHRESAUDIO's own remark.
            return [
                HRA_FAVORITES_PILL,
                HRA_VAULT_PILL,
                HRA_CATEGORIES_PILL,
                HRA_CHARTS_PILL,
                HRA_PLAYLISTS_PILL,
                HRA_LABELS_PILL,
                HRA_GENRES_PILL,
            ];
        }
        return this._isRoon ? [] : MPD_PILLS;
    }

    /**
     * @private The pills of the genre strip: the 26 genres while none is picked, and
     * once one is, that genre followed by its sub-genres — so the whole genre stays
     * one tap away and the level below is reachable without a third strip.
     * @returns {Array<[string, string]>}
     */
    get _genrePills() {
        if (!this._genre) return this._genres.map((g) => [g.path, g.title]);
        const top = this._topGenre;
        if (!top) return [];
        // A genre with nothing under it does not drill: the strip keeps the list of
        // genres, with the chosen one marked, so the next one is one tap away. Drilled
        // anyway it collapsed to a single inert "All" — a strip of one button that goes
        // back to where it already is. Every Tidal genre is in this case; HRA and Qobuz
        // each have a few.
        if (!(top.subgenres ?? []).length) {
            return this._genres.map((g) => [g.path, g.title]);
        }
        // The whole genre reads as "All", not as its own name repeated: HRA gives two
        // of its genres a sub-genre of the same name (Soundtrack/Soundtrack,
        // Hip-Hop/Hip-Hop), which put two identical buttons side by side — and "All"
        // says what the button does anyway. The genre itself is named in the header.
        return [
            [top.path, HRA_WHOLE_GENRE_LABEL],
            ...(top.subgenres ?? []).map((s) => [s.path, s.title]),
        ];
    }

    /**
     * @private The genre the chosen path belongs to — itself when a whole genre is
     * chosen, its parent when a sub-genre is.
     *
     * Found by MATCHING the path against the tree, never by splitting it on a
     * separator. A path is the source's own addressing key: HRA's happens to read as
     * `Genre/Sub-genre`, but four of Qobuz's thirteen genres carry a `/` in their own
     * name (*Pop/Rock*, *Soul/Funk/R&B*, *Hip-Hop/Rap*, *Blues/Country/Folk*), so
     * splitting one would look up a genre called "Pop" and find nothing — an empty
     * strip. Qobuz's key is a bare numeric id for that very reason.
     *
     * @returns {{title: string, path: string, subgenres: Array<object>}|undefined}
     */
    get _topGenre() {
        if (!this._genre) return undefined;
        return this._genres.find(
            (g) => g.path === this._genre
                || (g.subgenres ?? []).some((s) => s.path === this._genre),
        );
    }

    /**
     * @private Pick a genre or sub-genre, or go back to the list with null.
     * @param {string|null} path
     */
    _setGenre(path) {
        if (path === this._genre) return;
        this._genre = path;
        this._load();
    }

    /** @private Section header label based on the active streaming pill (or artist). */
    get _sectionLabel() {
        if (this.artistId) {
            // The local library shows an artist who has no album the albums they play on,
            // each under the name it is filed under: "by" would credit them with those.
            const playsOn = !this._isStreaming && this._albums.length > 0
                && !this._albums.some((a) => a.artist === this.artistName);
            return `Albums ${playsOn ? 'with' : 'by'} ${this.artistName || 'artist'}`;
        }
        if (!this._isStreaming) return 'Albums';
        // Which of the two trees is on screen, rather than the bare word "Playlists"
        // that the pill already shows just above. HIGHRESAUDIO only: Qobuz and Tidal
        // use that very filter value for their own playlists, and without this guard
        // their grid was titled "Editorial playlists" too.
        // Qobuz's two trees name their grid the same way, from the same third column —
        // unless a category or a genre narrows the editorial one: then they name it, as
        // HRA's shelves do ("Moods · Jazz", not "Editorial playlists", which the strip
        // says), category first, in the order of the strips above.
        if (this._isQobuz && this._filter === QOBUZ_PLAYLISTS_PILL[0]) {
            if (this._showsQobuzEditorial) {
                const tag = this._playlistCategory
                    && this._qobuzPlaylistTags.find((t) => t.title === this._playlistCategory);
                const genre = this._playlistGenre
                    && this._genres.find((g) => g.path === this._playlistGenre);
                const named = [tag?.label, genre?.title].filter(Boolean);
                if (named.length) return named.join(' · ');
            }
            const kind = QOBUZ_PLAYLIST_KINDS.find(([k]) => k === this._playlistKind);
            return kind ? kind[2] : QOBUZ_PLAYLISTS_PILL[1];
        }
        if (this._isTidal && this._filter === PLAYLISTS_FILTER) {
            const kind = TIDAL_PLAYLIST_KINDS.find(([k]) => k === this._playlistKind);
            return kind ? kind[2] : TIDAL_PLAYLISTS_PILL[1];
        }
        if (this._isTidal && this._filter === TIDAL_EXPLORE_PILL[0]) {
            // The section names the grid, under the page that holds it — "Classic
            // Albums" under HiRes says more than either alone, and the strips above
            // show neither once you have scrolled past them.
            const chosen = (this._page?.sections ?? []).find((x) => x.title === this._section);
            const page = this._page?.title ?? '';
            if (chosen) return page ? `${page} · ${chosen.label}` : chosen.label;
            return page || TIDAL_EXPLORE_PILL[1];
        }
        if (this._isTidal && this._filter === TIDAL_MOODS_PILL[0] && this._mood) {
            const entry = this._moodPills.find(([t]) => t === this._mood);
            return entry ? entry[1] : TIDAL_MOODS_PILL[1];
        }
        // The chosen shelf names the grid on both catalogues that have shelves — the
        // pill above already says the word "Shelves".
        if ((this._isQobuz || this._isTidal) && this._category
            && (this._filter === QOBUZ_SHELVES_PILL[0]
                || this._filter === TIDAL_SHELVES_PILL[0])) {
            const entry = this._shelfPills.find(([t]) => t === this._category);
            return entry ? entry[1] : QOBUZ_SHELVES_PILL[1];
        }
        if (this._isHighresaudio && this._filter === HRA_PLAYLISTS_PILL[0]) {
            // A chosen shelf names the grid — "Popular", not "Editorial playlists",
            // which the strip above already says. Same reasoning as a genre naming
            // its own grid rather than repeating the word "Genres".
            if (this._showsEditorialShelves && this._playlistCategory) {
                return this._playlistCategory;
            }
            // Same for a grouping: "Blues" says more than "Playlists by genre", which
            // the strip above already says.
            if (this._showsPlaylistGroups && this._playlistGroup) return this._playlistGroup;
            const kind = HRA_PLAYLIST_KINDS.find(([k]) => k === this._playlistKind);
            return kind ? kind[2] : HRA_PLAYLISTS_PILL[1];
        }
        // Same again for the two shelves whose strip is a list of names: the chosen
        // entry names the grid, not the shelf the reader can already see is open.
        if (this._isHighresaudio && this._filter === HRA_CATEGORIES_PILL[0] && this._category) {
            const entry = this._categoryPills.find(([t]) => t === this._category);
            return entry ? entry[1] : HRA_CATEGORIES_PILL[1];
        }
        if (this._isHighresaudio && this._filter === HRA_LABELS_PILL[0] && this._label) {
            return this._label;
        }
        // In the genres, the shelf is the genre itself — its own name says far more
        // than the word "Genres" repeated above every grid.
        if (this._filter === GENRES_FILTER) {
            const top = this._topGenre;
            if (!top) return HRA_GENRES_PILL[1];
            // The genre AND the sub-genre, so a sub-genre is read in the genre it
            // belongs to — the strip no longer names the genre once "All" took the
            // first button. Built from the titles found in the tree rather than by
            // splitting the path: a path is an addressing key, and Qobuz's is a
            // numeric id that would have been printed here as "80 · 81".
            const sub = (top.subgenres ?? []).find((s) => s.path === this._genre);
            return sub ? `${top.title} · ${sub.title}` : top.title;
        }
        const entry = this._pills.find(([f]) => f === this._filter);
        return entry ? entry[1] : 'Albums';
    }

    /**
     * @private Advance the pill bar by clicking a chevron: bring the first pill still
     * cut off on that side into view. Centring it (what keepInView does) lands on a
     * pill boundary instead of mid-label, and leaves its neighbours reachable.
     * @param {1 | -1} dir - 1 for the right-hand chevron, -1 for the left-hand one.
     */
    _scrollPills(dir, strip) {
        const bar = this.querySelector(`[data-strip="${strip}"]`);
        if (!bar) return;
        const pills = [...bar.querySelectorAll('.lib-pill')];
        const edge = bar.getBoundingClientRect();
        const target = dir > 0
            ? pills.find((p) => p.getBoundingClientRect().right > edge.right + 1)
            : pills.reverse().find((p) => p.getBoundingClientRect().left < edge.left - 1);
        keepInView(target);
    }

    /**
     * @private One chevron of the pill bar. Both are rendered as soon as the bar
     * overflows at all, and the one with nowhere to go is disabled rather than
     * dropped: they sit in the layout beside the bar, so removing one would resize
     * the bar mid-scroll — and a bar that narrows can overflow again, which is how a
     * marker starts flickering against itself.
     * @param {1 | -1} dir
     */
    _renderPillNav(dir, strip) {
        const next = dir > 0;
        // Named after the strip it moves: several bars can be on screen together, and
        // a reader hearing "More filters" twice has no way to tell them apart. The
        // name comes from the strip itself rather than a ternary — that one already
        // mislabelled the playlists strip the day it was added.
        const what = strip;
        return html`
            <button
                class="lib-filters-nav no-swipe ${next ? 'next' : 'prev'}"
                aria-label=${`${next ? 'More' : 'Previous'} ${what}`}
                @click=${() => this._scrollPills(dir, strip)}
            >${svgIcon(next ? iconChevronRight : iconBack, { size: '16px' })}</button>
        `;
    }

    /**
     * @private One scrolling strip of pills, with its overflow markers. Two of them
     * exist on an HIGHRESAUDIO browse — the filters, and the genres they open — and
     * they are the same object down to the chevrons; only what they hold differs.
     *
     * @param {object} o
     * @param {string} o.strip - Strip name, the key its controller and chevrons use.
     * @param {import('../../core/ScrollEdgesController.js').ScrollEdgesController} o.edges
     * @param {Array<[string, string]>} o.pills - `[value, label]` pairs.
     * @param {string|null} o.active - The value of the pill to show as chosen.
     * @param {(value: string) => void} o.pick - Called with the value of a tapped pill.
     * @param {unknown} [o.lead] - Optional first button (a way back out of the strip).
     */
    _renderStrip({ strip, edges, pills, active, pick, lead = nothing }) {
        // Both chevrons, from the first hidden pill on: they sit beside the bar, so
        // dropping the one that cannot move would widen the bar mid-scroll — and a bar
        // that widens can stop overflowing, which is how a marker flickers against
        // itself. The one at the end of the strip is greyed and inert, in CSS.
        const nav = edges.overflows;
        return html`
            <div class="lib-filters-wrap">
                ${nav ? this._renderPillNav(-1, strip) : nothing}
                <div class="lib-filters" data-strip=${strip}>
                    ${lead}
                    ${pills.map(([value, label]) => html`
                        <button
                            class="lib-pill ${active === value ? 'on' : ''}"
                            @click=${() => pick(value)}
                        >${label}</button>
                    `)}
                </div>
                ${nav ? this._renderPillNav(1, strip) : nothing}
            </div>
        `;
    }

    /**
     * @private The filter bar: pills, and on a pointer that clicks rather than drags,
     * a chevron each side. It stays mounted while a page loads — replaced by the
     * loading line, it came back scrolled to the start with the pill the reader just
     * chose off-screen, and every pill jumped 20px sideways as the chevrons returned.
     */
    _renderFilters() {
        if (this.artistId) {
            return this._renderStrip({
                strip: 'filters',
                edges: this._edges,
                pills: [],
                active: null,
                pick: () => {},
                lead: html`
                    <button
                        class="lib-pill"
                        @click=${() => this.dispatchEvent(new CustomEvent('lib-artist-back', { bubbles: true }))}
                    >← Back</button>`,
            });
        }
        return this._renderStrip({
            strip: 'filters',
            edges: this._edges,
            pills: this._pills,
            active: this._filter,
            pick: (f) => this._setFilter(f),
        });
    }

    /**
     * @private The categories strip, under the Categories shelf. HIGHRESAUDIO serves no
     * "every category" view, so the shelf opens on its first entry rather than on an
     * empty grid — see {@link _openFirstEntry}.
     */
    _renderCategories() {
        if (!this._isHighresaudio || this._filter !== HRA_CATEGORIES_PILL[0]) return nothing;
        return this._renderStrip({
            strip: 'entries',
            edges: this._entryEdges,
            pills: this._categoryPills,
            active: this._category,
            pick: (title) => this._setEntry('_category', title),
        });
    }

    /** @private The labels strip, under the Labels shelf. */
    _renderLabels() {
        if (!this._isHighresaudio || this._filter !== HRA_LABELS_PILL[0]) return nothing;
        return this._renderStrip({
            strip: 'entries',
            edges: this._entryEdges,
            pills: this._labelPills,
            active: this._label,
            pick: (title) => this._setEntry('_label', title),
        });
    }

    /**
     * @private The shelf strip, under Qobuz's Shelves pill. The same slot and the same
     * controller as HRA's categories: only one of the two can be on screen, and to a
     * reader they are the same thing — the shelves of a catalogue.
     */
    _renderExplore() {
        if (!this._isTidal || this._filter !== TIDAL_EXPLORE_PILL[0]) return nothing;
        return this._renderStrip({
            strip: 'entries',
            edges: this._entryEdges,
            pills: this._explorePills,
            active: this._pageEntry,
            pick: (path) => this._openPage(path),
            // The way back belongs to a strip that has been REPLACED, not to one that
            // is merely showing which entry is open. On a page of sections the entries
            // are still there with one of them active, so a back button would empty the
            // grid and change nothing a reader can see.
            lead: this._showsPageLinks ? html`
                <button
                    class="lib-pill"
                    @click=${() => this._openPage('')}
                >← ${TIDAL_EXPLORE_PILL[1]}</button>` : nothing,
        });
    }

    /**
     * @private The sections of the open Explore page, on the strip below its entries.
     * A page of links has none — it leads somewhere, it does not hold a grid.
     */
    _renderSections() {
        if (!this._isTidal || this._filter !== TIDAL_EXPLORE_PILL[0]) return nothing;
        const sections = this._page?.sections ?? [];
        if (!sections.length) return nothing;
        return this._renderStrip({
            strip: 'shelves',
            edges: this._shelfEdges,
            pills: sections.map((x) => [x.title, x.label]),
            active: this._section,
            pick: (key) => this._setEntry('_section', key),
        });
    }

    /**
     * @private The Explore strip: the 42 entries while none is open, and once one is,
     * the pages it leads to — Record Labels leads to 52 — with a way back at the front.
     * It drills in place, exactly as the genres do.
     * @returns {Array<[string, string]>}
     */
    get _explorePills() {
        if (this._showsPageLinks) return this._pageLinks.map((x) => [x.title, x.label]);
        return this._explore.map((x) => [x.title, x.label]);
    }

    /**
     * @returns {boolean} Whether the Explore strip has been replaced by the pages the
     * open one leads to, rather than still showing the tree's own entries. True only
     * under a page that leads somewhere — *Record Labels* and its 52.
     */
    get _tidalHolds() {
        if (this._filter === TIDAL_SHELVES_PILL[0]) {
            return this._tidalShelves.find((x) => x.title === this._category)?.holds ?? '';
        }
        if (this._filter === TIDAL_EXPLORE_PILL[0]) {
            return (this._page?.sections ?? [])
                .find((x) => x.title === this._section)?.holds ?? '';
        }
        return '';
    }

    /**
     * @returns {boolean} Whether the Explore strip has been replaced by the pages a
     * page led to, rather than showing the tree's own entries.
     */
    get _showsPageLinks() {
        return this._pageLinks.length > 0;
    }

    _renderTidalMoods() {
        if (!this._isTidal || this._filter !== TIDAL_MOODS_PILL[0]) return nothing;
        return this._renderStrip({
            strip: 'entries',
            edges: this._entryEdges,
            pills: this._moodPills,
            active: this._mood,
            pick: (title) => this._setEntry('_mood', title),
        });
    }

    /**
     * @private The shelf strip, shared by Qobuz's Shelves pill and Tidal's. Both hold a
     * catalogue's shelves under the same `{title, label}` contract and the same chosen
     * entry, so one renderer serves them.
     */
    _renderQobuzShelves() {
        const shelfSource = (this._isQobuz && this._filter === QOBUZ_SHELVES_PILL[0])
            || (this._isTidal && this._filter === TIDAL_SHELVES_PILL[0]);
        if (!shelfSource) return nothing;
        return this._renderStrip({
            strip: 'entries',
            edges: this._entryEdges,
            pills: this._shelfPills,
            active: this._category,
            pick: (title) => this._setEntry('_category', title),
        });
    }

    /**
     * @private Qobuz's shelves as a strip, in the order the core lists them — its own
     * reading order, from the newest releases to a label's catalogue. Not reordered
     * here: the core holds the list, and a second opinion on its order would drift.
     * @returns {Array<[string, string]>}
     */
    get _shelfPills() {
        const shelves = this._isTidal ? this._tidalShelves : this._qobuzShelves;
        return shelves.map((s) => [s.title, s.label]);
    }

    /**
     * @private Tidal's moods as a strip. Their own getter rather than `_shelfPills`:
     * both are Tidal's, and only one is on screen at a time, but they are two different
     * lists and sharing the getter would show one under the other's pill.
     * @returns {Array<[string, string]>}
     */
    get _moodPills() {
        return this._tidalMoods.map((m) => [m.title, m.label]);
    }

    /**
     * @returns {boolean} Whether the source on screen arranges its catalogue by genre.
     * All three do, through the same strip and the same state — only the tree differs.
     *
     * Every source with a Genres pill MUST be listed here. Tidal was not, and the shelf
     * was a dead end: the tree loaded, the grid said "Choose a genre", and the strip
     * that IS the choice never rendered. Nothing caught it because the tests asserted
     * the pills the strip would hold and the request the choice would make, never that
     * the strip appears — which is why {@link _renderGenres} is now exercised per
     * source rather than per getter.
     */
    get _hasGenreShelf() {
        return this._isHighresaudio || this._isQobuz || this._isTidal;
    }

    /**
     * @private The shop categories as a strip, in the order HIGHRESAUDIO asked for:
     * their six named first, then everything else they publish. Nothing is dropped —
     * three of the fourteen are absent from their own plan and all three serve real
     * albums, so hiding them would put catalogue out of reach.
     * @returns {Array<[string, string]>}
     */
    get _categoryPills() {
        return orderByTitle(this._hraCategories, HRA_CATEGORY_ORDER)
            .map((c) => [c.title, c.label]);
    }

    /**
     * @private The record labels as a strip, in the order HIGHRESAUDIO asked for.
     * @returns {Array<[string, string]>}
     */
    get _labelPills() {
        return orderByTitle(this._hraLabels, HRA_LABEL_ORDER).map((l) => [l.title, l.label]);
    }

    /**
     * @private Pick one entry of a shelf's strip — every strip below the filter bar
     * that simply narrows the grid goes through here, so they all behave alike.
     * @param {'_category'|'_label'|'_section'|'_mood'|'_playlistGroup'|'_playlistCategory'|'_playlistGenre'} prop
     *   Where the choice is kept.
     * @param {string} value - The entry's addressing title ('' widens a playlist strip back to All).
     */
    _setEntry(prop, value) {
        if (this[prop] === value) return;   // re-tapping the open entry costs nothing
        this[prop] = value;
        this._load();
    }

    /**
     * @private The playlist strip: which of HRA's trees is on screen, and which of
     * their two groupings of the editorial one. No drill-down — the first two fill the
     * grid straight away; the last two open a strip of their own below.
     */
    _renderPlaylistKinds() {
        if (this._filter !== PLAYLISTS_FILTER) return nothing;
        // Qobuz has the same two first trees and no grouping under them, so it shares
        // this strip rather than getting one of its own.
        const kinds = this._isQobuz ? QOBUZ_PLAYLIST_KINDS
            : this._isTidal ? TIDAL_PLAYLIST_KINDS
                : this._isHighresaudio ? HRA_PLAYLIST_KINDS : null;
        if (!kinds) return nothing;
        return this._renderStrip({
            strip: 'playlists',
            edges: this._playlistEdges,
            pills: kinds,
            active: this._playlistKind,
            pick: (kind) => this._setPlaylistKind(kind),
        });
    }

    /** @returns {boolean} Whether HRA's editorial tree — the one with shelves — is up. */
    get _showsEditorialShelves() {
        return this._isHighresaudio
            && this._filter === HRA_PLAYLISTS_PILL[0]
            && this._playlistKind === PLAYLIST_EDITORIAL;
    }

    /**
     * @returns {boolean} Whether HRA's own selections are on screen, by whichever route
     * — the shelves, or one of their two groupings. What they have in common is the
     * artwork: those are the 2:1 teasers, and the account's own playlists are not.
     */
    get _showsEditorialPlaylists() {
        return this._showsEditorialShelves || this._showsPlaylistGroups;
    }

    /**
     * @returns {string} The word for the grouping on screen, taken from the strip's own
     * label rather than built from the state key. `genre` and `theme` happen to be
     * English words, which is the only reason the key read as prose; a key HRA words
     * differently one day would have been printed raw at the reader.
     */
    get _playlistKindLabel() {
        const kind = HRA_PLAYLIST_KINDS.find(([k]) => k === this._playlistKind);
        return (kind ? kind[1] : this._playlistKind).toLowerCase();
    }

    /**
     * @returns {boolean} Whether Qobuz's editorial tree — the one its categories and
     * genres narrow, and the one drawn with banners — is up. Kept apart from
     * {@link _showsEditorialShelves}, which is HRA's and leads to HRA's own strips.
     */
    get _showsQobuzEditorial() {
        return this._isQobuz
            && this._filter === QOBUZ_PLAYLISTS_PILL[0]
            && this._playlistKind === PLAYLIST_EDITORIAL;
    }

    /** @returns {boolean} Whether a playlist grouping — genre or theme — is up. */
    get _showsPlaylistGroups() {
        return this._isHighresaudio
            && this._filter === HRA_PLAYLISTS_PILL[0]
            && HRA_PLAYLIST_GROUP_KINDS.has(this._playlistKind);
    }

    /**
     * @private The grouping strip: HRA's 9 playlist genres or its 10 themes. It takes
     * the place the shelves hold over the editorial tree — only one of the two can be
     * up — so it shares their controller and their slot.
     *
     * There is no "All" here, unlike the shelves: HRA publishes no unfiltered view of a
     * grouping, and the whole tree is one tap away under Editorial.
     */
    _renderPlaylistGroups() {
        if (!this._showsPlaylistGroups) return nothing;
        return this._renderStrip({
            strip: 'shelves',
            edges: this._shelfEdges,
            pills: (this._hraPlaylistGroups[this._playlistKind] ?? [])
                .map((g) => [g.title, g.label]),
            active: this._playlistGroup,
            pick: (group) => this._setEntry('_playlistGroup', group),
        });
    }

    /**
     * @private The shelf strip, under the two trees and only over the editorial one:
     * 1762 selections in one undifferentiated pile is not a shelf, it is a heap. It
     * sits below rather than replacing the trees, so "Mine" stays one tap away — and
     * it opens on "All", so the grid is already full before anything is chosen.
     *
     * Qobuz's editorial tree (6,716 selections) gets the same strip, built from the
     * categories Qobuz lists — Hi-Res, New Releases, Focus, Moods… —, and none until
     * that list has arrived: "All" alone would be a strip with nothing to choose.
     */
    _renderPlaylistCategories() {
        let pills = null;
        if (this._showsEditorialShelves) pills = HRA_PLAYLIST_CATEGORIES;
        else if (this._showsQobuzEditorial && this._qobuzPlaylistTags.length) {
            pills = [PLAYLIST_ALL_PILL, ...this._qobuzPlaylistTags.map((t) => [t.title, t.label])];
        }
        if (!pills) return nothing;
        return this._renderStrip({
            strip: 'shelves',
            edges: this._shelfEdges,
            pills,
            active: this._playlistCategory,
            pick: (cat) => this._setEntry('_playlistCategory', cat),
        });
    }

    /**
     * @private The genre strip under Qobuz's categories: "All genres", then the
     * thirteen top-level genres of the Genres pill's own tree, which a category
     * crosses with — Jazz in Hi-Res is 89 selections. Top level only: every one of
     * the thirteen holds selections, while sub-genres almost never do (11 of 16
     * sampled held none on 2026-11-16).
     *
     * It borrows the Genres pill's slot and controller: the two strips are never on
     * screen together, since each belongs to its own pill.
     */
    _renderQobuzPlaylistGenres() {
        if (!this._showsQobuzEditorial || !this._genres.length) return nothing;
        return this._renderStrip({
            strip: 'genres',
            edges: this._genreEdges,
            pills: [PLAYLIST_ALL_GENRES_PILL, ...this._genres.map((g) => [g.path, g.title])],
            active: this._playlistGenre,
            pick: (genre) => this._setEntry('_playlistGenre', genre),
        });
    }

    /**
     * @private Switch between a source's playlist trees. Leaving the editorial one
     * takes its shelf — HRA's, or Qobuz's category and genre — with it: coming back to
     * a narrowed tree with no strip on screen to widen it is a dead end.
     * @param {string} kind
     */
    _setPlaylistKind(kind) {
        if (kind === this._playlistKind) return;
        this._playlistKind = kind;
        this._playlistCategory = PLAYLIST_ALL;
        this._playlistGenre = PLAYLIST_ALL;
        // A grouping opens on its first entry, as the categories and labels do: HRA
        // serves no unfiltered view of one, so an empty grid would be all there is
        // until the reader taps. Its list is fetched on the first visit only.
        this._playlistGroup = '';
        if (HRA_PLAYLIST_GROUP_KINDS.has(kind)) {
            const groups = this._hraPlaylistGroups[kind] ?? [];
            if (groups.length) this._playlistGroup = groups[0].title;
            else this._loadHraPlaylistGroups(kind);
        }
        this._load();
    }

    /**
     * @private The genre strip, under the filters and only while Genres is the chosen
     * pill. It drills in place: the list of genres, then that genre and its
     * sub-genres, with a way back to the list at the front.
     */
    _renderGenres() {
        if (!this._hasGenreShelf || this._filter !== GENRES_FILTER) return nothing;
        return this._renderStrip({
            strip: 'genres',
            edges: this._genreEdges,
            pills: this._genrePills,
            active: this._genre,
            pick: (path) => this._setGenre(path),
            // The way out belongs to a strip that was replaced by sub-genres. A genre
            // that has none leaves the list on screen, so there is nowhere to go back to.
            lead: this._genre && (this._topGenre?.subgenres ?? []).length ? html`
                <button
                    class="lib-pill"
                    @click=${() => this._setGenre(null)}
                >← ${HRA_GENRES_PILL[1]}</button>` : nothing,
        });
    }

    render() {
        const { _loading, _error, _loadingMore, _hasMore } = this;

        if (!this.sourceId) return html`<div class="lib-empty">Select a source</div>`;

        const filtered     = this._filtered();
        const recent       = filtered.slice(0, 10);
        const more         = filtered.slice(10);
        const showSentinel = _hasMore;

        // One template for every state, loading and error included: two templates in
        // this slot would each own their DOM, and switching between them would rebuild
        // the filter bar — losing where it was scrolled, which is the whole point of
        // keeping it up.
        // Nothing is chosen yet in the genres: the strip below IS the choice, so the
        // grid says so rather than reporting an absence of albums.
        const awaitingGenre = this._filter === GENRES_FILTER && !this._genre;
        // Same state, one strip lower: a grouping has no unfiltered view either, and
        // its list can still be in flight.
        const awaitingGroup = this._showsPlaylistGroups && !this._playlistGroup;
        // Categories and Labels between the tap and their list landing: no entry is
        // chosen yet, so the album fetch answered [] without asking anyone — but
        // "No albums found" there is a false statement about a request still in
        // flight (review). It reads as Loading because that is what is happening;
        // a list that does not come says why instead (_orSayWhy).
        const awaitingEntry =
            (this._filter === HRA_CATEGORIES_PILL[0] && !this._category)
            || (this._filter === HRA_LABELS_PILL[0] && !this._label)
            || (this._filter === QOBUZ_SHELVES_PILL[0] && !this._category)
            || (this._filter === TIDAL_SHELVES_PILL[0] && !this._category)
            || (this._filter === TIDAL_MOODS_PILL[0] && !this._mood);
        // An Explore page of links has no grid of its own: it leads somewhere.
        const awaitingPage = this._filter === TIDAL_EXPLORE_PILL[0] && !this._section;
        // The account's own playlists lead with a way to make one — even when there is
        // none yet, which is precisely when it is needed.
        const createTile = this._showsOwnPlaylists && canCreatePlaylist(this.sourceId);
        const opened = this._openedPlaylist;

        // An open playlist's page is drawn above the grid, and the grid is hidden rather
        // than dropped: the way back then finds its strips, its cards and their covers
        // where they were, with nothing fetched or drawn again.
        return html`
            ${opened ? html`
                <ag-playlist-page
                    source-id=${this.sourceId}
                    zone-id=${this.zoneId}
                    back-label=${opened.backLabel}
                    ?wide=${opened.wide}
                    .playlist=${opened.playlist}
                    @playlist-back=${this._closePlaylist}
                    @playlist-deleted=${this._closePlaylist}
                ></ag-playlist-page>
            ` : nothing}
            <div class="lib-browse-grid" ?hidden=${Boolean(opened)}>
            ${this._renderFilters()}
            ${this._renderCategories()}
            ${this._renderLabels()}
            ${this._renderQobuzShelves()}
            ${this._renderTidalMoods()}
            ${this._renderExplore()}
            ${this._renderSections()}
            ${this._renderGenres()}
            ${this._renderPlaylistKinds()}
            ${this._renderPlaylistCategories()}
            ${this._renderQobuzPlaylistGenres()}
            ${this._renderPlaylistGroups()}

            ${needsRoonZone(this.sourceId, this.zoneId) ? html`<div class="lib-empty">${ROON_ZONE_NEEDED}</div>`
              : _error ? html`<div class="lib-empty">Error: ${_error}</div>`
              : _loading ? html`<div class="lib-loading">Loading…</div>`
              : awaitingGenre ? html`<div class="lib-empty">Choose a genre</div>`
              : awaitingGroup ? html`<div class="lib-empty">Choose a ${this._playlistKindLabel}</div>`
              : awaitingPage ? html`<div class="lib-empty">${this._explorePills.length
                    ? (this._pageEntry ? 'Choose a section' : 'Choose a page')
                    : 'Loading…'}</div>`
              : html`
                <div class="lib-section-hd">
                    <span class="lib-sh-t">${this._sectionLabel}</span>
                    <span class="lib-sh-more" @click=${() => this.refresh()}>${this._refreshing ? 'Refreshing…' : 'Refresh'}</span>
                </div>
                ${recent.length > 0 || createTile ? html`
                    <div class="lib-album-row">
                        ${createTile ? this._renderNewPlaylistTile() : nothing}
                        ${recent.map(a => this._renderAlbumCard(a))}
                    </div>
                ` : html`
                    <div class="lib-empty ${awaitingEntry ? '' : 'ag-hw-haunt'}">${awaitingEntry ? 'Loading…' : 'No albums found'}</div>
                `}

                ${more.length > 0 ? html`
                    <div class="lib-section-hd">
                        <span class="lib-sh-t">More</span>
                    </div>
                    ${more.map(a => this._renderListRow(a))}
                ` : nothing}

                ${showSentinel  ? html`<div id="lib-browse-sentinel" style="height:1px"></div>` : nothing}
                ${_loadingMore && !this._shortPage ? html`<div class="lib-loading">Loading…</div>` : nothing}

                <div style="height:12px"></div>
              `}
            </div>
        `;
    }
}

customElements.define('ag-library-browse', AgLibraryBrowse);
