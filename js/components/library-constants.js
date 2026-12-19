/**
 * @module library-constants
 * @description Shared constants for Library components (source IDs, labels, icons).
 */

import { html } from 'lit';
import { iconRadio, iconHardDrive, iconMusicNote, iconWifi, iconLibrary, iconExternalLink, iconCast } from '../ag-icons.js';
import { apiGet } from '../api.js';

export const ROON_IDS = new Set(['src_mono-sgen', 'src_roon']);

/**
 * What a Roon view says when it has no zone to ask through. The core takes Roon's
 * albums, search, queue and browse through a zone and refuses them without one
 * (400, "zone_id required for Roon"): a view without a zone asks nothing and says
 * this, rather than showing that refusal as an error.
 */
export const ROON_ZONE_NEEDED = 'Select a Roon zone first';

/**
 * Whether a library view is on Roon with no zone to ask through: it then asks the
 * core nothing and says ROON_ZONE_NEEDED. The one test of the browse, the search and
 * the queue.
 *
 * @param {?string} sourceId - The source the view shows.
 * @param {?string} zoneId - The Roon zone it goes through, if any.
 * @returns {boolean} True for a Roon source with no zone.
 */
export function needsRoonZone(sourceId, zoneId) {
    return ROON_IDS.has(sourceId) && !zoneId;
}

export const SOURCE_LABELS = {
    'src_mono-sgen': 'Roon',
    src_roon: 'Roon',
    src_mpd: 'Local Library',
    src_qobuz: 'Qobuz',
    src_tidal: 'Tidal',
    src_highresaudio: 'HIGHRESAUDIO',
    src_radio: 'Radio',
    // Inputs. The backend already names them in plain words — 'AirPlay',
    // 'UPnP Bridge' — and these repeat that naming rather than invent one, so a
    // card reads the same wherever it is built.
    'src_shairport-sync': 'AirPlay',
    src_upmpdcli: 'UPnP Bridge',
};

/**
 * The streaming sources whose playlists AG can open and whose account playlists it can
 * write — the core answers 400 for any other (`/library/playlists*`,
 * `/library/playlist-tracks`). A service joins by being listed here once its branch
 * exists in the core; nothing else in the interface names it. BACKLOG: Tidal —
 * audiogravity.ops/BACKLOG.md, HIGHRESAUDIO entry.
 */
export const PLAYLIST_EDIT_SOURCES = new Set(['src_highresaudio', 'src_qobuz']);

/**
 * Whether an item can be offered "Add to playlist".
 *
 * A purchased HIGHRESAUDIO item (`vault:` id) cannot: HRA files purchases in a tree
 * of their own, with playlists of their own. That rule also covers an account
 * without a subscription — it browses and plays its purchases alone.
 *
 * @param {string} sourceId - The item's source.
 * @param {string|null|undefined} itemId - The item's id on that source.
 * @returns {boolean}
 */
export function canAddToPlaylist(sourceId, itemId) {
    return PLAYLIST_EDIT_SOURCES.has(sourceId)
        && typeof itemId === 'string' && itemId !== '' && !itemId.startsWith('vault:');
}

/**
 * Whether a playlist can be opened on a page of its own — to see its tracks and play
 * it from one of them. The account's playlists and the service's alike.
 *
 * @param {string} sourceId - The playlist's source.
 * @param {string|null|undefined} playlistId - Its id, as the browse lists it.
 * @returns {boolean}
 */
export function canOpenPlaylist(sourceId, playlistId) {
    return PLAYLIST_EDIT_SOURCES.has(sourceId) && typeof playlistId === 'string' && playlistId !== '';
}

/**
 * Whether a playlist can be edited — renamed, deleted, its tracks removed. Only the
 * account's own, which the core lists as `mine:<id>`; the service's selections, and on
 * Qobuz a playlist the account merely follows, are read-only.
 *
 * @param {string} sourceId - The playlist's source.
 * @param {string|null|undefined} playlistId - Its id, as the browse lists it.
 * @returns {boolean}
 */
export function canEditPlaylist(sourceId, playlistId) {
    return canOpenPlaylist(sourceId, playlistId) && playlistId.startsWith('mine:');
}

/**
 * Whether a playlist can be created, empty, in the account behind a source — the
 * "New playlist" tile of the account's playlists.
 *
 * @param {string} sourceId
 * @returns {boolean}
 */
export function canCreatePlaylist(sourceId) {
    return PLAYLIST_EDIT_SOURCES.has(sourceId);
}

export const SOURCE_ICONS = {
    'src_mono-sgen': html`<span class="lib-src-logo-roon" role="img" aria-label="Roon"></span>`,
    src_roon: html`<span class="lib-src-logo-roon" role="img" aria-label="Roon"></span>`,
    src_mpd: html`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Local Library">${iconLibrary}</svg>`,
    src_qobuz: html`<img src="./pics/qobuz.webp" alt="Qobuz" width="24" height="24" style="object-fit:contain">`,
    src_tidal: html`<span class="lib-src-logo-tidal" role="img" aria-label="Tidal"></span>`,
    src_highresaudio: html`<span class="lib-src-logo-hra" role="img" aria-label="HIGHRESAUDIO"></span>`,
    src_radio: html`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Radio">${iconRadio}</svg>`,
    'src_shairport-sync': html`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="AirPlay">${iconWifi}</svg>`,
    src_upmpdcli: html`<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="UPnP Bridge">${iconCast}</svg>`,
    default: '♪',
};

/**
 * A source's own mark, for the one place a brand is shown instead of being named:
 * the line above the album grid. Kept beside SOURCE_ICONS so a source's visual
 * identity has a single home — the header used to build this inline, which put the
 * same thing in two files.
 *
 * The four that have one are the streaming services and Roon, whose logos ARE their
 * names written out; the local library and a UPnP server are named, because naming them
 * says more than a glyph would.
 *
 * Two <img> rather than a CSS background: a background paints nothing when the file is
 * missing, when the browser is in forced-colours mode, or on a first offline load, and
 * the line would then be empty with nothing to say which source is open. An <img> falls
 * back to its alt text, which is the name. The variants are positive and negative
 * artwork; CSS shows one and hides the other, and a hidden one is not announced twice.
 */
export const SOURCE_MARKS = {
    src_highresaudio: html`
        <img class="lib-src-mark lib-src-mark-light" src="./pics/hra-logo-light.webp"
             alt="HIGHRESAUDIO" width="55" height="40">
        <img class="lib-src-mark lib-src-mark-dark" src="./pics/hra-logo-dark.webp"
             alt="HIGHRESAUDIO" width="55" height="40">`,
    // Qobuz, Tidal and Roon are wordmarks like HIGHRESAUDIO's, and each is sized apart
    // from the others in css/components/library-sources.css — see there for the measured
    // reason: their proportions run from 3.7:1 to 7.5:1, and the share of the image their
    // name occupies runs from 11 % to 99 %, so neither one height nor one width makes
    // four comparable marks.
    src_qobuz: html`
        <img class="lib-src-mark lib-src-mark-qobuz lib-src-mark-light" src="./pics/qobuz-logo-light.webp"
             alt="Qobuz" width="74" height="20">
        <img class="lib-src-mark lib-src-mark-qobuz lib-src-mark-dark" src="./pics/qobuz-logo-dark.webp"
             alt="Qobuz" width="74" height="20">`,
    src_tidal: html`
        <img class="lib-src-mark lib-src-mark-tidal lib-src-mark-light" src="./pics/tidal-logo-light.webp"
             alt="Tidal" width="98" height="13">
        <img class="lib-src-mark lib-src-mark-tidal lib-src-mark-dark" src="./pics/tidal-logo-dark.webp"
             alt="Tidal" width="98" height="13">`,
};

/* Roon answers to two source ids — a box running Roon Server reports one, a Roon Bridge
   the other — and both must show the same mark, or the line would name the brand on one
   box and show it on the next. ROON_IDS is the list; writing the entry once and mapping
   it over them keeps the two from drifting apart. */
const roonMark = html`
    <img class="lib-src-mark lib-src-mark-roon lib-src-mark-light" src="./pics/roon-logo-light.webp"
         alt="Roon" width="63" height="15">
    <img class="lib-src-mark lib-src-mark-roon lib-src-mark-dark" src="./pics/roon-logo-dark.webp"
         alt="Roon" width="63" height="15">`;
for (const id of ROON_IDS) SOURCE_MARKS[id] = roonMark;

/* ─── Stream origin / provider (Now Playing badge) ───
 * The backend now-playing payload tags each item with an `origin` kind
 * (independent of transport, since Tidal/Qobuz/UPnP/local all flow over MPD).
 * These map that kind to a human label + a 24×24 icon for <ag-source-badge>. */

/** Wrap an ag-icons glyph (a Lit `svg` fragment) into a renderable 24×24 svg. */
const originSvg = (glyph, label) => html`
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"
         role="img" aria-label=${label}>${glyph}</svg>`;

export const ORIGIN_LABELS = {
    tidal: 'Tidal',
    qobuz: 'Qobuz',
    highresaudio: 'HIGHRESAUDIO',
    roon: 'Roon',
    radio: 'Radio',
    upnp: 'UPnP',
    // The music on the box, named the way it has always been shown. These are
    // fallbacks for the window before `GET /player/origins` answers, so each one
    // must AGREE with the core rather than differ from it: this entry used to say
    // 'Library', and correcting it cost a second table mapping origins back to
    // source ids just to recover the word.
    library: 'Local Library',
    airplay: 'AirPlay',
    mpris: 'Stream',
    // Content AG did not start: a third-party controller is driving the
    // renderer or HQPlayer. Missing here, the badge showed the raw key.
    external: 'External',
};

export const ORIGIN_ICONS = {
    tidal: SOURCE_ICONS.src_tidal,
    qobuz: SOURCE_ICONS.src_qobuz,
    highresaudio: SOURCE_ICONS.src_highresaudio,
    roon: SOURCE_ICONS.src_roon,
    radio: originSvg(iconRadio, 'Radio'),
    upnp: originSvg(iconHardDrive, 'UPnP'),
    library: originSvg(iconMusicNote, 'Library'),
    airplay: originSvg(iconWifi, 'AirPlay'),
    mpris: originSvg(iconMusicNote, 'Stream'),
    external: originSvg(iconExternalLink, 'External'),
};

/**
 * Fetch origin labels from the backend and merge into ORIGIN_LABELS.
 * Only text labels are updated — icons remain JS-rendered.
 * Idempotent and safe to call multiple times. Call once at app startup
 * (fire-and-forget); static fallbacks remain in effect until resolved.
 * @returns {Promise<void>}
 */
export async function initOriginLabels() {
    try {
        const labels = await apiGet('/player/origins');
        Object.assign(ORIGIN_LABELS, labels);
    } catch {
        // Backend unreachable — static fallbacks remain in effect.
    }
}

/**
 * Resolve the display badge for a now-playing origin.
 * @param {string|null|undefined} origin - origin kind from the now-playing payload
 * @param {string|null} [name] - specific provider name (e.g. UPnP server) overriding the label
 * @returns {{icon: import('lit').TemplateResult|string, label: string}|null} null when unknown
 */
export function originBadge(origin, name) {
    if (!origin) return null;
    const icon = ORIGIN_ICONS[origin] ?? ORIGIN_ICONS.library;
    const label = name || originLabel(origin);
    return { icon, label };
}

/**
 * Specific provider name to hand {@link originBadge} for a now-playing entry.
 *
 * `origin_name` is what the core publishes whenever it can name the provider
 * behind the transport: the UPnP/DLNA server a stream comes from, the station a
 * radio URL was recognised as. Nothing read it, so a MinimServer stream badged
 * "UPnP" and a station badged "Radio" — the generic word, when the specific one
 * was already in the payload.
 *
 * It is empty for a playback AG did not start. HQPlayer driven from its own
 * remote reports `origin: 'external'` and no track identity at all — the API's
 * Status does not expose one — and the badge then read "External", which names
 * nobody. The transport is the one thing AG can still name there, so it is
 * named. Only for `external`: when HQPlayer plays content AG pushed, the origin
 * IS known (the library, Qobuz…) and naming the processor instead would hide it.
 *
 * @param {{origin?: string, origin_name?: string, protocol?: string}} item -
 *   A now-playing entry (a `sources[]` row of the player state, or an item
 *   built from one).
 * @returns {string} The specific name, or '' when the generic origin label is
 *   the answer.
 */
export function originBadgeName(item) {
    if (!item) return '';
    if (item.origin_name) return item.origin_name;
    if (item.origin === 'external' && item.protocol === 'hqplayer') return 'HQPlayer';
    return '';
}

/**
 * Resolve the display label for a stream origin kind, falling back to the raw
 * kind when unknown.
 * @param {string|null|undefined} origin - origin kind (e.g. 'qobuz', 'radio').
 * @returns {string} The human label.
 */
export function originLabel(origin) {
    return ORIGIN_LABELS[origin] || origin || '';
}

/**
 * Queue header label: prefer the currently-playing item's real source (its
 * `origin`) over the browsed source, so a radio stream queued from the Local
 * Library reads "Radio", and only fall back to the browsed source when nothing
 * is playing.
 *
 * This used to carry a second table, origin → source id, for one reason: the
 * backend named the local library "Library" while the interface showed "Local
 * Library", so the origin label could not be used as it stood. The two
 * vocabularies are one now — ORIGIN_LABELS is filled from `GET /player/origins`
 * — and the detour with it.
 *
 * @param {string|null|undefined} origin - now-playing origin of the current queue item
 * @param {string} sourceId - the browsed source id
 * @returns {string}
 */
export function queueSourceLabel(origin, sourceId) {
    if (origin && ORIGIN_LABELS[origin]) return ORIGIN_LABELS[origin];
    return SOURCE_LABELS[sourceId] || sourceId;
}

/** Source kinds the picker offers as something to open. A UPnP server belongs
 *  here too, but it reaches the screen through its own endpoint, not `sources[]`. */
export const BROWSE_KINDS = new Set(['library', 'streaming', 'roon', 'radio']);

/** Kinds that are listed but never opened: an input puts out sound — so it is a
 *  source — but it HIDES the source behind it. What a phone pushes over AirPlay
 *  has an identity the box cannot see, so there is no catalogue on this side of
 *  the door. Touching one opens the player, which is all there is to do with it. */
export const INPUT_KINDS = new Set(['input']);

/**
 * The steering service (POST /steering/switch-output) of the services whose steering
 * name is not their own, keyed by the id without its `src_` — the core's alias table
 * (_TOPOLOGY_ID_MAP, modules/steering/device_switcher.py). Sent unaliased, the AirPlay
 * receiver's switch went through, but past the warning the interface gives before
 * restarting it. Roon Bridge runs as `mono-sgen`.
 */
export const STEERING_ALIASES = {
    'shairport-sync': 'airplay',
    'shairport_sync': 'airplay',
    'mono-sgen':      'roonbridge',
    'roonbridge':     'roonbridge',
};

/* ─── Searchable library sources ─── */

/** Maps known source IDs to a display label and a deduplication group
 *  (e.g. src_roon + src_mono-sgen collapse to a single "Roon"). */
export const SOURCE_META = {
    'src_mono-sgen': { label: 'Roon',  group: 'roon'  },
    src_roon:        { label: 'Roon',  group: 'roon'  },
    src_mpd:         { label: 'Local Library', group: 'mpd' },
    src_qobuz:       { label: 'Qobuz', group: 'qobuz' },
    src_tidal:       { label: 'Tidal', group: 'tidal' },
    // The name is written HIGHRESAUDIO, in full capitals, everywhere it is shown:
    // it is the brand as its owner defines it, and the corporate identity supplied
    // with their API is part of the agreement that allows the integration to exist.
    // There is no abbreviated form of this name, here or anywhere: `short` used to
    // stand in for it above the album grid, which is exactly where its owner asked for
    // their mark instead. The field is gone from the vocabulary rather than merely
    // unset here — left in place it would have quietly reactivated on the next source
    // given one, in a header that no longer reads it.
    src_highresaudio:{ label: 'HIGHRESAUDIO', group: 'highresaudio' },
    src_radio:       { label: 'Radio', group: 'radio' },
};

/** Reverse of SOURCE_META: dedup group → its canonical meta ({label, group}). */
export const GROUP_META = Object.values(SOURCE_META).reduce((acc, m) => {
    if (!acc[m.group]) acc[m.group] = m;
    return acc;
}, {});

/** Origin → browse source, kept ONLY for a core that predates
 *  `content_source_id`. The frontend and backend are separate packages and can be
 *  a version apart; without this the degradation is not "as before" but worse than
 *  before — a station would resolve to the engine, so the sources screen would
 *  light Local Library and the banner's Switch would open the local album grid.
 *  Delete it when the oldest supported core sends the field. */
const ORIGIN_TO_SOURCE_ID_LEGACY = {
    qobuz: 'src_qobuz',
    tidal: 'src_tidal',
    highresaudio: 'src_highresaudio',
    radio: 'src_radio',
};

/**
 * Identify the SOURCE currently playing, as distinct from the transport engine.
 * Qobuz/Tidal/HIGHRESAUDIO and local files all play over the MPD engine
 * (``source_id === 'src_mpd'``) but come from different sources, so the library
 * view — which is organised by source — cannot use the transport id.
 *
 * The backend answers that now, in `content_source_id`. This used to be worked
 * out here from `origin`, against a local table of four rows: a copy of one the
 * core already had, and one that could not answer for a UPnP media server at
 * all. `source_id` remains the fallback for a core that predates the field.
 *
 * @param {{source_id?:string, content_source_id?:string, origin?:string, origin_name?:string}} state
 * @returns {{id:string, group:string, label:string}}
 */
export function resolvePlayingSource(state) {
    const id = state?.content_source_id
        || ORIGIN_TO_SOURCE_ID_LEGACY[state?.origin]
        || state?.source_id || '';
    const group = SOURCE_META[id]?.group ?? id;
    const label = state?.origin_name
        || GROUP_META[group]?.label
        || ORIGIN_LABELS[state?.origin] || id.replace('src_', '');
    return { id, group, label };
}

/**
 * Build the deduplicated list of searchable library sources for the search bar.
 * Combines playback-pipeline sources with known UPnP/DLNA media servers (which
 * are not part of the pipeline). mpris receivers (AirPlay, the upmpdcli bridge)
 * are dropped — they expose no library API. Entries the backend marks
 * `selectable: false` are dropped too: a network renderer is an output and
 * HQPlayer a processor, so they appear among the playing sources for the player
 * to render but hold no catalogue to browse.
 *
 * @param {Array<{source_id:string, name?:string, protocol?:string, selectable?:boolean}>} rawSources - pipeline sources
 * @param {Array<{id:string, friendly_name?:string, location?:string}>} [upnpServers] - known UPnP servers
 * @returns {Array<{id:string, label:string, group:string, location:string}>}
 */
export function normalizeSearchSources(rawSources, upnpServers = []) {
    const seen = new Set();
    const sources = (rawSources ?? []).reduce((acc, s) => {
        if (s.protocol === 'mpris' || s.selectable === false) return acc;
        // The radio is left out ON PURPOSE, not by omission. Its catalogue is not
        // under /library/*: stations are searched on the Radio screen, by country,
        // genre and codec — a different shape of query. Listing it here would put
        // a "Radio" option in this picker that answers 400 to every search.
        // Wiring /radio/search into this bar is tracked in BACKLOG.md.
        if (s.kind === 'radio' || s.kind === 'input') return acc;
        const meta = SOURCE_META[s.source_id] ?? { label: s.name ?? s.source_id, group: s.source_id };
        if (seen.has(meta.group)) return acc;
        seen.add(meta.group);
        acc.push({ id: s.source_id, label: meta.label, group: meta.group, location: '', pro: s.pro === true });
        return acc;
    }, []);
    for (const srv of upnpServers ?? []) {
        if (seen.has(srv.id)) continue;
        seen.add(srv.id);
        // A media server is Pro (the core's editions): only a box with Pro lists one.
        sources.push({ id: srv.id, label: srv.friendly_name || 'UPnP', group: srv.id, location: srv.location || '', pro: true });
    }
    return sources;
}

/* ─── Radio — curated dropdowns ─── */

/** ISO 3166-1 alpha-2 codes for the country picker in the Radio search. */
export const RADIO_COUNTRIES = [
    { code: '', label: 'All countries' },
    { code: 'FR', label: 'France' },
    { code: 'GB', label: 'United Kingdom' },
    { code: 'US', label: 'United States' },
    { code: 'DE', label: 'Germany' },
    { code: 'IT', label: 'Italy' },
    { code: 'ES', label: 'Spain' },
    { code: 'NL', label: 'Netherlands' },
    { code: 'BE', label: 'Belgium' },
    { code: 'CH', label: 'Switzerland' },
    { code: 'CA', label: 'Canada' },
    { code: 'AU', label: 'Australia' },
    { code: 'JP', label: 'Japan' },
    { code: 'BR', label: 'Brazil' },
    { code: 'SE', label: 'Sweden' },
    { code: 'NO', label: 'Norway' },
    { code: 'DK', label: 'Denmark' },
    { code: 'FI', label: 'Finland' },
    { code: 'PL', label: 'Poland' },
    { code: 'IE', label: 'Ireland' },
];

/** Genre tags accepted by the Radio Browser API ``tag`` filter. */
export const RADIO_GENRES = [
    { tag: '', label: 'All genres' },
    { tag: 'classical', label: 'Classical' },
    { tag: 'jazz', label: 'Jazz' },
    { tag: 'rock', label: 'Rock' },
    { tag: 'pop', label: 'Pop' },
    { tag: 'electronic', label: 'Electronic' },
    { tag: 'ambient', label: 'Ambient' },
    { tag: 'blues', label: 'Blues' },
    { tag: 'folk', label: 'Folk' },
    { tag: 'world', label: 'World' },
    { tag: 'news', label: 'News' },
    { tag: 'talk', label: 'Talk' },
    { tag: 'oldies', label: 'Oldies' },
    { tag: 'reggae', label: 'Reggae' },
    { tag: 'soul', label: 'Soul' },
    { tag: 'hip hop', label: 'Hip-hop' },
    { tag: 'metal', label: 'Metal' },
    { tag: 'country', label: 'Country' },
    { tag: 'house', label: 'House' },
];

/**
 * The radio's Halloween genre, offered on 31 October only (ag-library-radio): stations the
 * catalogue tags ``halloween`` — 13 through the core's /radio/search on 2026-10-27, MP3 and AAC.
 */
export const RADIO_HALLOWEEN_GENRE = { tag: 'halloween', label: '🎃 Halloween' };
