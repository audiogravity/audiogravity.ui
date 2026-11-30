/**
 * Unit tests for ag-library-radio.js — AbortController race-condition fix.
 *
 * Tests the AbortController guard logic in isolation, without instantiating
 * the full LitElement component (which has auth/DOM side-effects in jsdom).
 *
 * Covers:
 * - AbortController is created and stored before each search request
 * - A second call aborts the first controller
 * - Results from a cancelled request are ignored (signal.aborted check)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mocked so the component module can be imported without a DOM mount: the tests
// below drive one handler on a bare instance, as ag-library-page.test.js does.
vi.mock('lit', () => ({
    // addController: the component holds a HalloweenController, whose own tests cover it.
    LitElement: class { addController() {} },
    html: (strings, ...values) => ({ strings, values }),
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../radio-api.js', () => ({
    radioSearch: vi.fn(async () => []), radioLibrary: vi.fn(async () => []),
    radioAddToLibrary: vi.fn(async () => ({})), radioAddCustomStation: vi.fn(async () => ({})),
    radioRemoveFromLibrary: vi.fn(async () => ({})), radioFavorites: vi.fn(async () => []),
    radioAddFavorite: vi.fn(async () => ({})), radioRemoveFavorite: vi.fn(async () => ({})),
    radioEditStation: vi.fn(async () => ({})), radioPlay: vi.fn(async () => ({})),
}));
vi.mock('../molecules/ag-radio-card.js', () => ({}));
// Both pull the auth layer in transitively (library-constants → api.js →
// common.js), which redirects when imported outside a signed-in page. Neither is
// touched by the handler under test.
vi.mock('../utils-lit.js', async (importOriginal) => ({
    catalogueErrorMessage: () => 'error',
    // The real one: what a station that does not start shows is under test here.
    radioPlayErrorMessage: (await importOriginal()).radioPlayErrorMessage,
}));
vi.mock('../library-constants.js', () => ({
    RADIO_COUNTRIES: [],
    RADIO_GENRES: [{ tag: '', label: 'All genres' }, { tag: 'jazz', label: 'Jazz' }],
    RADIO_HALLOWEEN_GENRE: { tag: 'halloween', label: '🎃 Halloween' },
}));
// The dialog itself is covered in ui-helpers.test.js; here only the answer matters.
vi.mock('../../ui-helpers.js', () => ({ confirmRemoval: vi.fn(async () => false) }));
// The pane that scrolls is found in the real layout; here only what is asked of it matters.
vi.mock('../../core/keep-in-view.js', () => ({ scrollParent: vi.fn(() => null) }));
vi.mock('../../core/scroll-behavior.js', () => ({ scrollBehavior: () => 'smooth' }));
import { readFileSync } from 'node:fs';
import { flat } from '../../test-utils.js';
import { live } from 'lit/directives/live.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Simulate the _loadSearch guard pattern added by the AbortController fix.
 * This is the exact pattern from ag-library-radio.js:_loadSearch.
 */
async function simulateLoadSearch(state, fetchFn) {
    if (state.searchAbort) state.searchAbort.abort();
    state.searchAbort = new AbortController();
    const { signal } = state.searchAbort;

    state.loading = true;
    try {
        const result = await fetchFn(signal);
        if (signal.aborted) return;            // stale result guard
        state.stations = result;
    } catch (e) {
        if (signal.aborted) return;
        state.error = 'Search failed';
        state.stations = [];
    } finally {
        if (!signal.aborted) state.loading = false;
    }
}

describe('AbortController — race condition guard', () => {
    it('creates a new AbortController on each call', async () => {
        const state = { searchAbort: null, stations: [], loading: false, error: '' };
        const fetch = vi.fn().mockResolvedValue([{ name: 'Station A' }]);

        await simulateLoadSearch(state, fetch);

        expect(state.searchAbort).toBeInstanceOf(AbortController);
        expect(state.stations).toEqual([{ name: 'Station A' }]);
    });

    it('aborts the previous controller when called a second time', async () => {
        const state = { searchAbort: null, stations: [], loading: false, error: '' };

        let firstResolve;
        const firstFetch = () => new Promise(r => { firstResolve = r; });
        const secondFetch = vi.fn().mockResolvedValue([{ name: 'Station B' }]);

        // First call — in flight
        const first = simulateLoadSearch(state, firstFetch);
        const firstController = state.searchAbort;
        const abortSpy = vi.spyOn(firstController, 'abort');

        // Second call — should abort the first
        await simulateLoadSearch(state, secondFetch);

        expect(abortSpy).toHaveBeenCalledOnce();
        expect(state.searchAbort).not.toBe(firstController);
        expect(state.stations).toEqual([{ name: 'Station B' }]);

        // Resolve the first fetch late — its results should be ignored
        firstResolve([{ name: 'Stale Station' }]);
        await first;
        expect(state.stations).toEqual([{ name: 'Station B' }]);
    });

    it('ignores results from a cancelled request (signal.aborted guard)', async () => {
        const state = { searchAbort: null, stations: [{ name: 'Current' }], loading: false, error: '' };

        // Simulate a cancelled fetch: abort before result arrives
        const fetch = async (signal) => {
            signal; // simulate in-flight
            return [{ name: 'Stale' }];
        };

        state.searchAbort = new AbortController();
        state.searchAbort.abort(); // abort immediately

        const { signal } = state.searchAbort;
        const result = await fetch(signal);
        if (!signal.aborted) {
            state.stations = result; // should NOT run
        }

        expect(state.stations).toEqual([{ name: 'Current' }]); // unchanged
    });

    it('clears loading flag after a successful non-aborted search', async () => {
        const state = { searchAbort: null, stations: [], loading: false, error: '' };
        const fetch = vi.fn().mockResolvedValue([]);

        await simulateLoadSearch(state, fetch);

        expect(state.loading).toBe(false);
    });

    it('does not clear loading flag when the request is aborted', async () => {
        const state = { searchAbort: null, stations: [], loading: true, error: '' };

        let firstResolve;
        const firstFetch = () => new Promise(r => { firstResolve = r; });

        // Start first fetch, then immediately abort by starting second
        const first = simulateLoadSearch(state, firstFetch);
        await simulateLoadSearch(state, vi.fn().mockResolvedValue([]));

        // Resolve the aborted first fetch
        firstResolve([]);
        await first;

        // loading was managed by the second call, not the aborted first
        expect(state.loading).toBe(false);
    });
});

/**
 * The debounce guards an external community service: every keystroke used to
 * leave the box, so a few typed words became a burst of catalogue queries.
 * The value is asserted through the real `_scheduleSearch`, taken off the
 * prototype — importing the module itself is impossible here (it pulls in
 * api.js, which demands authentication at import time), and a copy of the
 * timer logic would be free to drift from the component it claims to cover.
 */
describe('search debounce — outbound politeness', () => {
    const SOURCE = readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), 'ag-library-radio.js'),
        'utf8',
    );

    it('waits long enough that ordinary typing does not query per keystroke', () => {
        const declared = SOURCE.match(/_SEARCH_DEBOUNCE_MS\s*=\s*(\d+)/);
        expect(declared).not.toBeNull();
        // 300ms is shorter than the gap between two thumb-typed letters.
        expect(Number(declared[1])).toBeGreaterThanOrEqual(600);
    });

    it('cancels the pending timer before arming a new one', () => {
        // Without the clearTimeout, every keystroke would leave its own timer
        // armed and the burst would simply be deferred rather than collapsed.
        expect(SOURCE).toMatch(/_scheduleSearch\([^)]*\)\s*\{\s*\n\s*clearTimeout\(this\._searchDebounceTimer\)/);
    });
});

/**
 * Leaving the Search tab must leave the search behind with it. The three
 * sub-tabs are internal state on one long-lived component, so nothing tears a
 * pending search down on the way out — `disconnectedCallback` only ever fires
 * when the whole library page goes away.
 *
 * The behaviour is asserted twice over: once against a simulation of the
 * switch/load pair (which can reproduce the timing a source match cannot), and
 * once against the component source (which a simulation cannot keep honest).
 */
describe('leaving the Search tab', () => {
    const SOURCE = readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), 'ag-library-radio.js'),
        'utf8',
    );

    /** Mirror of the component's `_switchView` teardown + `_loadSearch` guards. */
    function makeHost() {
        return {
            view: 'search',
            stations: [],
            loading: false,
            searchAbort: null,
            timer: null,

            scheduleSearch(delayMs, fetchFn) {
                clearTimeout(this.timer);
                this.timer = setTimeout(() => this.loadSearch(fetchFn), delayMs);
            },

            switchView(view, loadFn) {
                if (this.view === view) return;
                clearTimeout(this.timer);
                this.searchAbort?.abort();
                this.loading = false;
                this.view = view;
                loadFn?.();
            },

            async loadSearch(fetchFn) {
                if (this.searchAbort) this.searchAbort.abort();
                this.searchAbort = new AbortController();
                const { signal } = this.searchAbort;
                this.loading = true;
                try {
                    const stations = await fetchFn(signal);
                    if (signal.aborted || this.view !== 'search') return;
                    this.stations = stations;
                } finally {
                    if (!signal.aborted) this.loading = false;
                }
            },
        };
    }

    it('drops a debounce timer armed just before the tab switch', async () => {
        vi.useFakeTimers();
        try {
            const host = makeHost();
            const fetch = vi.fn().mockResolvedValue([{ name: 'Search hit' }]);
            host.scheduleSearch(700, fetch);

            // User taps "My Live Radio" 200ms into the debounce window.
            vi.advanceTimersByTime(200);
            host.switchView('library', () => { host.stations = [{ name: 'Saved station' }]; });

            // Well past the point the timer would have fired.
            vi.advanceTimersByTime(2000);
            await vi.runAllTimersAsync();

            expect(fetch).not.toHaveBeenCalled();
            expect(host.stations).toEqual([{ name: 'Saved station' }]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('discards a search already in flight when the tab changes', async () => {
        const host = makeHost();
        let release;
        const search = host.loadSearch(() => new Promise(r => { release = r; }));

        host.switchView('library', () => { host.stations = [{ name: 'Saved station' }]; });

        release([{ name: 'Search hit' }]);
        await search;

        expect(host.stations).toEqual([{ name: 'Saved station' }]);
    });

    it('lowers the loading flag the aborted search can no longer lower itself', async () => {
        const host = makeHost();
        let release;
        const search = host.loadSearch(() => new Promise(r => { release = r; }));
        expect(host.loading).toBe(true);

        host.switchView('library');

        release([]);
        await search;

        // A stuck flag would leave the new tab showing "Loading…" for ever.
        expect(host.loading).toBe(false);
    });

    it('tears the pending search down in the component itself', () => {
        const switchView = SOURCE.match(/_switchView\(view\)\s*\{[\s\S]*?\n {4}\}/);
        expect(switchView).not.toBeNull();
        expect(switchView[0]).toContain('clearTimeout(this._searchDebounceTimer)');
        expect(switchView[0]).toContain('this._searchAbort?.abort()');
        expect(switchView[0]).toContain('this._loading = false');
    });

    it('guards the search result write by view, as the sibling loaders do', () => {
        // `_loadLibrary` and `_loadFavorites` have always checked `_view` before
        // writing `_stations`; `_loadSearch` was the one that did not.
        expect(SOURCE).toContain("if (signal.aborted || this._view !== 'search') return;");
    });
});

/**
 * A catalogue outage must read as a catalogue outage. The core answers 503 with
 * a listener-worded reason on every route that resolves a station through Radio
 * Browser, and the UI has to pass that reason through rather than substitute a
 * guess of its own.
 */
describe('catalogue failures on membership actions', () => {
    const SOURCE = readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), 'ag-library-radio.js'),
        'utf8',
    );

    it('surfaces the catalogue reason when an add fails', () => {
        // Both `POST /radio/library` and `POST /radio/favorites` share this catch.
        expect(SOURCE).toMatch(/catch \(err\)\s*\{[\s\S]{0,400}?catalogueErrorMessage\(err, cfg\.errMsg\)/);
    });

    it('words a station that will not start with the radio play helper', () => {
        // Not `catalogueErrorMessage`, which calls a 503 without words the
        // catalogue's fault: `/radio/play` also answers 503 for the output.
        const onPlay = SOURCE.match(/_onPlay = async[\s\S]*?\n {4}\};/);
        expect(onPlay).not.toBeNull();
        expect(onPlay[0]).toContain('radioPlayErrorMessage(err)');
        expect(onPlay[0]).not.toContain('catalogueErrorMessage(');
    });
});


describe('ag-library-radio — announcing a station that actually started', () => {
    /*
     * `radio-play` carries the reader's INTENT and fires before the play call
     * resolves. The library page adopts the radio as its browsed source on this
     * signal, so firing it on intent moved the reader onto a radio-shaped tab bar
     * underneath an error message when the station failed to start.
     */
    beforeEach(() => vi.clearAllMocks());

    it('stays quiet when the station does not start', async () => {
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const { radioPlay } = await import('../../radio-api.js');
        radioPlay.mockRejectedValue(new Error('503'));

        // Constructed, not Object.create'd: _onPlay is a bound class FIELD, so it
        // lives on the instance and a bare prototype object does not have it.
        const el = new AgLibraryRadio();
        const seen = [];
        el.dispatchEvent = (e) => seen.push(e.type);

        await el._onPlay({ detail: { station: { uuid: 'u1' } } });

        expect(seen).not.toContain('radio-started');
        expect(el._error).toMatch(/Could not start/);
    });

    it.each([
        ["the box's own HQPlayer holding the DAC", 'HQPlayer Embedded runs on this box and holds its DAC, '
            + 'and HQPlayer is part of the Pro edition. Stop HQPlayer Embedded from Services to play here, '
            + 'or activate a license.'],
        ["a station that plays a streaming service's relay",
            'Full license required. Activate your trial or purchase a license.'],
    ])('shows the core\'s words when the start is refused for want of Pro: %s', async (_, words) => {
        // User decision, 2026-10-16: those refusals are worded for the listener.
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const { radioPlay } = await import('../../radio-api.js');
        radioPlay.mockRejectedValue(Object.assign(new Error(words), { status: 403, detail: words }));
        const el = new AgLibraryRadio();
        const seen = [];
        el.dispatchEvent = (e) => seen.push(e.type);

        await el._onPlay({ detail: { station: { uuid: 'u1' } } });

        expect(el._error).toBe(words);
        expect(seen).not.toContain('radio-started');
    });

    it.each([
        ['HQPlayer Embedded with no output chosen',
            'HQPlayer Embedded has no output yet, so no sound would reach your DAC. Choose one '
            + 'in Config: EDIT CONFIG on its tile, then pick its Audio output.'],
        ['HQPlayer failing to start it, said first by the core',
            'HQPlayer could not start this station. Play failed: Device or resource busy'],
    ])('shows the core\'s words when the output cannot play: %s', async (_, words) => {
        // 2026-11-30: the core words its output 503 for the listener too, and a
        // radio sent to an HQPlayer Embedded with no output read as playing.
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const { radioPlay } = await import('../../radio-api.js');
        radioPlay.mockRejectedValue(Object.assign(new Error(words), { status: 503, detail: words }));
        const el = new AgLibraryRadio();
        el.dispatchEvent = () => {};

        await el._onPlay({ detail: { station: { uuid: 'u1' } } });

        expect(el._error).toBe(words);
    });

    it('announces the station once it plays', async () => {
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const { radioPlay } = await import('../../radio-api.js');
        radioPlay.mockResolvedValue({});

        const el = new AgLibraryRadio();
        const seen = [];
        el.dispatchEvent = (e) => seen.push(e);

        await el._onPlay({ detail: { station: { uuid: 'u1' } } });

        expect(seen.map(e => e.type)).toContain('radio-started');
        expect(seen[0].bubbles).toBe(true);
    });
});

/**
 * Removing a station asks first — the swipe in My Live Radio and in Favorites, and
 * the "more" removal. A swipe carried a little too far, meaning to scroll, used to
 * be enough to lose a station. The plus stays one touch, and so does the star —
 * except when unstarring would erase a station added by hand, address included
 * (user's decisions, 2026-10-09).
 */
describe('ag-library-radio — asking before a station leaves a list', () => {
    const FIP = { uuid: 'fip', name: 'FIP', is_custom: false };
    const MINE = { uuid: 'mine', name: 'My stream', is_custom: true };
    const LOST = 'You added this station by hand: its address will be lost.';

    // clearAllMocks keeps an answer set by mockResolvedValue: put the default back,
    // or a test that sets none inherits the previous test's.
    beforeEach(async () => {
        vi.clearAllMocks();
        (await import('../../ui-helpers.js')).confirmRemoval.mockResolvedValue(false);
    });

    /**
     * A constructed instance showing one list. Constructed, not Object.create'd:
     * the handlers are bound class FIELDS, so they live on the instance.
     */
    async function view(name, stations, { library = [], favorites = [] } = {}) {
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const el = new AgLibraryRadio();
        el._view = name;
        el._stations = [...stations];
        el._libraryUuids = new Set(library);
        el._favoriteUuids = new Set(favorites);
        return el;
    }

    async function mocks() {
        return { ...(await import('../../radio-api.js')), ...(await import('../../ui-helpers.js')) };
    }

    it('keeps a swiped station in My Live Radio when the user cancels', async () => {
        const { confirmRemoval, radioRemoveFromLibrary } = await mocks();
        confirmRemoval.mockResolvedValue(false);
        const el = await view('library', [FIP], { library: ['fip'] });

        await el._onSwipeRemove({ detail: { station: FIP } });

        expect(confirmRemoval).toHaveBeenCalledWith('Remove station', 'FIP', 'My Live Radio', '');
        expect(radioRemoveFromLibrary).not.toHaveBeenCalled();
        expect(el._stations).toEqual([FIP]);
        expect(el._libraryUuids.has('fip')).toBe(true);
    });

    it('removes a swiped station from My Live Radio once confirmed', async () => {
        const { confirmRemoval, radioRemoveFromLibrary, radioRemoveFavorite } = await mocks();
        confirmRemoval.mockResolvedValue(true);
        const el = await view('library', [FIP], { library: ['fip'], favorites: ['fip'] });

        await el._onSwipeRemove({ detail: { station: FIP } });

        expect(radioRemoveFromLibrary).toHaveBeenCalledWith('fip');
        expect(radioRemoveFavorite).not.toHaveBeenCalled();
        expect(el._stations).toEqual([]);
    });

    it('asks in Favorites too, naming Favorites, and removes only the favourite', async () => {
        const { confirmRemoval, radioRemoveFromLibrary, radioRemoveFavorite } = await mocks();
        confirmRemoval.mockResolvedValue(true);
        const el = await view('favorites', [FIP], { library: ['fip'], favorites: ['fip'] });

        await el._onSwipeRemove({ detail: { station: FIP } });

        expect(confirmRemoval).toHaveBeenCalledWith('Remove station', 'FIP', 'Favorites', '');
        expect(radioRemoveFavorite).toHaveBeenCalledWith('fip');
        expect(radioRemoveFromLibrary).not.toHaveBeenCalled();
    });

    it('keeps a swiped favourite when the user cancels', async () => {
        const { confirmRemoval, radioRemoveFavorite } = await mocks();
        confirmRemoval.mockResolvedValue(false);
        const el = await view('favorites', [FIP], { favorites: ['fip'] });

        await el._onSwipeRemove({ detail: { station: FIP } });

        expect(radioRemoveFavorite).not.toHaveBeenCalled();
        expect(el._stations).toEqual([FIP]);
    });

    it('asks before "Remove from My Live Radio", and does nothing on cancel', async () => {
        const { confirmRemoval, radioRemoveFromLibrary } = await mocks();
        confirmRemoval.mockResolvedValue(false);
        const el = await view('library', [FIP], { library: ['fip'] });

        await el._onLibraryToggle({ detail: { station: FIP, in_library: false } });

        expect(confirmRemoval).toHaveBeenCalledWith('Remove station', 'FIP', 'My Live Radio', '');
        expect(radioRemoveFromLibrary).not.toHaveBeenCalled();
    });

    it('removes from My Live Radio once "Remove" is confirmed', async () => {
        const { confirmRemoval, radioRemoveFromLibrary } = await mocks();
        confirmRemoval.mockResolvedValue(true);
        const el = await view('library', [FIP], { library: ['fip'] });

        await el._onLibraryToggle({ detail: { station: FIP, in_library: false } });

        expect(radioRemoveFromLibrary).toHaveBeenCalledWith('fip');
        expect(el._libraryUuids.has('fip')).toBe(false);
    });

    it('adds with the plus at once, without asking', async () => {
        const { confirmRemoval, radioAddToLibrary } = await mocks();
        const el = await view('search', [FIP]);

        await el._onLibraryToggle({ detail: { station: FIP, in_library: true } });

        expect(confirmRemoval).not.toHaveBeenCalled();
        expect(radioAddToLibrary).toHaveBeenCalledWith('fip');
    });

    it('leaves the star one touch for a catalogue station: no question', async () => {
        const { confirmRemoval, radioRemoveFavorite } = await mocks();
        const el = await view('favorites', [FIP], { favorites: ['fip'] });

        await el._onFavoriteToggle({ detail: { station: FIP, favorite: false } });

        expect(confirmRemoval).not.toHaveBeenCalled();
        expect(radioRemoveFavorite).toHaveBeenCalledWith('fip');
    });

    it('warns that a station added by hand loses its address when it leaves its last list', async () => {
        const { confirmRemoval } = await mocks();
        const library = await view('library', [MINE], { library: ['mine'] });
        await library._onSwipeRemove({ detail: { station: MINE } });
        expect(confirmRemoval).toHaveBeenLastCalledWith('Remove station', 'My stream', 'My Live Radio', LOST);

        const favorites = await view('favorites', [MINE], { favorites: ['mine'] });
        await favorites._onSwipeRemove({ detail: { station: MINE } });
        expect(confirmRemoval).toHaveBeenLastCalledWith('Remove station', 'My stream', 'Favorites', LOST);
    });

    it('does not warn while the other list still holds the station', async () => {
        const { confirmRemoval } = await mocks();
        const el = await view('library', [MINE], { library: ['mine'], favorites: ['mine'] });

        await el._onSwipeRemove({ detail: { station: MINE } });

        expect(confirmRemoval).toHaveBeenCalledWith('Remove station', 'My stream', 'My Live Radio', '');
    });

    it('asks before the star erases a station added by hand, and keeps it on cancel', async () => {
        const { confirmRemoval, radioRemoveFavorite } = await mocks();
        const el = await view('favorites', [MINE], { favorites: ['mine'] });

        await el._onFavoriteToggle({ detail: { station: MINE, favorite: false } });

        expect(confirmRemoval).toHaveBeenCalledWith('Remove station', 'My stream', 'Favorites', LOST);
        expect(radioRemoveFavorite).not.toHaveBeenCalled();
        expect(el._stations).toEqual([MINE]);
    });

    it('lets the star erase it once confirmed', async () => {
        const { confirmRemoval, radioRemoveFavorite } = await mocks();
        confirmRemoval.mockResolvedValue(true);
        const el = await view('favorites', [MINE], { favorites: ['mine'] });

        await el._onFavoriteToggle({ detail: { station: MINE, favorite: false } });

        expect(radioRemoveFavorite).toHaveBeenCalledWith('mine');
        expect(el._stations).toEqual([]);
    });

    it('leaves the star one touch for a station added by hand that My Live Radio still holds', async () => {
        const { confirmRemoval, radioRemoveFavorite } = await mocks();
        const el = await view('favorites', [MINE], { library: ['mine'], favorites: ['mine'] });

        await el._onFavoriteToggle({ detail: { station: MINE, favorite: false } });

        expect(confirmRemoval).not.toHaveBeenCalled();
        expect(radioRemoveFavorite).toHaveBeenCalledWith('mine');
    });

    it('stars at once, whatever the station', async () => {
        // No membership known (as after a failed load): starring a station added by
        // hand must still not ask — only unstarring can lose an address.
        const { confirmRemoval, radioAddFavorite } = await mocks();
        const el = await view('library', [MINE]);

        await el._onFavoriteToggle({ detail: { station: MINE, favorite: true } });

        expect(confirmRemoval).not.toHaveBeenCalled();
        expect(radioAddFavorite).toHaveBeenCalledWith('mine');
    });
});

describe('the lossless filter', () => {
    beforeEach(() => vi.clearAllMocks());

    it('asks the core for lossless stations when the box is ticked', async () => {
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const { radioSearch } = await import('../../radio-api.js');
        radioSearch.mockResolvedValue({ stations: [] });
        const el = new AgLibraryRadio();
        el._view = 'search';
        el._searchQuery = 'jazz';
        el._searchLossless = true;
        await el._loadSearch();
        expect(radioSearch).toHaveBeenCalledWith(expect.objectContaining({ q: 'jazz', lossless_only: true }));
        expect(radioSearch.mock.calls[0][0]).not.toHaveProperty('hi_res_only');
    });

    it('says the box is checking the streams while a lossless search runs', async () => {
        // The first one reads the start of every station listed as OGG: seconds.
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const el = new AgLibraryRadio();
        el._view = 'search';
        el._loading = true;
        el._searchLossless = true;
        expect(JSON.stringify(el._renderBody())).toContain("Checking each station's stream");
        el._searchLossless = false;
        expect(JSON.stringify(el._renderBody())).toContain('Loading');
    });
});

describe('the Halloween stations, on 31 October', () => {
    beforeEach(() => vi.clearAllMocks());

    /** A Search tab, on Halloween or not (what HalloweenController would say). */
    async function searchTab(halloween) {
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const el = new AgLibraryRadio();
        el._view = 'search';
        el._halloween.on = halloween;
        return el;
    }

    it('offers neither the button nor the genre on another day', async () => {
        const controls = JSON.stringify((await searchTab(false))._renderSearchControls());
        expect(controls).not.toContain('lib-radio-halloween');
        expect(controls).not.toContain('halloween');
    });

    it('offers a button above the search, and the genre among the others, on the day', async () => {
        const template = (await searchTab(true))._renderSearchControls();
        const controls = JSON.stringify(template);
        expect(controls).toContain('action-btn compact lib-radio-halloween');
        // The label twice: on the button, and on the genre's option.
        expect(controls.split('🎃 Halloween')).toHaveLength(3);
        // The template's first slot, the search field after it: the button comes first.
        expect(JSON.stringify(template.values[0])).toContain('lib-radio-halloween');
        expect(template.strings[1]).toContain('lib-radio-search-input');
    });

    it('lists every station tagged halloween, whatever was typed or chosen before', async () => {
        const { radioSearch } = await import('../../radio-api.js');
        radioSearch.mockResolvedValue({ stations: [{ uuid: 'a', name: 'HalloweenRadio.com Cauldron' }] });
        const el = await searchTab(true);
        el._searchQuery = 'jazz';
        el._searchCountry = 'FR';
        el._searchLossless = true;
        el._onHalloweenStations();
        await vi.waitFor(() => expect(el._loading).toBe(false));
        expect(radioSearch).toHaveBeenCalledTimes(1);
        const asked = radioSearch.mock.calls[0][0];
        expect(asked.tag).toBe('halloween');
        expect(asked.q).toBeUndefined();
        expect(asked.country_code).toBeUndefined();
        expect(asked.lossless_only).toBeUndefined();
        expect(el._stations).toHaveLength(1);
        // The fields say so too: the query emptied, the genre the one chosen.
        expect(el._searchQuery).toBe('');
        expect(el._searchGenre).toBe('halloween');
        // And the two lists show it whatever was picked by hand before: their value is bound
        // to the search, live — an option once picked ignores `selected` (code review, 2026-10-27).
        const template = el._renderSearchControls();
        const lists = template.strings
            .map((part, i) => (part.trimEnd().endsWith('<select class="lib-radio-filter" .value=') ? template.values[i] : null))
            .filter(Boolean);
        expect(lists.map((binding) => binding.values[0])).toEqual(['', 'halloween']);
        for (const binding of lists) expect(binding._$litDirective$).toBe(live('')._$litDirective$);
    });

    it('keeps the genre in the list while it is still chosen after midnight', async () => {
        const el = await searchTab(false);
        el._searchGenre = 'halloween';
        const controls = JSON.stringify(el._renderSearchControls());
        // The option's label, once: the button is gone with the day.
        expect(controls.split('🎃 Halloween')).toHaveLength(2);
        expect(controls).not.toContain('lib-radio-halloween');
    });
});

describe('ag-library-radio — Edit station, from Favorites too, and in sight', () => {
    /*
     * Every card of My Live Radio and Favorites offers Edit station, but the form was
     * drawn by My Live Radio's header alone: in Favorites the tap opened it unseen.
     * And above a long list it opened out of sight (Chromium, 2026-11-14).
     */
    const FAVOURITE = { uuid: 'uuid-99', name: 'Station 99', url: 'https://stream.example/99',
                        favicon: '', tags: 'jazz' };
    const OTHER = { ...FAVOURITE, uuid: 'uuid-7', name: 'Station 7' };

    beforeEach(() => vi.clearAllMocks());

    /** A constructed instance showing one list: its handlers are bound class fields. */
    async function radio(name) {
        const { AgLibraryRadio } = await import('./ag-library-radio.js');
        const el = new AgLibraryRadio();
        el._view = name;
        el._stations = [FAVOURITE];
        return el;
    }

    it('opens the edit form in Favorites, filled with the station', async () => {
        const el = await radio('favorites');

        el._onCardEdit({ detail: { station: FAVOURITE } });

        const text = flat(el.render());
        expect(text).toContain('lib-radio-custom-form');
        expect(text).toContain('Edit station');
        expect(text).toContain('Station 99');
        expect(text).toContain('Update');
    });

    it('draws no form in Favorites until Edit is tapped, and no Add there', async () => {
        const text = flat((await radio('favorites')).render());
        expect(text).not.toContain('lib-radio-custom-form');
        expect(text).not.toContain('Add custom station');
        expect(flat((await radio('library')).render())).toContain('+ Add custom station');
    });

    it('saves an edit made in Favorites, then shows Favorites again', async () => {
        const api = await import('../../radio-api.js');
        api.radioFavorites.mockResolvedValueOnce([{ station: { ...FAVOURITE, name: 'Renamed' } }]);
        const el = await radio('favorites');
        el._onCardEdit({ detail: { station: FAVOURITE } });
        el._updateCustomField('title', 'Renamed');

        await el._submitCustomForm({ preventDefault() {} });

        expect(api.radioEditStation).toHaveBeenCalledWith('uuid-99',
            expect.objectContaining({ title: 'Renamed', url: 'https://stream.example/99' }));
        expect(api.radioFavorites).toHaveBeenCalledTimes(1);
        expect(api.radioLibrary).not.toHaveBeenCalled();
        expect(el._customFormOpen).toBe(false);
        expect(el._stations.map((s) => s.name)).toEqual(['Renamed']);
    });

    it('reloads My Live Radio after an edit made there', async () => {
        const api = await import('../../radio-api.js');
        const el = await radio('library');
        el._onCardEdit({ detail: { station: FAVOURITE } });

        await el._submitCustomForm({ preventDefault() {} });

        expect(api.radioLibrary).toHaveBeenCalledTimes(1);
        expect(api.radioFavorites).not.toHaveBeenCalled();
    });

    it('closes an open form when the tab changes: an Edit begun in Favorites stays there', async () => {
        const el = await radio('favorites');
        el._onCardEdit({ detail: { station: FAVOURITE } });

        el._switchView('library');

        expect(el._customFormOpen).toBe(false);
        expect(el._customEditUuid).toBeNull();
        expect(flat(el.render())).not.toContain('lib-radio-custom-form');
    });

    it('brings the form into sight after each Edit, by taking its pane back to the top', async () => {
        const { scrollParent } = await import('../../core/keep-in-view.js');
        const pane = { scrollTo: vi.fn() };
        scrollParent.mockReturnValue(pane);
        const el = await radio('favorites');
        const form = {};
        el.renderRoot = { querySelector: vi.fn(() => form) };

        el._onCardEdit({ detail: { station: FAVOURITE } });
        el.updated(new Map([['_customForm', {}]]));
        expect(el.renderRoot.querySelector).toHaveBeenCalledWith('.lib-radio-custom-form');
        expect(scrollParent).toHaveBeenCalledWith(form, 'y');
        expect(pane.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

        // The same station again, after the reader scrolled: nothing else changes, and
        // the form is brought back all the same.
        el._onCardEdit({ detail: { station: FAVOURITE } });
        el.updated(new Map([['_customForm', {}]]));
        expect(pane.scrollTo).toHaveBeenCalledTimes(2);

        // Typing, or any other update, leaves the pane where the reader put it.
        el._updateCustomField('title', 'typing');
        el.updated(new Map([['_customForm', {}]]));
        el.updated(new Map([['_stations', []]]));
        expect(pane.scrollTo).toHaveBeenCalledTimes(2);
    });

    it('moves nothing for Add, at the top already, nor where no pane scrolls', async () => {
        const { scrollParent } = await import('../../core/keep-in-view.js');
        const el = await radio('library');
        el.renderRoot = { querySelector: vi.fn(() => ({})) };

        el._openCustomForm();
        el.updated(new Map([['_customFormOpen', false]]));
        expect(scrollParent).not.toHaveBeenCalled();

        scrollParent.mockReturnValue(null);   // a short list: nothing scrolls
        el._onCardEdit({ detail: { station: FAVOURITE } });
        expect(() => el.updated(new Map([['_customForm', {}]]))).not.toThrow();
    });

    it('closes the form when its station leaves the list shown', async () => {
        const api = await import('../../radio-api.js');
        const el = await radio('favorites');
        el._favoriteUuids = new Set(['uuid-99']);
        el._onCardEdit({ detail: { station: FAVOURITE } });

        await el._toggleMembership('favorite', FAVOURITE, false);

        expect(api.radioRemoveFavorite).toHaveBeenCalledWith('uuid-99');
        expect(el._stations).toEqual([]);
        expect(el._customFormOpen).toBe(false);
    });

    it('keeps it open when the station leaves the other list only', async () => {
        const el = await radio('favorites');
        el._libraryUuids = new Set(['uuid-99']);
        el._onCardEdit({ detail: { station: FAVOURITE } });

        await el._toggleMembership('library', FAVOURITE, false);

        expect(el._stations).toEqual([FAVOURITE]);
        expect(el._customFormOpen).toBe(true);
    });

    it('leaves the next form open when a save succeeds after the reader moved on', async () => {
        const api = await import('../../radio-api.js');
        let finish;
        api.radioEditStation.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
        const el = await radio('favorites');
        el._onCardEdit({ detail: { station: FAVOURITE } });
        const saving = el._submitCustomForm({ preventDefault() {} });

        el._switchView('library');                        // the reader moves on…
        el._onCardEdit({ detail: { station: OTHER } });   // …and edits another station
        finish({});
        await saving;

        expect(el._customFormOpen).toBe(true);
        expect(el._customEditUuid).toBe('uuid-7');
        expect(el._customSaving).toBe(false);
    });

    it("lets a save that ends after the reader moved on leave the next form, and that tab, alone", async () => {
        const api = await import('../../radio-api.js');
        let finish;
        api.radioEditStation.mockImplementationOnce(() => new Promise((resolve, reject) => {
            finish = { resolve, reject };
        }));
        const el = await radio('favorites');
        el._onCardEdit({ detail: { station: FAVOURITE } });
        const saving = el._submitCustomForm({ preventDefault() {} });

        el._switchView('library');                        // the reader moves on…
        el._onCardEdit({ detail: { station: OTHER } });   // …and edits another station
        finish.reject(Object.assign(new Error('404'), { detail: 'Station uuid-99 not saved' }));
        await saving;

        expect(el._customFormOpen).toBe(true);
        expect(el._customEditUuid).toBe('uuid-7');
        expect(el._error).toBe('');
        expect(el._customSaving).toBe(false);
    });

    it('closes the form it saved, and shows its failure, when the reader stayed', async () => {
        const api = await import('../../radio-api.js');
        api.radioEditStation.mockRejectedValueOnce(Object.assign(new Error('503'), { detail: 'The box could not save it' }));
        const el = await radio('favorites');
        el._onCardEdit({ detail: { station: FAVOURITE } });

        await el._submitCustomForm({ preventDefault() {} });

        expect(el._error).toBe('The box could not save it');
        expect(el._customFormOpen).toBe(true);
    });
});
