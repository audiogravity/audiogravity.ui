/**
 * @module LibraryApi
 * @description Typed helpers around the backend /library/* endpoints.
 * Centralizes request body shapes so callers don't repeat the snake-case mapping
 * and the conditional-undefined dance on every callsite.
 */

import { apiGet, apiPost, apiPut, apiDelete } from './api.js';
import { showToast } from './ui-helpers.js';

/**
 * Enqueue or play a library item.
 * Maps a camelCase options bag to the backend's snake_case body and drops
 * undefined / empty optional fields. Returns the raw API response.
 *
 * @param {object} opts
 * @param {string} opts.sourceId      - Active library source ID (required).
 * @param {string} [opts.zoneId]      - Roon zone ID; omitted when falsy.
 * @param {string} opts.itemId        - Item identifier (track/album/artist/playlist).
 * @param {string} opts.itemType      - 'track' | 'album' | 'artist' | 'playlist' | …
 * @param {string} opts.action        - 'play' | 'add'.
 * @param {string} [opts.artistId]    - Optional artist disambiguation.
 * @param {string} [opts.hierarchy]   - 'browse' | 'search' | …
 * @param {string} [opts.searchQuery] - Original search query (search hierarchy).
 * @param {string} [opts.itemTitle]   - Display title; helps Roon refresh stale item_keys.
 * @param {number} [opts.startIndex]  - Queue an album or a playlist from this position on
 *   (0 = its first track); the tracks before it are left out. Albums and playlists of
 *   HIGHRESAUDIO, Qobuz and media servers (`upnp:…`) — the core refuses it elsewhere.
 * @param {string} [opts.startItemId] - The id of the track at `startIndex`. The core reads
 *   the list again when it plays: if the track moved meanwhile it starts where the track now
 *   is, and if it left, the play is refused rather than started on another track.
 */
export function queueItem({
    sourceId,
    zoneId,
    itemId,
    itemType,
    action,
    artistId,
    hierarchy,
    searchQuery,
    itemTitle,
    startIndex,
    startItemId,
}) {
    // Routing to HQPlayer, when it is the selected output, is decided by the
    // BACKEND (it owns that setting) — every client behaves identically.
    return apiPost('/library/queue', {
        source_id:    sourceId,
        zone_id:      zoneId || undefined,
        item_id:      itemId,
        item_type:    itemType,
        action,
        artist_id:    artistId,
        hierarchy,
        search_query: searchQuery || undefined,
        item_title:   itemTitle || undefined,
        start_index:  startIndex ?? undefined,
        start_item_id: startItemId || undefined,
    });
}

/**
 * Remove a single track from the queue by its stable MPD song id (QueueItem.queue_id).
 * Reindex-safe (deleteid), unlike removing by position.
 * @param {string} sourceId - Active source (required).
 * @param {string|number} queueId - The item's queue_id (MPD song id).
 */
export function removeQueueItem(sourceId, queueId) {
    return apiDelete(`/library/queue/${queueId}?source_id=${encodeURIComponent(sourceId)}`);
}

/**
 * Move a single track of the queue by its stable MPD song id (QueueItem.queue_id), just
 * before or just after another track named the same way — the music goes on, the track
 * playing included. The box reads both places when it moves the track, so a queue
 * changed since it was shown still gets it beside that track.
 * @param {string} sourceId - Active source (required).
 * @param {string|number} queueId - The item's queue_id (MPD song id).
 * @param {{before: string|number}|{after: string|number}} neighbour - The queue_id of the
 *        track it goes just before, or just after.
 * @returns {Promise<{ok: boolean, moved_id: number, position: number}>} `position`: its
 *          0-based place in the queue once moved.
 */
export function moveQueueItem(sourceId, queueId, neighbour) {
    return apiPost(`/library/queue/${queueId}/move?source_id=${encodeURIComponent(sourceId)}`, neighbour);
}

/**
 * Play a single track of the queue by its stable MPD song id (QueueItem.queue_id); the
 * tracks before it stay in the queue, behind it. Refused (409) while the music goes out
 * through HQPlayer or a network speaker, and (403) for a streaming track without Pro.
 * @param {string} sourceId - Active source (required).
 * @param {string|number} queueId - The item's queue_id (MPD song id).
 * @returns {Promise<{ok: boolean, played_id: number}>}
 */
export function playQueueItem(sourceId, queueId) {
    return apiPost(`/library/queue/${queueId}/play?source_id=${encodeURIComponent(sourceId)}`);
}

/**
 * Play a track of the list AG sent to HQPlayer or a network speaker — the queue while
 * the music goes out there (QueueState.output) —, by its place in that list and its id:
 * a track HQPlayer could not open leaves the list, and the next ones move up. The tracks
 * before it stay in the list, behind it — unless it is still on its way to HQPlayer: the
 * list then starts again from it. Refused (409) when that list is no longer what
 * plays — the music came back to the box or went elsewhere, the list changed or ended —,
 * (403) for a streaming track without Pro, (503) when the output did not take it.
 * @param {string} sourceId - Active source (required).
 * @param {'hqplayer'|'renderer'} output - The output the list was read from (QueueState.output).
 * @param {number} position - The item's position (QueueItem.position).
 * @param {string} id - The item's id (QueueItem.id).
 * @returns {Promise<{success: boolean}>}
 */
export function playOutputQueueItem(sourceId, output, position, id) {
    return apiPost(`/library/queue/output/${position}/play?source_id=${encodeURIComponent(sourceId)}`
        + `&output=${encodeURIComponent(output)}&item=${encodeURIComponent(id)}`);
}

/**
 * Ids of the user's favorited items on a streaming source (v1: albums). Used to
 * render the accurate favorite (★) state on browse/search grids.
 * @param {string} sourceId - Streaming source (src_qobuz / src_tidal / src_highresaudio).
 * @param {string} [itemType='album']
 * @returns {Promise<string[]>}
 */
export async function fetchFavoriteIds(sourceId, itemType = 'album') {
    const r = await apiGet(`/library/favorite-ids?source_id=${encodeURIComponent(sourceId)}&item_type=${itemType}`);
    return r?.ids ?? [];
}

/**
 * Add an item to the user's favorites on its streaming source.
 * @param {string} sourceId
 * @param {string} itemId
 * @param {string} [itemType='album']
 */
export function addFavorite(sourceId, itemId, itemType = 'album') {
    return apiPost('/library/favorite', { source_id: sourceId, item_id: itemId, item_type: itemType });
}

/**
 * Remove an item from the user's favorites on its streaming source.
 * @param {string} sourceId
 * @param {string} itemId
 * @param {string} [itemType='album']
 */
export function removeFavorite(sourceId, itemId, itemType = 'album') {
    return apiDelete(`/library/favorite?source_id=${encodeURIComponent(sourceId)}&item_id=${encodeURIComponent(itemId)}&item_type=${itemType}`);
}

// ---------------------------------------------------------------------------
// The account's playlists (HIGHRESAUDIO and Qobuz — PLAYLIST_EDIT_SOURCES)
// ---------------------------------------------------------------------------
// No write below is retried automatically (`false`): a request whose answer was lost
// on the way back would be sent twice — a second playlist for a creation, an error
// for a deletion that had in fact gone through. The reason is shown and the person
// tries again.

/**
 * Window event announced after a write that changed a streaming account's playlists.
 * The grid of the account's playlists and an open playlist page read theirs again on
 * it, whichever screen made the change. detail: `{ sourceId, playlistId }`.
 */
export const PLAYLISTS_CHANGED_EVENT = 'ag-playlists-changed';

/**
 * @param {string} sourceId
 * @param {string} [playlistId] - '' when the write names none.
 */
function announcePlaylistChange(sourceId, playlistId) {
    window.dispatchEvent(new CustomEvent(PLAYLISTS_CHANGED_EVENT, {
        detail: { sourceId, playlistId: playlistId ?? '' },
    }));
}

/**
 * The reason to show for a failed request: the core's own words when it gave some.
 * Not getUserFriendlyError: that one answers a 400 with a generic sentence, and the
 * core's refusals here are precise ("This playlist no longer exists").
 *
 * @param {Error & {detail?: string}} err
 * @returns {string}
 */
export const failureReason = (err) => err?.detail || err?.message || 'The request failed.';

/**
 * The tracks of a playlist, the account's own or the service's.
 *
 * @param {string} sourceId
 * @param {string} playlistId - As the browse lists it (HIGHRESAUDIO: `mine:5549`,
 *   `editorial:791`; Qobuz: `mine:37381361` for the account's own, a bare id otherwise).
 * @returns {Promise<Array<object>>} LibraryTrack entries. A track's position in this
 *   list is the `startIndex` queueItem takes to play the playlist from it.
 */
export async function fetchPlaylistTracks(sourceId, playlistId) {
    const params = new URLSearchParams({ source_id: sourceId, playlist_id: playlistId });
    const tracks = await apiGet(`/library/playlist-tracks?${params}`);
    return Array.isArray(tracks) ? tracks : [];
}

/**
 * Create a playlist in the account behind a streaming source.
 *
 * @param {{sourceId: string, title: string, description?: string}} opts
 * @returns {Promise<{id: string, title: string}>} Its id as the browse lists it.
 */
export async function createPlaylist({ sourceId, title, description = '' }) {
    const created = await apiPost('/library/playlists', {
        source_id: sourceId, title, description,
    }, false);
    announcePlaylistChange(sourceId, created?.id);
    return created;
}

/**
 * Add a track or a whole album to one of the account's playlists. The core writes
 * only what the playlist lacks.
 *
 * @param {{sourceId: string, playlistId: string, itemId: string,
 *          itemType: 'track'|'album'}} opts
 * @returns {Promise<{added: number, already: number}>}
 */
export async function addToPlaylist({ sourceId, playlistId, itemId, itemType }) {
    const result = await apiPost('/library/playlists/add', {
        source_id: sourceId, playlist_id: playlistId, item_id: itemId, item_type: itemType,
    }, false);
    if (result?.added) announcePlaylistChange(sourceId, playlistId);
    return result;
}

/**
 * Take a track out of one of the account's playlists — every copy of it, which is
 * what the service does.
 *
 * @param {{sourceId: string, playlistId: string, itemId: string}} opts
 * @returns {Promise<{removed: number}>} 1 when it was taken out, 0 when the playlist
 *   no longer held it.
 */
export async function removeFromPlaylist({ sourceId, playlistId, itemId }) {
    const result = await apiPost('/library/playlists/remove', {
        source_id: sourceId, playlist_id: playlistId, item_id: itemId,
    }, false);
    if (result?.removed) announcePlaylistChange(sourceId, playlistId);
    return result;
}

/**
 * Save the name, and the description, of one of the account's playlists. The service
 * replaces both together; a description left out is read back and kept by the core,
 * and an empty one clears it.
 *
 * @param {{sourceId: string, playlistId: string, title: string, description?: string}} opts
 * @returns {Promise<{id: string, title: string}>}
 */
export async function renamePlaylist({ sourceId, playlistId, title, description }) {
    const saved = await apiPut('/library/playlists', {
        source_id: sourceId, playlist_id: playlistId, title, description,
    }, false);
    announcePlaylistChange(sourceId, playlistId);
    return saved;
}

/**
 * Delete one of the account's playlists.
 *
 * @param {{sourceId: string, playlistId: string}} opts
 * @returns {Promise<{deleted: boolean}>}
 */
export async function deletePlaylist({ sourceId, playlistId }) {
    const params = new URLSearchParams({ source_id: sourceId, playlist_id: playlistId });
    const result = await apiDelete(`/library/playlists?${params}`, false);
    announcePlaylistChange(sourceId, playlistId);
    return result;
}

/**
 * Play a UPnP `res` URI on the given source.
 * @param {object} opts
 * @param {string} opts.sourceId  - Active source.
 * @param {string} opts.res       - DIDL-Lite `res` URI of the item.
 * @param {string} [opts.title]   - Track title (recommended; the backend uses
 *                                  it to register MPD stream titles since MPD
 *                                  otherwise falls back to the file path).
 * @param {string} [opts.artUri]  - Optional cover URL.
 * @param {number} [opts.duration] - Optional duration in seconds.
 * @param {string} opts.action    - 'play' | 'add'.
 */
export function upnpPlay({ sourceId, res, title, artUri, duration, serverName, action }) {
    // HQPlayer routing is decided by the backend (see queueItem).
    return apiPost('/library/upnp-play', {
        source_id:   sourceId,
        res,
        title,
        art_uri:     artUri || null,
        server_name: serverName || null,
        duration:    duration ?? null,
        action,
    });
}

/**
 * Execute a Roon browse action (Play Now, Add to Queue, …) by item_key.
 * @param {string} zoneId
 * @param {string} itemKey
 * @param {string} session - The browser it was listed in, by the name it gave (`session` of
 *   GET /library/roon-browse).
 * @param {number} level - How deep the list it is in is.
 * @returns {Promise<{list: object|null}>} `list`: the one Roon goes back to, as
 *   GET /library/roon-browse gives it — it closes the menu of an action it has run.
 */
export function roonAction(zoneId, itemKey, session, level) {
    const params = new URLSearchParams({ zone_id: zoneId, item_key: itemKey, session, level: String(level) });
    return apiPost(`/library/roon-action?${params}`, {});
}

/**
 * Move the music of a Roon zone to another, where it goes on (Roon's "Transfer zone"); the
 * player shows that zone from then on. Answered once the music is there.
 *
 * Never sent again by itself (`false`), its answer lost on the way back: the zone the music
 * has left may still hold a queue, which would then take its place.
 *
 * @param {string} fromZoneId - The zone whose music moves.
 * @param {string} toZoneId - The zone it goes to.
 * @returns {Promise<{ok: boolean, chosen: boolean}>} `chosen`: whether the player goes to
 *   that zone — not when another zone or source was chosen while the music was on its way.
 *   Rejects with the core's reason when it did not move.
 */
export function moveRoonMusic(fromZoneId, toZoneId) {
    return apiPost('/library/roon-transfer', { from_zone_id: fromZoneId, to_zone_id: toZoneId }, false);
}

/**
 * Wrap queueItem with success/error toast feedback.
 * Shared by ag-library-search and ag-library-browse to avoid duplicate toast logic.
 * When a network speaker left some of the tracks out, the toast says how many, and why.
 *
 * @param {Function} queueFn  - Async function that performs the queue operation.
 * @param {string}   label    - Human-readable item name shown in the toast.
 */
export async function queueWithFeedback(queueFn, label = '') {
    try {
        const missing = tracksLeftOut(await queueFn(), label);
        if (missing) showToast('warning', 'Added to queue', missing);
        else showToast('success', 'Added to queue', label);
    } catch (e) {
        console.error('[library] add to queue failed:', e);
        showToast('error', 'Add failed', e?.message || 'Could not add to queue');
    }
}

/**
 * Run a play action, surfacing a failure as a toast.
 *
 * The backend explains precisely why a play was refused — an expired stream, an
 * unreachable UPnP server, a source that cannot be routed to the current output.
 * Every play entry point used to drop that explanation into console.error, so a
 * refused play looked exactly like a click that did nothing. This relays the
 * server's own wording instead of inventing a second vocabulary for it.
 *
 * Failure only: a successful play is already announced by the music starting and
 * the player opening, so a toast there would be noise.
 *
 * @param {Function} playFn - Async function performing the play request.
 * @returns {Promise<boolean>} True when the play was accepted — callers use it to
 *                             decide whether to open the now-playing view.
 */
export async function playWithFeedback(playFn) {
    let shownNotice = null;
    const notice = setTimeout(() => {
        shownNotice = showToast('info', 'Starting playback',
                                'Sending the tracks to the player…', PLAY_NOTICE_DURATION);
    }, PLAY_NOTICE_AFTER);
    // What the play came to takes the notice's place when it is on screen: one toast for
    // one play, not "Starting playback" with the failure stacked under it.
    const tell = (...toast) => (shownNotice ? shownNotice.update(...toast) : showToast(...toast));
    try {
        const answer = await playFn();
        warnAboutRefusedTracks(answer, tell);
        const missing = tracksLeftOut(answer);
        if (missing) tell('warning', 'Some tracks were skipped', missing);
        return true;
    } catch (e) {
        console.error('[library] play failed:', e);
        tell('error', 'Playback failed', e?.message || 'Could not start playback');
        return false;
    } finally {
        clearTimeout(notice);
    }
}

/**
 * How long a play may take before the interface admits it is working on it.
 *
 * A play on HQPlayer is not instant: it answers once HQPlayer has opened the first
 * track — the others follow behind it — and HQPlayer answers the first command of a
 * connection only after an announcement delay of its own. MEASURED against HQPlayer
 * Embedded on the box, which is the quick case: 0.47 s for a file of the box
 * (2026-09-22), 1.9 s for a list whose first tracks a service no longer has
 * (2026-12-25). A remote instance is slower still — 2.37 s before it answers anything
 * at all. Until this notice, those seconds passed with nothing on screen, and the
 * album was clicked again.
 *
 * Above the first figure and below the others, so the common click, the one that
 * feels instant, says nothing at all.
 */
const PLAY_NOTICE_AFTER = 1500;

/** Short: the music itself takes over as the feedback, usually within a second. */
const PLAY_NOTICE_DURATION = 2500;

/** How many dropped titles the notice names before trailing off. */
const MAX_NAMED_REFUSALS = 5;

/** How long the count of the tracks waiting in the box's queue stays on screen. */
const LEFT_BEHIND_DURATION = 6000;

/**
 * Why a speaker does not have some tracks, when DSD has to do with it: the end of the
 * sentence that counts them.
 *
 * @param {number} dsd - How many of them are DSD files, which it does not play.
 * @param {number} missing - How many it does not have in all.
 * @returns {string} Empty when none is.
 */
function becauseOfDsd(dsd, missing) {
    if (!dsd) return '';
    return dsd === missing ? ': this speaker does not play DSD'
        : `, ${dsd} of them because this speaker does not play DSD`;
}

/**
 * The tracks a network speaker left out of a play or an add that otherwise succeeded, as
 * a sentence.
 *
 * Google Cast and AirPlay speakers play no DSD: an album with a few such files played
 * short, with nothing said (2026-12-25). `POST /library/queue` counts them: `tracks` is
 * how many the speaker took, `left_out` how many it did not, `dsd` how many of these for
 * that reason. An album of DSD alone is refused, and travels as an error.
 *
 * @param {{tracks?: number, left_out?: number, dsd?: number}} [answer] - What the play or
 *   the add answered; no other output gives `left_out`.
 * @param {string} [label] - What was added, named when several notices may follow each other.
 * @returns {string} Empty when the speaker took them all.
 */
function tracksLeftOut(answer, label = '') {
    const { tracks = 0, left_out: leftOut = 0, dsd = 0 } = answer ?? {};
    if (!leftOut) return '';
    const of = label ? ` of “${label}”` : '';
    return `${leftOut} of ${tracks + leftOut} tracks${of} left out${becauseOfDsd(dsd, leftOut)}.`;
}

/**
 * Tell the tracks a change of output left behind.
 *
 * The music follows the output chosen with the tracks after it, up to a number the core
 * sets: past it, the music ended there without a word (user decision, 2026-12-25). Nor do
 * the DSD files follow to a speaker that plays none: `dsd` says how many, and the message
 * says why (the same). What selects an output — PUT …/connection of a network speaker,
 * POST /steering/switch-output — answers `left_behind`, null when every track followed.
 *
 * Left by the box, they wait in its queue: an info, which leaves by itself. Left by a
 * speaker, they were in the list it is let go with: a warning, which stays until closed.
 *
 * @param {{left_behind?: {moved: number, left: number, dsd?: number, in_box_queue: boolean}
 *   |null}} [answer] - What the selection answered.
 */
export function tellTracksLeftBehind(answer) {
    const behind = answer?.left_behind;
    if (!behind) return;
    const { moved, left, dsd = 0, in_box_queue: inBoxQueue } = behind;
    const tracks = moved === 1 ? '1 track' : `${moved} tracks`;
    const why = becauseOfDsd(dsd, left);
    if (inBoxQueue) {
        showToast('info', `${tracks} moved`,
            `${left} more ${left === 1 ? 'stays' : 'stay'} in the box's queue${why}.`,
            LEFT_BEHIND_DURATION);
    } else {
        showToast('warning', `Only ${tracks} moved`, `${left} more did not follow${why}.`);
    }
}

/**
 * Warn about the tracks HQPlayer dropped from a push that otherwise succeeded.
 *
 * HQPlayer answers "OK" to a URL it then drops without an error of its own — a
 * file it cannot open, an address it cannot reach — and the only trace is the
 * entry missing from its playlist. `POST /library/queue` reports that: `tracks`
 * is what it kept, `refused` how many it lost and `refused_titles` which ones
 * (empty when a CDN redirect hides them). Nothing read those fields, so an
 * album simply played short, with nothing said. On HQPlayer they tell of the first
 * tracks only: the rest is sent while they play, and what it loses of them is said by
 * the core once it is over (`hqplayer_queue`, js/sse.js).
 *
 * A warning and not an error, because what was kept IS playing: this explains a
 * gap. Only a play can get here — a play that keeps nothing, and an add that
 * loses anything, answer 503 and travel as errors (see API.md, /library/queue).
 *
 * The same fields come back from a play on MPD whose first tracks a streaming
 * service could not provide, with `refused_by` naming the service: MPD skipped them
 * and plays the next (a HIGHRESAUDIO playlist on 2026-11-07, which the interface
 * had called "Playback failed" while the music played).
 *
 * @param {object} [result] - The queue response, when the caller returned one.
 * @param {Function} [tell] - What shows the warning: showToast, or the play notice's update.
 */
function warnAboutRefusedTracks(result, tell = showToast) {
    const refused = result?.refused;
    if (!refused) return;
    const titles = result.refused_titles || [];
    const named = titles.slice(0, MAX_NAMED_REFUSALS).join(', ')
        + (titles.length > MAX_NAMED_REFUSALS ? '…' : '');
    const kept = result.tracks;
    const by = result.refused_by;
    let what;
    if (by) {
        // A streaming service that could not provide the first tracks of a play on
        // MPD: MPD skipped them and plays the next. They stay in the queue, so
        // `tracks` counts them — no "of N" here. Titles in quotes, as the core
        // writes them ("That'll Be The Day" reads badly bare in a list).
        const quoted = titles.slice(0, MAX_NAMED_REFUSALS).map((t) => `“${t}”`).join(', ')
            + (titles.length > MAX_NAMED_REFUSALS ? '…' : '');
        what = refused === 1 && quoted
            ? `${by} could not provide ${quoted}: the next track plays`
            : `${by} could not provide ${refused === 1 ? 'a track' : `${refused} tracks`}`
              + (quoted ? ` (${quoted})` : '') + ': the next one plays';
    } else {
        what = refused === 1 && named
            ? `HQPlayer could not open ${named}`
            : `HQPlayer could not open ${refused} of ${refused + (kept || 0)} tracks`
              + (named ? `: ${named}` : '');
    }
    tell('warning', 'Some tracks were skipped', `${what}.`);
}
