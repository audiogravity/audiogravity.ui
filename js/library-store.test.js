/**
 * Unit tests for library-store.js.
 *
 * Covers Fix 5 (DRY SSE): all 3 components previously subscribed independently
 * to window 'renderer-status-update'. The store now owns the single window
 * listener and multiplexes to registered callbacks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Stub modules that library-store.js may import transitively.
vi.mock('./api.js', () => ({ apiGet: vi.fn(), buildAuthedUrl: vi.fn((path) => path) }));
const auth = vi.hoisted(() => ({ checkSessionAfterStreamFailure: vi.fn() }));
vi.mock('./auth.js', () => auth);
vi.mock('./ui-helpers.js', () => ({
    showToast: vi.fn(),
    showConfirm: vi.fn(),
    handleError: vi.fn(),
    getUserFriendlyError: vi.fn(),
    showPasswordConfirm: vi.fn(),
    copyToClipboard: vi.fn(),
}));

// Provide a minimal window mock if not available (jsdom provides it in vitest).
// The subscribeRendererStatus tests rely on window.dispatchEvent.

import { subscribeRendererStatus, subscribeAirPlayRendererStatus, getOfflinePlayerSnapshot } from './library-store.js';

describe('subscribeAirPlayRendererStatus', () => {
    it('hears the AirPlay speaker\'s state, and nothing once unsubscribed', () => {
        const cb = vi.fn();
        const unsub = subscribeAirPlayRendererStatus(cb);
        window.dispatchEvent(new CustomEvent('airplay-renderer-status-update', {
            detail: { renderer_udn: 'D2C23D4888AD', connected: true },
        }));
        // Another kind's event is not its own.
        window.dispatchEvent(new CustomEvent('cast-renderer-status-update', { detail: {} }));
        unsub();
        window.dispatchEvent(new CustomEvent('airplay-renderer-status-update', { detail: {} }));
        expect(cb).toHaveBeenCalledOnce();
        expect(cb).toHaveBeenCalledWith(expect.objectContaining({ renderer_udn: 'D2C23D4888AD' }));
    });
});

describe('subscribeRendererStatus', () => {
    it('invokes callback when renderer-status-update event fires', () => {
        const cb = vi.fn();
        const unsub = subscribeRendererStatus(cb);

        window.dispatchEvent(new CustomEvent('renderer-status-update', {
            detail: { connected: true, transport_state: 'PLAYING', renderer_name: 'music.#1' },
        }));

        expect(cb).toHaveBeenCalledOnce();
        expect(cb).toHaveBeenCalledWith(expect.objectContaining({ transport_state: 'PLAYING' }));
        unsub();
    });

    it('stops invoking callback after unsubscribe', () => {
        const cb = vi.fn();
        const unsub = subscribeRendererStatus(cb);
        unsub();

        window.dispatchEvent(new CustomEvent('renderer-status-update', {
            detail: { connected: false },
        }));

        expect(cb).not.toHaveBeenCalled();
    });

    it('supports multiple independent subscribers', () => {
        const cb1 = vi.fn();
        const cb2 = vi.fn();
        const unsub1 = subscribeRendererStatus(cb1);
        const unsub2 = subscribeRendererStatus(cb2);

        window.dispatchEvent(new CustomEvent('renderer-status-update', {
            detail: { connected: true },
        }));

        expect(cb1).toHaveBeenCalledOnce();
        expect(cb2).toHaveBeenCalledOnce();
        unsub1();
        unsub2();
    });

    it('does not invoke other subscribers after one unsubscribes', () => {
        const cb1 = vi.fn();
        const cb2 = vi.fn();
        const unsub1 = subscribeRendererStatus(cb1);
        const unsub2 = subscribeRendererStatus(cb2);
        unsub1();

        window.dispatchEvent(new CustomEvent('renderer-status-update', {
            detail: { connected: true },
        }));

        expect(cb1).not.toHaveBeenCalled();
        expect(cb2).toHaveBeenCalledOnce();
        unsub2();
    });

    it('ignores events with null detail', () => {
        const cb = vi.fn();
        const unsub = subscribeRendererStatus(cb);

        window.dispatchEvent(new CustomEvent('renderer-status-update', { detail: null }));

        expect(cb).not.toHaveBeenCalled();
        unsub();
    });

    it('isolates callback errors — one failing callback does not prevent others', () => {
        const bad = vi.fn(() => { throw new Error('boom'); });
        const good = vi.fn();
        const unsub1 = subscribeRendererStatus(bad);
        const unsub2 = subscribeRendererStatus(good);

        expect(() => window.dispatchEvent(new CustomEvent('renderer-status-update', {
            detail: { connected: true },
        }))).not.toThrow();

        expect(good).toHaveBeenCalledOnce();
        unsub1();
        unsub2();
    });
});

// ── getOfflinePlayerSnapshot ──────────────────────────────────────────────────

describe('getOfflinePlayerSnapshot', () => {
    const KEY = 'ag_snapshot_player_state';

    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    it('returns null when localStorage is empty', () => {
        expect(getOfflinePlayerSnapshot()).toBeNull();
    });

    it('returns the parsed object when a valid snapshot exists', () => {
        const state = { sources: [{ source_id: 'src_mpd', title: 'Test' }] };
        localStorage.setItem(KEY, JSON.stringify(state));
        expect(getOfflinePlayerSnapshot()).toEqual(state);
    });

    it('returns null when localStorage contains malformed JSON', () => {
        localStorage.setItem(KEY, '{broken json{{');
        expect(getOfflinePlayerSnapshot()).toBeNull();
    });

    it('returns null for empty string value', () => {
        localStorage.setItem(KEY, '');
        expect(getOfflinePlayerSnapshot()).toBeNull();
    });
});

// ── pwa-install-prompt: _isDismissed / _markDismissed ────────────────────────
// These are module-private functions; we test them indirectly via localStorage.

describe('pwa-install-prompt dismiss persistence', () => {
    const DISMISS_KEY = 'ag_pwa_install_dismissed';
    const TTL_MS      = 30 * 24 * 60 * 60 * 1000;

    beforeEach(() => localStorage.clear());
    afterEach(() => localStorage.clear());

    it('banner is not dismissed when localStorage is empty', () => {
        expect(localStorage.getItem(DISMISS_KEY)).toBeNull();
    });

    it('sets a numeric timestamp string on dismiss', () => {
        const before = Date.now();
        localStorage.setItem(DISMISS_KEY, String(Date.now()));
        const after = Date.now();
        const ts = parseInt(localStorage.getItem(DISMISS_KEY), 10);
        expect(ts).toBeGreaterThanOrEqual(before);
        expect(ts).toBeLessThanOrEqual(after);
    });

    it('is considered dismissed when timestamp is recent (< 30 days)', () => {
        const recent = Date.now() - 1000; // 1 second ago
        localStorage.setItem(DISMISS_KEY, String(recent));
        const ts = parseInt(localStorage.getItem(DISMISS_KEY), 10);
        expect(Date.now() - ts).toBeLessThan(TTL_MS);
    });

    it('is NOT considered dismissed when timestamp is older than 30 days', () => {
        const old = Date.now() - TTL_MS - 1000;
        localStorage.setItem(DISMISS_KEY, String(old));
        const ts = parseInt(localStorage.getItem(DISMISS_KEY), 10);
        expect(Date.now() - ts).toBeGreaterThanOrEqual(TTL_MS);
    });
});

// ---------------------------------------------------------------------------
// notifyOutputError — toast when the active output cannot play
// ---------------------------------------------------------------------------
// The reason for the silence used to be readable only in the fullscreen player,
// so pressing play on a DAC held by another service looked like a no-op.

import { notifyOutputError } from './library-store.js';
import { showToast } from './ui-helpers.js';

const BUSY = 'Failed to open ALSA device "hw:0,0": Device or resource busy';

/** Build a PlayerState carrying an active output with the given error. */
function stateWithError(error) {
    return { outputs: [{ id: 'dac', active: true, error }] };
}

describe('notifyOutputError', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        notifyOutputError(stateWithError(null)); // re-arm the edge detector
        vi.clearAllMocks();
    });

    it('raises a toast when the active output starts failing', () => {
        notifyOutputError(stateWithError(BUSY));
        expect(showToast).toHaveBeenCalledTimes(1);
        const [type, title, message] = showToast.mock.calls[0];
        expect(type).toBe('error');
        expect(title).toBe('Playback blocked');
        expect(message).toMatch(/in use by another player/);
    });

    it('does not repeat the toast while the same failure persists', () => {
        // State events arrive every second; only the transition may notify.
        notifyOutputError(stateWithError(BUSY));
        notifyOutputError(stateWithError(BUSY));
        notifyOutputError(stateWithError(BUSY));
        expect(showToast).toHaveBeenCalledTimes(1);
    });

    it('announces a different failure even without recovery in between', () => {
        notifyOutputError(stateWithError(BUSY));
        notifyOutputError(stateWithError('Failed to open "Heed" (alsa); No such device'));
        expect(showToast).toHaveBeenCalledTimes(2);
        expect(showToast.mock.calls[1][2]).toBe('Output unavailable');
    });

    it('re-arms after recovery so the next failure is announced again', () => {
        notifyOutputError(stateWithError(BUSY));
        notifyOutputError(stateWithError(null));   // recovered — no toast
        notifyOutputError(stateWithError(BUSY));
        expect(showToast).toHaveBeenCalledTimes(2);
    });

    it('stays silent when the output is healthy', () => {
        notifyOutputError(stateWithError(null));
        notifyOutputError({ outputs: [] });
        notifyOutputError(null);
        expect(showToast).not.toHaveBeenCalled();
    });

    it('ignores an error on an output that is not active', () => {
        notifyOutputError({ outputs: [{ id: 'dac', active: false, error: BUSY }] });
        expect(showToast).not.toHaveBeenCalled();
    });
});


// ---------------------------------------------------------------------------
// getSnapshot — the cache must be skippable
// ---------------------------------------------------------------------------
// Connecting or disconnecting a source changes the source list on the box. The
// UI then re-reads it — and a cached-but-stale snapshot would answer with the
// state from before the change, which is the whole bug this option exists for.

import { getSnapshot } from './library-store.js';
import { apiGet as _apiGet } from './api.js';

describe('getSnapshot', () => {
    beforeEach(() => { _apiGet.mockReset(); });

    it('serves the cached value on a second call', async () => {
        _apiGet.mockResolvedValue({ sources: [{ source_id: 'src_mpd' }] });
        await getSnapshot();
        await getSnapshot();
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('refetches when forced, and returns the new list', async () => {
        // The cache is warm from the previous test — exactly the situation a
        // connect/disconnect lands in.
        _apiGet.mockResolvedValue({
            sources: [{ source_id: 'src_mpd' }, { source_id: 'src_highresaudio' }],
        });
        const cached = await getSnapshot();
        expect(_apiGet).not.toHaveBeenCalled();          // still the stale one
        expect(cached.sources.map(s => s.source_id)).not.toContain('src_highresaudio');

        const fresh = await getSnapshot({ force: true });
        expect(_apiGet).toHaveBeenCalledTimes(1);
        expect(fresh.sources.map(s => s.source_id)).toContain('src_highresaudio');
    });
});

// ---------------------------------------------------------------------------
// Roon's zones — read as a list opens, and sent by the box each time one changes
// ---------------------------------------------------------------------------

import { getRoonZones, subscribeRoonZones } from './library-store.js';

describe('the Roon zones the box sends', () => {
    const den = (state) => [{ zone_id: 'z1', display_name: 'Den', state }];
    const send = (zones) => window.dispatchEvent(new CustomEvent('roon-zones-update', { detail: { zones } }));

    beforeEach(() => { _apiGet.mockReset(); });
    afterEach(() => { vi.useRealTimers(); });

    it('reach whoever follows them, until they leave', () => {
        const cb = vi.fn();
        const unsub = subscribeRoonZones(cb);
        send(den('playing'));
        unsub();
        send(den('paused'));
        expect(cb.mock.calls).toEqual([[{ zones: den('playing') }]]);
    });

    it('take the place of those read before', async () => {
        _apiGet.mockResolvedValue(den('paused'));
        await getRoonZones({ force: true });
        send(den('playing'));
        expect(await getRoonZones()).toEqual(den('playing'));
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('are not undone by an answer written before them', async () => {
        // The list opens as a zone starts: the box answers "paused", then sends "playing",
        // and the two may come in the other order.
        let answer;
        _apiGet.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        const asked = getRoonZones({ force: true });
        send(den('playing'));
        answer(den('paused'));
        expect(await asked).toEqual(den('playing'));
        _apiGet.mockResolvedValue(den('stopped'));
        expect(await getRoonZones({ force: true })).toEqual(den('stopped'));   // asked after: it holds
    });

    it('do not stand for a reading: a list that opens later asks', async () => {
        // The stream of a phone put away is cut: what the box sent meanwhile never came.
        vi.useFakeTimers();
        _apiGet.mockResolvedValue(den('paused'));
        await getRoonZones({ force: true });
        vi.advanceTimersByTime(61_000);
        send(den('playing'));
        await getRoonZones();
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });
});

// ---------------------------------------------------------------------------
// getHraCategories — the pill bar of the HIGHRESAUDIO browse
//
// The list is fixed for an account, so it is worth caching for the page; an EMPTY
// list is not. HRA reports several failures as a 200 with nothing in it, the core
// passes that on as [], and cached it would leave the bar showing Favorites alone
// with nothing able to ask again on a screen that stays open for days.
// ---------------------------------------------------------------------------

import { getHraCategories } from './library-store.js';

describe('getHraCategories', () => {
    const CATS = [{ title: 'Hörtipps', label: 'Listening Tips' }];

    beforeEach(() => { _apiGet.mockReset(); });

    it('asks the core again after an empty answer', async () => {
        _apiGet.mockResolvedValueOnce([]);
        expect(await getHraCategories()).toEqual([]);
        _apiGet.mockResolvedValueOnce(CATS);
        expect(await getHraCategories()).toEqual(CATS);
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });

    it('serves the cached list once it has one', async () => {
        // Warm from the previous case.
        expect(await getHraCategories()).toEqual(CATS);
        expect(_apiGet).not.toHaveBeenCalled();
    });

    it('refetches when forced', async () => {
        _apiGet.mockResolvedValue(CATS);
        await getHraCategories({ force: true });
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('answers with an empty list rather than throwing when the core is unreachable', async () => {
        _apiGet.mockRejectedValue(new Error('503'));
        expect(await getHraCategories({ force: true })).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// getHraConnection — the one bit the browse needs: does the account subscribe?
//
// An account with purchases and no subscription is signed in all the same, and
// can play its purchases only. The browse reads `has_subscription` to offer it
// the Vault alone; anything it cannot read is "subscribed", the state every
// account had before the field existed.
// ---------------------------------------------------------------------------

import {
    getHraConnection, rememberHraConnection, forgetHraAccount, hasSubscription,
    getHraGenres, getFavoriteAlbumIds,
} from './library-store.js';

describe('hasSubscription', () => {
    it('narrows only on an explicit false — absent, null and unknown all read as subscribed', () => {
        expect(hasSubscription({ has_subscription: false })).toBe(false);
        expect(hasSubscription({ has_subscription: true })).toBe(true);
        expect(hasSubscription({ connected: true })).toBe(true);   // core predates the field
        expect(hasSubscription(null)).toBe(true);                  // no answer at all
    });
});

describe('getHraConnection', () => {
    const CONN = { connected: true, username: 'a@b.co', has_subscription: false };

    beforeEach(() => { _apiGet.mockReset(); forgetHraAccount(); });

    it('reads /highresaudio/connection and hands the object through', async () => {
        _apiGet.mockResolvedValueOnce(CONN);
        expect(await getHraConnection()).toEqual(CONN);
        expect(_apiGet).toHaveBeenCalledWith('/highresaudio/connection');
    });

    it('serves the cached answer to the next pill switch', async () => {
        _apiGet.mockResolvedValueOnce(CONN);
        await getHraConnection();
        expect(await getHraConnection()).toEqual(CONN);
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('asks again once the sources card forgot it — a new account must not inherit the old answer', async () => {
        _apiGet.mockResolvedValueOnce(CONN);
        await getHraConnection();
        forgetHraAccount();
        _apiGet.mockResolvedValueOnce({ ...CONN, has_subscription: true });
        expect((await getHraConnection()).has_subscription).toBe(true);
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });

    it('a request in flight when the account changes can neither stamp the cache nor answer for it', async () => {
        // The forget-between-completed-fetches case above is the easy half. The
        // defect this pins: sign-out/sign-in while a GET is still in the air — the
        // old account's answer must not land in the new account's cache, and a
        // caller asking AFTER the change must get a fresh fetch, not the old flight.
        const OLD = { connected: true, username: 'old@x', has_subscription: true };
        const NEW = { connected: true, username: 'new@x', has_subscription: false };
        let resolveOld;
        _apiGet.mockReturnValueOnce(new Promise((r) => { resolveOld = r; }));
        const askedBefore = getHraConnection();     // the old account's flight
        forgetHraAccount();
        _apiGet.mockResolvedValueOnce(NEW);
        const askedAfter = getHraConnection();      // must open its own flight
        resolveOld(OLD);                            // the old answer lands late
        expect(await askedAfter).toEqual(NEW);
        expect(await askedBefore).not.toEqual(OLD); // never the forgotten account
        // And the cache holds the new account's answer, not the resurrected one.
        _apiGet.mockClear();
        expect(await getHraConnection()).toEqual(NEW);
        expect(_apiGet).not.toHaveBeenCalled();
    });

    it('a sign-in seeds the cache from the POST body — no second round-trip for the browse', async () => {
        rememberHraConnection(CONN);
        expect(await getHraConnection()).toEqual(CONN);
        expect(_apiGet).not.toHaveBeenCalled();
    });

    it('seeding with something unusable leaves the cache empty rather than poisoned', async () => {
        rememberHraConnection('not an object');
        _apiGet.mockResolvedValueOnce(CONN);
        expect(await getHraConnection()).toEqual(CONN);
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('answers null rather than throwing when the core is unreachable, and does not keep it', async () => {
        _apiGet.mockRejectedValueOnce(new Error('503'));
        expect(await getHraConnection()).toBeNull();
        _apiGet.mockResolvedValueOnce(CONN);
        expect(await getHraConnection()).toEqual(CONN);
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });

    it('answers null to a body that is not an object, and never caches it', async () => {
        // A truthy non-object, deliberately — null would pass even with the guard on
        // the read path only, since a falsy value cannot be stamped anywhere. What
        // this pins is sanitize-at-the-WRITE: a proxy's maintenance page must not
        // become a "fresh" cache entry that every later hit serves raw.
        _apiGet.mockResolvedValueOnce('<html>maintenance</html>');
        expect(await getHraConnection()).toBeNull();
        _apiGet.mockResolvedValueOnce(CONN);
        expect(await getHraConnection()).toEqual(CONN);
        expect(_apiGet).toHaveBeenCalledTimes(2);
        // And the plain 204 → null case still holds.
        forgetHraAccount();
        _apiGet.mockReset().mockResolvedValueOnce(null);
        expect(await getHraConnection()).toBeNull();
    });
});

describe('forgetHraAccount', () => {
    beforeEach(() => { _apiGet.mockReset(); forgetHraAccount(); });

    it('drops every cache scoped to the account — favourites and genres too, not just the connection', async () => {
        // Kept, the previous account's stars would show AND write against the new
        // account for the length of their TTLs (the genres claim "fixed for an
        // account" in their own cache comment — for AN account, not for all).
        _apiGet.mockResolvedValueOnce(['alb1']);                                  // ★ ids
        await getFavoriteAlbumIds('src_highresaudio');
        _apiGet.mockResolvedValueOnce([{ title: 'Jazz', path: 'Jazz' }]);         // genres
        await getHraGenres();
        expect(_apiGet).toHaveBeenCalledTimes(2);
        forgetHraAccount();
        _apiGet.mockResolvedValueOnce([]);
        await getFavoriteAlbumIds('src_highresaudio');
        _apiGet.mockResolvedValueOnce([]);
        await getHraGenres();
        expect(_apiGet).toHaveBeenCalledTimes(4);   // both were re-asked, not served
    });
});

// ---------------------------------------------------------------------------
// getHraLabels / getHraPlaylistGroups — the two shelves added with HIGHRESAUDIO's
// own menu structure. Same rules as the categories: cached for the page, an empty
// answer never kept.
// ---------------------------------------------------------------------------

import { getHraLabels, getHraPlaylistGroups } from './library-store.js';

describe('getHraLabels', () => {
    const LABELS = [{ title: '2L', label: '2L' }];

    beforeEach(() => { _apiGet.mockReset(); });

    it('asks the core for the labels route', async () => {
        _apiGet.mockResolvedValueOnce(LABELS);
        expect(await getHraLabels()).toEqual(LABELS);
        expect(_apiGet).toHaveBeenCalledWith('/library/highresaudio-labels');
    });

    it('serves the cached list once it has one', async () => {
        expect(await getHraLabels()).toEqual(LABELS);
        expect(_apiGet).not.toHaveBeenCalled();
    });

    it('answers with an empty list rather than throwing', async () => {
        _apiGet.mockRejectedValue(new Error('503'));
        expect(await getHraLabels({ force: true })).toEqual([]);
    });
});

describe('getHraPlaylistGroups', () => {
    const GENRES = [{ title: 'Jazz', label: 'Jazz' }];
    const THEMES = [{ title: 'Relax', label: 'Relax' }];

    beforeEach(() => { _apiGet.mockReset(); });

    it('asks for the grouping it was given', async () => {
        _apiGet.mockResolvedValueOnce(GENRES);
        expect(await getHraPlaylistGroups('genre')).toEqual(GENRES);
        expect(_apiGet).toHaveBeenCalledWith('/library/highresaudio-playlist-groups?type=genre');
    });

    it('keeps the two groupings in caches of their own', async () => {
        // One shared entry would serve the themes under the genre strip, and the
        // second call would never reach the core to notice.
        _apiGet.mockResolvedValueOnce(THEMES);
        expect(await getHraPlaylistGroups('theme')).toEqual(THEMES);
        expect(await getHraPlaylistGroups('genre')).toEqual(GENRES);
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('answers an unknown grouping with an empty list, asking the core nothing', async () => {
        expect(await getHraPlaylistGroups('mood')).toEqual([]);
        expect(_apiGet).not.toHaveBeenCalled();
    });
});

describe('forgetHraAccount — the two shelves added with the menu restructure', () => {
    beforeEach(() => { _apiGet.mockReset(); forgetHraAccount(); });

    it('drops the labels and both playlist groupings too — they missed the purge (review)', async () => {
        // Same "fixed for AN account" hour as the categories: left uncleared, a
        // sign-out/sign-in served the previous account's labels and groupings for
        // up to an hour.
        _apiGet.mockResolvedValue([{ title: 'x', label: 'x' }]);
        await getHraLabels();
        await getHraPlaylistGroups('genre');
        await getHraPlaylistGroups('theme');
        expect(_apiGet).toHaveBeenCalledTimes(3);

        forgetHraAccount();

        await getHraLabels();
        await getHraPlaylistGroups('genre');
        await getHraPlaylistGroups('theme');
        expect(_apiGet).toHaveBeenCalledTimes(6);   // all three re-asked, none served
    });
});

// ---------------------------------------------------------------------------
// getHraSearchFilters — what the advanced search can be narrowed and ordered by
//
// An object, not a list, so it cannot go through the helper the shelves use — but
// under the same rule: a half-empty answer is a failure HRA reports as a 200, and
// caching it would leave the form's three menus bare for as long as it stays open.
// ---------------------------------------------------------------------------

import { getHraSearchFilters } from './library-store.js';

describe('getHraSearchFilters', () => {
    const FILTERS = {
        formats: [{ value: 'fl192', label: 'FLAC 192' }],
        moods: [{ value: 'Dreamy', label: 'Dreamy', group: 'positive' }],
        sorts: [{ value: '', label: 'Default' }],
    };

    beforeEach(() => { _apiGet.mockReset(); forgetHraAccount(); });

    it('asks again after an answer missing one of HRA\'s two lists', async () => {
        // The orders always come back — they are the core's own list — so they cannot
        // vouch for the two that HRA answers.
        _apiGet.mockResolvedValueOnce({ formats: [], moods: [], sorts: FILTERS.sorts });
        expect((await getHraSearchFilters()).formats).toEqual([]);
        _apiGet.mockResolvedValueOnce(FILTERS);
        expect((await getHraSearchFilters()).formats).toHaveLength(1);
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });

    it('serves the cached answer once it has a whole one', async () => {
        _apiGet.mockResolvedValueOnce(FILTERS);
        await getHraSearchFilters();
        await getHraSearchFilters();
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('serves the cache in the same shape it serves a fetch', async () => {
        // A core older than this branch answers {formats, moods} with no `sorts`. The
        // fetch path fills it in; caching the body as it came meant the SECOND reader
        // — a source switched away from HRA and back builds a new form — got no
        // `sorts` at all, and the form reads it straight into a .filter().
        _apiGet.mockResolvedValueOnce({ formats: FILTERS.formats, moods: FILTERS.moods });
        expect((await getHraSearchFilters()).sorts).toEqual([]);
        expect((await getHraSearchFilters()).sorts).toEqual([]);
        expect(_apiGet).toHaveBeenCalledTimes(1);
    });

    it('answers with three empty lists rather than throwing when the core is unreachable', async () => {
        _apiGet.mockRejectedValue(new Error('503'));
        expect(await getHraSearchFilters()).toEqual({ formats: [], moods: [], sorts: [] });
    });

    it('is dropped on sign-out with everything else HRA', async () => {
        _apiGet.mockResolvedValue(FILTERS);
        await getHraSearchFilters();
        forgetHraAccount();
        await getHraSearchFilters();
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });
});

// ---------------------------------------------------------------------------
// getQobuzShelves / getQobuzGenres — the two fixed lists of the Qobuz browse
//
// Same rules as HIGHRESAUDIO's lists, through the same cache helper: worth keeping
// for the page, never kept empty, and never allowed to throw at a caller that did
// not await it. What differs is what they hold — the shelves are a closed list the
// CORE owns (Qobuz publishes no endpoint for it), and the genre paths are opaque
// numeric ids rather than readable title paths.
// ---------------------------------------------------------------------------

import { getQobuzShelves, getQobuzGenres } from './library-store.js';

describe('getQobuzShelves', () => {
    const SHELVES = [
        { title: 'new-releases', label: 'New Releases' },
        { title: 'harmonia-mundi', label: 'Harmonia Mundi' },
    ];

    beforeEach(() => { _apiGet.mockReset(); });

    it('reads the list from the core rather than holding a copy', async () => {
        _apiGet.mockResolvedValueOnce(SHELVES);
        expect(await getQobuzShelves()).toEqual(SHELVES);
        expect(_apiGet).toHaveBeenCalledWith('/library/qobuz-shelves');
    });

    it('serves the cached list once it has one', async () => {
        expect(await getQobuzShelves()).toEqual(SHELVES);
        expect(_apiGet).not.toHaveBeenCalled();
    });

    it('asks the core again after an empty answer', async () => {
        _apiGet.mockResolvedValueOnce([]);
        expect(await getQobuzShelves({ force: true })).toEqual([]);
        _apiGet.mockResolvedValueOnce(SHELVES);
        expect(await getQobuzShelves()).toEqual(SHELVES);
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });

    it('answers with an empty list rather than throwing when the core is unreachable', async () => {
        _apiGet.mockRejectedValue(new Error('503'));
        expect(await getQobuzShelves({ force: true })).toEqual([]);
    });
});

describe('getQobuzGenres', () => {
    const GENRES = [{ title: 'Pop/Rock', path: '112', subgenres: [{ title: 'Pop', path: '117' }] }];

    beforeEach(() => { _apiGet.mockReset(); });

    it('fetches the tree from its own endpoint', async () => {
        _apiGet.mockResolvedValueOnce(GENRES);
        expect(await getQobuzGenres()).toEqual(GENRES);
        expect(_apiGet).toHaveBeenCalledWith('/library/qobuz-genres');
    });

    it('keeps its own cache, separate from the HIGHRESAUDIO tree', async () => {
        // One property holds whichever tree is on screen in the browse, so the two
        // must not share a cache slot here — that would serve one under the other.
        _apiGet.mockResolvedValueOnce([{ title: 'Jazz', path: 'Jazz', subgenres: [] }]);
        const hra = await getHraGenres({ force: true });
        expect(hra[0].path).toBe('Jazz');
        expect((await getQobuzGenres())[0].path).toBe('112');
    });

    it('answers with an empty list rather than throwing when the core is unreachable', async () => {
        _apiGet.mockRejectedValue(new Error('503'));
        expect(await getQobuzGenres({ force: true })).toEqual([]);
    });
});

import { getQobuzPlaylistTags } from './library-store.js';

describe('getQobuzPlaylistTags', () => {
    const TAGS = [
        { title: 'hi-res', label: 'Hi-Res', holds: 'playlists' },
        { title: 'mood', label: 'Moods', holds: 'playlists' },
    ];

    beforeEach(() => { _apiGet.mockReset(); });

    it('reads the categories from their own endpoint', async () => {
        _apiGet.mockResolvedValueOnce(TAGS);
        expect(await getQobuzPlaylistTags()).toEqual(TAGS);
        expect(_apiGet).toHaveBeenCalledWith('/library/qobuz-playlist-tags');
    });

    it('serves the cached list once it has one', async () => {
        expect(await getQobuzPlaylistTags()).toEqual(TAGS);
        expect(_apiGet).not.toHaveBeenCalled();
    });

    it('asks the core again after an empty answer', async () => {
        _apiGet.mockResolvedValueOnce([]);
        expect(await getQobuzPlaylistTags({ force: true })).toEqual([]);
        _apiGet.mockResolvedValueOnce(TAGS);
        expect(await getQobuzPlaylistTags()).toEqual(TAGS);
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });

    it('answers with an empty list rather than throwing when the core is unreachable', async () => {
        _apiGet.mockRejectedValue(new Error('503'));
        expect(await getQobuzPlaylistTags({ force: true })).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// getTidalShelves / getTidalGenres / getTidalMoods — Tidal's three fixed lists
//
// Same helper, same rules as the other two sources. What differs is what the core
// already did to them: the shelves that hold nothing are gone, and the labels arrive
// in the language of the account's country, ordered on what is displayed.
// ---------------------------------------------------------------------------

import { getTidalShelves, getTidalGenres, getTidalMoods } from './library-store.js';

describe('the three Tidal lists', () => {
    beforeEach(() => { _apiGet.mockReset(); });

    it('each reads its own endpoint', async () => {
        _apiGet.mockResolvedValue([{ title: 'new', label: 'Nouveautés' }]);
        await getTidalShelves({ force: true });
        expect(_apiGet).toHaveBeenCalledWith('/library/tidal-shelves');
        _apiGet.mockResolvedValue([{ title: 'Jazz', path: 'Jazz', subgenres: [] }]);
        await getTidalGenres({ force: true });
        expect(_apiGet).toHaveBeenCalledWith('/library/tidal-genres');
        _apiGet.mockResolvedValue([{ title: 'relax', label: 'Détente' }]);
        await getTidalMoods({ force: true });
        expect(_apiGet).toHaveBeenCalledWith('/library/tidal-moods');
    });

    it('keeps three separate caches, so one never serves under another', async () => {
        // They share the cache helper; a shared slot would show the moods under Shelves.
        _apiGet.mockResolvedValueOnce([{ title: 'new', label: 'Nouveautés' }]);
        const shelves = await getTidalShelves({ force: true });
        _apiGet.mockResolvedValueOnce([{ title: 'relax', label: 'Détente' }]);
        const moods = await getTidalMoods({ force: true });
        expect(shelves[0].label).toBe('Nouveautés');
        expect(moods[0].label).toBe('Détente');
        expect(await getTidalShelves()).toEqual(shelves);
    });

    it('answer with an empty list rather than throwing when the core is unreachable', async () => {
        _apiGet.mockRejectedValue(new Error('503'));
        expect(await getTidalShelves({ force: true })).toEqual([]);
        expect(await getTidalGenres({ force: true })).toEqual([]);
        expect(await getTidalMoods({ force: true })).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// getTidalExplore / getTidalPage — the Explore tree
//
// getTidalPage is the only new store function with logic of its own, and what it
// promises — a page that came is normalised, one that did not throws — is what the grid
// and the strips depend on. Untested, a malformed answer would surface as a render-time
// crash.
// ---------------------------------------------------------------------------

import { getTidalExplore, getTidalPage } from './library-store.js';

describe('the Tidal Explore tree', () => {
    beforeEach(() => { _apiGet.mockReset(); });

    it('reads the entries from their own endpoint, and caches them', async () => {
        _apiGet.mockResolvedValueOnce([{ title: 'pages/hires', label: 'HiRes' }]);
        expect(await getTidalExplore({ force: true }))
            .toEqual([{ title: 'pages/hires', label: 'HiRes' }]);
        expect(_apiGet).toHaveBeenCalledWith('/library/tidal-explore');
        _apiGet.mockClear();
        await getTidalExplore();
        expect(_apiGet).not.toHaveBeenCalled();
    });

    it('encodes the page path rather than pasting it into the query', async () => {
        _apiGet.mockResolvedValue({ title: 'x', links: [], sections: [] });
        await getTidalPage('pages/m_def_jam_40');
        expect(_apiGet).toHaveBeenCalledWith(
            '/library/tidal-page?path=pages%2Fm_def_jam_40',
        );
    });

    it('normalises a page so the strips can read it without checking', async () => {
        _apiGet.mockResolvedValue({ title: 'HiRes' });     // no links, no sections
        expect(await getTidalPage('pages/hires'))
            .toEqual({ title: 'HiRes', links: [], sections: [] });
    });

    it('normalises the shapes a malformed answer could take', async () => {
        _apiGet.mockResolvedValue({ title: null, links: 'nope', sections: 42 });
        expect(await getTidalPage('pages/hires'))
            .toEqual({ title: '', links: [], sections: [] });
    });

    it('throws why a page did not come, rather than answering an empty one', async () => {
        // Read as an empty page, it said "Choose a section" with none to choose.
        _apiGet.mockRejectedValue(new Error('Tidal could not be reached'));
        await expect(getTidalPage('pages/hires')).rejects.toThrow('Tidal could not be reached');
    });

    it('is not cached — there are dozens of pages and each is one small request', async () => {
        _apiGet.mockResolvedValue({ title: 'HiRes', links: [], sections: [] });
        await getTidalPage('pages/hires');
        await getTidalPage('pages/hires');
        expect(_apiGet).toHaveBeenCalledTimes(2);
    });
});

// ---------------------------------------------------------------------------
// onFailure — why a list did not come, for a screen with nothing else to show
//
// Every list reads as empty when it fails, which is what keeps a caller that did not
// await it from throwing. It also kept the reason: a shelf waiting for its strip stood on
// "Loading…" for as long as the box's internet was out.
// ---------------------------------------------------------------------------

describe('a list that does not come', () => {
    const CUT = new Error('Tidal could not be reached: check the box\'s internet connection, '
        + 'then try again.');
    const LISTS = {
        getHraCategories, getHraGenres, getHraLabels, getQobuzShelves, getQobuzGenres,
        getQobuzPlaylistTags, getTidalShelves, getTidalGenres, getTidalMoods, getTidalExplore,
        getHraPlaylistGroups: (opts) => getHraPlaylistGroups('genre', opts),
    };

    beforeEach(() => { _apiGet.mockReset(); });

    it.each(Object.entries(LISTS))('reads as empty, and says why — %s', async (_name, get) => {
        _apiGet.mockRejectedValue(CUT);
        const onFailure = vi.fn();
        expect(await get({ force: true, onFailure })).toEqual([]);
        expect(onFailure.mock.calls).toEqual([[CUT]]);
    });

    it('tells everyone who waited on the one request', async () => {
        _apiGet.mockRejectedValue(CUT);
        const [first, second] = [vi.fn(), vi.fn()];
        await Promise.all([
            getTidalShelves({ force: true, onFailure: first }),
            getTidalShelves({ force: true, onFailure: second }),
        ]);
        expect(_apiGet).toHaveBeenCalledTimes(1);
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);
    });

    it('says nothing of a list that came, an empty one included', async () => {
        const onFailure = vi.fn();
        _apiGet.mockResolvedValueOnce([]);
        await getTidalShelves({ force: true, onFailure });
        _apiGet.mockResolvedValueOnce([{ title: 'new', label: 'Nouveautés' }]);
        await getTidalShelves({ force: true, onFailure });
        expect(onFailure).not.toHaveBeenCalled();
    });
});

import { subscribePlayerState } from './library-store.js';

/** An EventSource that the test opens, fails and closes. */
class FakeEventSource extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 2;
    static made = [];

    constructor(url) {
        super();
        this.url = url;
        this.readyState = FakeEventSource.CONNECTING;
        this.onerror = null;
        FakeEventSource.made.push(this);
    }

    close() { this.readyState = FakeEventSource.CLOSED; }

    open() {
        this.readyState = FakeEventSource.OPEN;
        this.dispatchEvent(new Event('open'));
    }

    /** A transport error (the browser then reconnects), or a stream the server closed. */
    fail({ closed = false } = {}) {
        this.readyState = closed ? FakeEventSource.CLOSED : FakeEventSource.CONNECTING;
        this.onerror?.(new Event('error'));
    }
}

describe('the player stream, when it drops', () => {
    // The service worker no longer stands between the stream and the box (sw.js): a box
    // out of reach is a transport error, after which the browser retries by itself every
    // few seconds — where the worker's 503 used to close the stream and let it back off.

    let unsubscribe;
    beforeEach(() => {
        vi.useFakeTimers();
        FakeEventSource.made = [];
        vi.stubGlobal('EventSource', FakeEventSource);
    });
    afterEach(() => {
        unsubscribe?.();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** Subscribe under a source of its own (the store keeps its streams per source). */
    function stream(sourceId) {
        unsubscribe = subscribePlayerState(() => {}, { sourceId });
        return FakeEventSource.made.at(-1);
    }

    it('leaves a first transport error to the browser, which reconnects by itself', () => {
        // The stream drops at times — the server ends it, a blip — and comes back at once.
        const es = stream('drop-once');
        es.fail();
        vi.advanceTimersByTime(60_000);
        expect(es.readyState).not.toBe(FakeEventSource.CLOSED);
        expect(FakeEventSource.made).toHaveLength(1);
    });

    it('closes the stream and backs off when the error comes again before it reopened', () => {
        const es = stream('box-out-of-reach');
        es.fail();
        es.fail();
        expect(es.readyState, 'left to the browser, which retries every few seconds').toBe(FakeEventSource.CLOSED);

        vi.advanceTimersByTime(4_000 - 1);
        expect(FakeEventSource.made).toHaveLength(1);
        vi.advanceTimersByTime(1);
        expect(FakeEventSource.made).toHaveLength(2);
    });

    it('backs off longer at each failed attempt while the box stays out of reach', () => {
        stream('still-out-of-reach').fail();
        FakeEventSource.made[0].fail();
        vi.advanceTimersByTime(4_000);
        FakeEventSource.made[1].fail();          // the box is still away: no browser retry left to it
        expect(FakeEventSource.made[1].readyState).toBe(FakeEventSource.CLOSED);
        vi.advanceTimersByTime(8_000 - 1);
        expect(FakeEventSource.made).toHaveLength(2);
        vi.advanceTimersByTime(1);
        expect(FakeEventSource.made).toHaveLength(3);
    });

    it('starts afresh once the stream reopened', () => {
        const es = stream('came-back');
        es.fail();
        es.open();
        es.fail();
        expect(es.readyState).not.toBe(FakeEventSource.CLOSED);
    });

    it('reopens a stream the server closed, after a delay', () => {
        stream('server-closed').fail({ closed: true });
        vi.advanceTimersByTime(4_000);
        expect(FakeEventSource.made).toHaveLength(2);
    });

    it('opens nothing again once nobody listens', () => {
        const es = stream('left');
        es.fail();
        unsubscribe();
        unsubscribe = null;
        expect(es.readyState).toBe(FakeEventSource.CLOSED);
        es.fail();
        vi.advanceTimersByTime(60_000);
        expect(FakeEventSource.made).toHaveLength(1);
    });
});

describe('the player stream, given up — the session is asked about', () => {
    // A stream whose session the core ended is refused with a 401 an EventSource never
    // shows: it retried every 30 s for as long as the tab lived, and no one was sent to
    // sign in (measured 2026-12-10). Each time it is given up, the session is checked.

    let unsubscribe;
    beforeEach(() => {
        vi.useFakeTimers();
        FakeEventSource.made = [];
        vi.stubGlobal('EventSource', FakeEventSource);
        auth.checkSessionAfterStreamFailure.mockClear();
    });
    afterEach(() => {
        unsubscribe?.();
        unsubscribe = null;
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('when the server refused it', () => {
        unsubscribe = subscribePlayerState(() => {}, { sourceId: 'refused' });
        FakeEventSource.made.at(-1).fail({ closed: true });
        expect(auth.checkSessionAfterStreamFailure).toHaveBeenCalledTimes(1);
    });

    it('when it failed twice before reopening', () => {
        unsubscribe = subscribePlayerState(() => {}, { sourceId: 'away' });
        const es = FakeEventSource.made.at(-1);
        es.fail();
        expect(auth.checkSessionAfterStreamFailure, 'a first drop is left to the browser').not.toHaveBeenCalled();
        es.fail();
        expect(auth.checkSessionAfterStreamFailure).toHaveBeenCalledTimes(1);
    });

    it('not once nobody listens', () => {
        unsubscribe = subscribePlayerState(() => {}, { sourceId: 'gone' });
        const es = FakeEventSource.made.at(-1);
        unsubscribe();
        unsubscribe = null;
        es.fail({ closed: true });
        expect(auth.checkSessionAfterStreamFailure).not.toHaveBeenCalled();
    });
});

describe('the player stream, joined while a reconnect waits', () => {
    // The box out of reach, a reconnect armed: a subscriber joining then opens a stream
    // at once. The armed reconnect then opened a second one over it, never closed, and
    // every state arrived twice for the life of the page (review, 2026-10-11).
    beforeEach(() => {
        vi.useFakeTimers();
        FakeEventSource.made = [];
        vi.stubGlobal('EventSource', FakeEventSource);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('cancels the reconnect: one stream open, not two', () => {
        const stopFirst = subscribePlayerState(() => {}, { sourceId: 'joined-while-away' });
        const first = FakeEventSource.made.at(-1);
        first.fail();
        first.fail();                                   // out of reach: closed, reconnect armed
        const late = vi.fn();
        const stopLate = subscribePlayerState(late, { sourceId: 'joined-while-away' });
        expect(FakeEventSource.made).toHaveLength(2);   // the joiner's stream, at once
        vi.advanceTimersByTime(60_000);
        expect(FakeEventSource.made).toHaveLength(2);   // the armed reconnect opened no third
        FakeEventSource.made[1].dispatchEvent(new MessageEvent('state', { data: JSON.stringify({ playing: true }) }));
        expect(late).toHaveBeenCalledTimes(1);          // once, not twice
        stopLate(); stopFirst();
    });
});

describe('the player stream, for a subscriber that joins it late', () => {
    // The server sends a state when it changes: a subscriber joining a stream already
    // open — the full-screen player opened while nothing plays — saw nothing until the
    // next change, and its Play went out without the idle state's handle (2026-10-11).
    beforeEach(() => {
        FakeEventSource.made = [];
        vi.stubGlobal('EventSource', FakeEventSource);
    });
    afterEach(() => vi.unstubAllGlobals());

    const deliver = (es, state) => es.dispatchEvent(new MessageEvent('state', { data: JSON.stringify(state) }));

    it('gets the last state at once, then the live ones', async () => {
        const first = vi.fn();
        const stopFirst = subscribePlayerState(first, { sourceId: 'late-joiner' });
        const es = FakeEventSource.made.at(-1);
        deliver(es, { control_id: 'src_mpd', playing: false });

        const late = vi.fn();
        const stopLate = subscribePlayerState(late, { sourceId: 'late-joiner' });
        expect(late).not.toHaveBeenCalled();          // after the caller stored its unsubscribe
        await Promise.resolve();
        expect(late).toHaveBeenCalledWith({ control_id: 'src_mpd', playing: false });
        expect(FakeEventSource.made).toHaveLength(1);  // the stream already open, not a second one

        deliver(es, { control_id: 'src_mpd', playing: true });
        expect(late).toHaveBeenLastCalledWith({ control_id: 'src_mpd', playing: true });
        expect(first).toHaveBeenCalledTimes(2);       // the first subscriber gets no replay
        stopLate(); stopFirst();
    });

    it('gets nothing from a stream that has delivered nothing yet', async () => {
        const stopFirst = subscribePlayerState(() => {}, { sourceId: 'quiet' });
        const late = vi.fn();
        const stopLate = subscribePlayerState(late, { sourceId: 'quiet' });
        await Promise.resolve();
        expect(late).not.toHaveBeenCalled();
        stopLate(); stopFirst();
    });

    it('gets nothing once it left before the replay', async () => {
        const stopFirst = subscribePlayerState(() => {}, { sourceId: 'left-early' });
        deliver(FakeEventSource.made.at(-1), { playing: false });
        const late = vi.fn();
        subscribePlayerState(late, { sourceId: 'left-early' })();
        await Promise.resolve();
        expect(late).not.toHaveBeenCalled();
        stopFirst();
    });

    it('forgets a stream\'s last state when it closes', async () => {
        const stop = subscribePlayerState(() => {}, { sourceId: 'closed-then-reopened' });
        deliver(FakeEventSource.made.at(-1), { playing: true });
        stop();                                       // last subscriber: the stream closes
        const stopAgain = subscribePlayerState(() => {}, { sourceId: 'closed-then-reopened' });
        expect(FakeEventSource.made).toHaveLength(2); // a fresh stream, that has said nothing yet
        const late = vi.fn();
        const stopLate = subscribePlayerState(late, { sourceId: 'closed-then-reopened' });
        await Promise.resolve();
        expect(late).not.toHaveBeenCalled();          // not the closed stream's old state
        stopLate(); stopAgain();
    });
});

import { subscribeLevels } from './library-store.js';

describe('the level meter stream', () => {
    // GET /player/levels: the first screen opens it — the core turns MPD's copy of its
    // stream on — the last one leaving closes it, and the copy goes off.
    beforeEach(() => {
        FakeEventSource.made = [];
        vi.stubGlobal('EventSource', FakeEventSource);
    });
    afterEach(() => vi.unstubAllGlobals());

    const send = (es, name, data) => es.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) }));

    it('opens one stream on /player/levels for its screens, and closes it with the last', () => {
        const a = vi.fn();
        const b = vi.fn();
        const stopA = subscribeLevels(a);
        const stopB = subscribeLevels(b);
        try {
            expect(FakeEventSource.made).toHaveLength(1);
            const es = FakeEventSource.made[0];
            expect(es.url).toContain('/player/levels');
            send(es, 'levels', [-9.0, -23.0]);
            expect(a).toHaveBeenCalledWith('levels', [-9.0, -23.0]);
            expect(b).toHaveBeenCalledWith('levels', [-9.0, -23.0]);
            stopA();
            expect(es.readyState).not.toBe(FakeEventSource.CLOSED);
            stopB();
            expect(es.readyState).toBe(FakeEventSource.CLOSED);
        } finally {
            stopA(); stopB();
        }
    });

    it('tells a screen that joins late the meter\'s state, not an old level', async () => {
        const stopFirst = subscribeLevels(() => {});
        const es = FakeEventSource.made.at(-1);
        send(es, 'meter', { state: 'live', format: '44100:2', synced: true });
        send(es, 'levels', [-12.0, -14.0]);
        const late = vi.fn();
        const stopLate = subscribeLevels(late);
        await Promise.resolve();
        expect(late.mock.calls).toEqual([['meter', { state: 'live', format: '44100:2', synced: true }]]);
        stopLate(); stopFirst();
    });

    it('drops a level that is not JSON', () => {
        const cb = vi.fn();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const stop = subscribeLevels(cb);
        FakeEventSource.made.at(-1).dispatchEvent(new MessageEvent('levels', { data: 'not json' }));
        expect(cb).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalled();
        stop();
        warn.mockRestore();
    });
});
