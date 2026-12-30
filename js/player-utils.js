/**
 * @module PlayerUtils
 * @description Pure utilities shared by the AG player UI (mini + fullscreen).
 * Avoids duplicating identical helpers across `ag-now-playing` and
 * `ag-now-playing-fullscreen`.
 *
 * @dependency js/license-tiers.js - Whether this box has Pro, for the one label that
 *   depends on it
 */
import { proState } from './license-tiers.js';

/** Suppression window for stale "stopped" events arriving just after a
 *  user-initiated control (prev/next/play). The backend can briefly publish a
 *  title-less PlayerState while transitioning sources/tracks — we ignore it.
 *  The queue's play button believes a tap for as long (ag-library-queue.js). */
export const TRANSITION_GUARD_MS = 8000;

/**
 * Whether the player is currently inside the post-control suppression window.
 * @param {number|null} controlRecentTime - Result of `Date.now()` at the last
 *        control action, or `null` if none.
 * @returns {boolean}
 */
export function inTransition(controlRecentTime) {
    return controlRecentTime !== null
        && (Date.now() - controlRecentTime < TRANSITION_GUARD_MS);
}

/**
 * The output types of a network speaker — mirrors the core's
 * `core.network_speakers.SPEAKER_KINDS`: a UPnP renderer, a Google Cast speaker or an
 * AirPlay speaker.
 * @type {Set<string>}
 */
export const NETWORK_SPEAKER_TYPES = new Set(['upnp_renderer', 'cast_renderer', 'airplay_renderer']);

/**
 * The routing handle of HQPlayer as the output (`source_id` / `control_id`): the box's
 * own HQPlayer, or the one it sends to — the core's HQPLAYER_SOURCE_ID.
 * @type {string}
 */
export const HQPLAYER_SOURCE_ID = 'src_hqplayer';

/**
 * The box's own player (MPD) in `sources[]`: the entry that carries AG's queue on the box
 * — the library, a streaming service, the radio, a media server — whatever the content.
 * @type {string}
 */
export const MPD_SOURCE_ID = 'src_mpd';

/**
 * Transport drivers that manage DSD/volume in their own chain — mirrors the
 * backend `_NON_SOURCE_DRIVERS` set (modules/player/service.py: HQPlayer and
 * `SPEAKER_KINDS`): HQPlayer (own DSP chain) and a network speaker (its own
 * DAC/amplifier stage). For these drivers the UI keeps the volume control
 * available during DSD and hides the DSD lock.
 * @type {Set<string>}
 */
const SELF_MANAGED_DSD_DRIVERS = new Set([HQPLAYER_SOURCE_ID, ...NETWORK_SPEAKER_TYPES]);

/**
 * Whether an output entry (`PlayerState.outputs[]`, `GET /player/outputs`) is a
 * network speaker, of whichever kind.
 * @param {{type?: string}|null|undefined} output
 * @returns {boolean}
 */
export function isNetworkSpeakerOutput(output) {
    return NETWORK_SPEAKER_TYPES.has(output?.type);
}

/**
 * Whether an item/state is played by a self-managed transport driver.
 * Keys on the routing identity (`control_id`, spec §3) — display fields
 * (origin, display_name) never influence this — with `source_id` fallback.
 * @param {object|null} itemOrState - NowPlayingItem-like or PlayerState-like object.
 * @returns {boolean}
 */
export function isSelfManagedDriver(itemOrState) {
    return SELF_MANAGED_DSD_DRIVERS.has(itemOrState?.control_id ?? itemOrState?.source_id);
}

/**
 * Whether a player's own volume acts on the DSD track it plays. The core says it
 * (`volume_on_dsd`, told for a DSD track): HQPlayer and a network renderer handle DSD
 * in their own chain, the volume of a Roon zone of another room is its device's, and the
 * box's MPD does when it turns DSD into PCM before its volume — on a box where no output
 * takes DSD as it is. A core that does not say it leaves the list of self-managed drivers
 * to answer.
 * @param {object|null} itemOrState - SourceInfo-like or PlayerState-like object.
 * @returns {boolean}
 */
export function volumeActsOnDsd(itemOrState) {
    return itemOrState?.volume_on_dsd ?? isSelfManagedDriver(itemOrState);
}

/**
 * Whether a player shows its volume slider: it can set a volume, and the track is not
 * a DSD one its volume leaves alone. Read by the mini and the full-screen players.
 * @param {object|null} itemOrState - SourceInfo-like or PlayerState-like object.
 * @param {{format?:string, codec?:string}|string|null|undefined} fmtOrSourceFormat -
 *   The track's format, as isDsd reads it.
 * @returns {boolean}
 */
export function showsVolumeControl(itemOrState, fmtOrSourceFormat) {
    return !!itemOrState?.can_set_volume
        && (!isDsd(fmtOrSourceFormat) || volumeActsOnDsd(itemOrState));
}

/**
 * Whether a player shows the DSD padlock: a DSD track its volume leaves alone, so the
 * level is set on the amplifier. Read by the mini and the full-screen players.
 * @param {object|null} itemOrState - SourceInfo-like or PlayerState-like object.
 * @param {{format?:string, codec?:string}|string|null|undefined} fmtOrSourceFormat -
 *   The track's format, as isDsd reads it.
 * @returns {boolean}
 */
export function showsDsdLock(itemOrState, fmtOrSourceFormat) {
    return isDsd(fmtOrSourceFormat) && !volumeActsOnDsd(itemOrState);
}

/**
 * The output entry currently carrying the audio.
 *
 * `active_output_id` names it; the `active` flag is the fallback for a state
 * built before that field existed. Both come from `outputs[]`, which is the
 * single source of truth for what the outputs are doing (spec §5) — the flat
 * `output_label` is kept for compatibility but says nothing about their state.
 *
 * @param {object|null} state - PlayerState-like object.
 * @returns {object|null} The active `outputs[]` entry, or null when there is none.
 */
export function activeOutput(state) {
    const outputs = state?.outputs ?? [];
    return outputs.find(o => o.id === state?.active_output_id)
        ?? outputs.find(o => o.active)
        ?? null;
}

/**
 * The type of {@link shownOutput}'s entry for a Roon zone of another room. Not one of
 * `outputs[]`, which lists what this box plays through.
 * @type {string}
 */
const ROON_ZONE_TYPE = 'roon_zone';

/**
 * `outputs[].id` of the box's own output, its DAC.
 * @type {string}
 */
const BOX_OUTPUT_ID = 'local';

/**
 * Whether something is in the player, playing or paused, rather than nothing.
 * @param {object|null} state - PlayerState-like object, or one of its `sources[]`.
 * @returns {boolean}
 */
export function isInPlayer(state) {
    return state?.playback_status === 'Playing' || state?.playback_status === 'Paused';
}

/**
 * The output a player names for what it shows: the one its sound comes out of.
 *
 * Not {@link activeOutput}, which is one for the whole box while several things can be in
 * the player at once, each on its own output: AirPlay on the DAC, Roon in another room,
 * the queue paused on a speaker. Read there, the full-screen player named the speaker
 * over music the DAC played, and the DAC over a Roon zone across the house — with what
 * was only true of that other output: stopped, asleep, in error.
 *
 * - Roon in another room (`zone_elsewhere`): the zone, which `outputs[]` does not list.
 * - In the player: the output the item says it plays on (`played_on`), the box's own when
 *   it says none — a Roon zone of this box.
 * - Nothing in the player: the active output, where the queue would play.
 *
 * @param {object|null} state - PlayerState-like object, or one of its `sources[]` given
 *   the state's `outputs`.
 * @returns {{type?: string, name?: string}|null} An `outputs[]` entry, or the zone's: its
 *   type and its name, and nothing of a state AG is not told. Null when there is none.
 */
export function shownOutput(state) {
    if (state?.zone_elsewhere) {
        return { type: ROON_ZONE_TYPE, name: state.zone_display_name || state.output_label || 'Roon zone' };
    }
    if (!isInPlayer(state)) return activeOutput(state);
    const id = state.played_on ?? BOX_OUTPUT_ID;
    return (state.outputs ?? []).find(o => o.id === id) ?? null;
}

/**
 * Name of the output the audio goes to, for the output bar.
 *
 * Derived from `outputs[]` (spec §4) rather than the flat `output_label`: the
 * flat field is empty when the topology declares no converter node, which read
 * as "No output selected" on a box that has a perfectly good DAC.
 *
 * @param {object|null} state - PlayerState-like object.
 * @returns {string} The output name, or a placeholder when nothing is selected.
 */
export function outputLabel(state) {
    return shownOutput(state)?.name ?? state?.output_label ?? 'No output selected';
}

/**
 * Heading of the output bar, over the output's name.
 *
 * "Output → DAC" is only true of the box's own converter. A network speaker
 * (UPnP renderer, Google Cast or AirPlay speaker) or a Roon zone of another room
 * is no DAC of the box, and the name under the heading already says which it is:
 * the heading then reads "Output" alone, short enough for a phone held sideways.
 *
 * @param {object|null} state - PlayerState-like object.
 * @returns {string} The heading to show over the output's name.
 */
export function outputHeading(state) {
    const output = shownOutput(state);
    return isNetworkSpeakerOutput(output) || output?.type === ROON_ZONE_TYPE
        ? 'Output' : 'Output → DAC';
}

/**
 * Whether the selected output is sitting idle — the "selected but stopped"
 * case (spec §6.3): no item plays, yet the output stays selected and
 * controllable. Read from the output's own transport state, never inferred
 * from the absence of a now-playing item.
 *
 * @param {object|null} state - PlayerState-like object.
 * @returns {boolean}
 */
export function isOutputStopped(state) {
    return shownOutput(state)?.transport_state === 'STOPPED';
}

/**
 * Whether the selected output cannot be contacted — a speaker that is asleep or
 * off the network. Read from the output's own flag, not guessed from a missing
 * transport state: "I cannot reach it" and "I reached it and it said nothing"
 * are different answers and deserve different words.
 *
 * @param {object|null} state - PlayerState-like object.
 * @returns {boolean}
 */
export function isOutputUnreachable(state) {
    return shownOutput(state)?.reachable === false;
}

/**
 * Raw failure reported by the active output's engine, when it explains the
 * silence (e.g. the exclusive DAC held by another local service).
 * @param {object|null} state - PlayerState-like object.
 * @returns {string|null} The engine's own message, or null when the output is fine.
 */
export function activeOutputError(state) {
    return activeOutput(state)?.error ?? null;
}

/**
 * MPD's report of a track the box's relay of a streaming service refused, measured
 * on MPD 0.24.5: `Failed to decode "http://<box>:8000/qobuz/stream/<id>"; got HTTP
 * status 403`. Matched in two halves rather than as one sentence, so a rewording of
 * the glue between them does not lose it.
 */
const STREAMING_RELAY = /\/(?:qobuz|tidal|highresaudio)\/stream\//;
const REFUSED = /HTTP status 403\b/;

/**
 * The core's own sentence for a track a streaming service could not provide —
 * `HIGHRESAUDIO could not provide “Jolene”.` —, already in words: shown as it comes.
 * "Output unavailable" would blame an output that works.
 */
const COULD_NOT_PROVIDE = / could not provide /;

/**
 * MPD's report of a track it could not read, whatever the output: `Failed to decode
 * "<uri>"; <reason>` — measured on MPD 0.24.5 for a stream whose relay did not answer
 * at all (`Failed to connect to 127.0.0.1 port 8001 after 0 ms: Could not connect to
 * server`, the core not listening yet when MPD resumed its queue at boot) and for a
 * relay that answered an error (`got HTTP status 403`). An output that fails says
 * `Failed to open "<output>" (alsa); …` instead: "Output unavailable" said of the
 * first blamed an output that was playing a moment later.
 */
const TRACK_UNREADABLE = /Failed to decode /;

/**
 * Within it, a server that could not be reached at all, rather than one that answered:
 * libcurl's words, as MPD passes them on — measured with libcurl 8.14.1 on the x86 and
 * the ARM box (2026-11-08) for a port nobody listens on, a name that does not resolve
 * and an address that does not answer. "Connection timed out" only: "Operation timed
 * out" is a server reached that stopped sending.
 */
const UNREACHABLE = /Failed to connect|Could not resolve host|Connection timed out/;

/**
 * Plain-language rendering of {@link activeOutputError} — the raw ALSA/engine
 * string is never shown to the listener: this label is the message.
 *
 * On a box without Pro, the relays of the streaming services refuse every track,
 * those queued before the trial ended included (decision of 2026-10-15): MPD skips
 * them and plays what else the queue holds, reporting the refusal meanwhile. That is
 * no failure of the output, and is said as what it is. On a box with Pro the same
 * report means the service itself refused the track: it is said of the track, which
 * could not be read.
 * A queue of streaming tracks alone: MPD skips them all and stops, and the core keeps
 * the error it stopped on, on the local output, for a couple of minutes — so this label
 * says it too. The queue view says it in advance, with a padlock on each of those
 * tracks (`pro` on the queue item).
 *
 * A track a service could not provide comes in words from the core, and is shown as
 * it comes. Any other track MPD could not read is said of the track — not reached, or
 * not read —, not of the output.
 *
 * @param {string|null} raw - Value returned by {@link activeOutputError}.
 * @returns {string}
 */
export function outputErrorLabel(raw) {
    const text = raw ?? '';
    if (proState() === 'locked' && STREAMING_RELAY.test(text) && REFUSED.test(text)) {
        return 'Streaming services are part of the Pro edition';
    }
    if (COULD_NOT_PROVIDE.test(text)) return text;
    if (TRACK_UNREADABLE.test(text)) {
        return UNREACHABLE.test(text) ? 'Track could not be reached' : 'Track could not be read';
    }
    return /busy/i.test(text)
        ? 'Output in use by another player — stop it to play here'
        : 'Output unavailable';
}

/** How long a volume target overrides incoming levels (ms). */
export const VOLUME_GUARD_MS = 3000;

/**
 * Keep the volume the user just asked for on screen until the backend confirms
 * that exact value.
 *
 * A drag posts one command per movement, with no debounce, and they overlap.
 * Measured against a running box: the last command of a twelve-step drag was
 * answered 1.26 s later, and for the second before that the server was still
 * publishing the levels the finger had already left behind. Every one of those
 * is a value the listener is no longer on.
 *
 * The volume popover masks this by holding the dragged value for 1.5 s — which
 * makes the display correct by a quarter-second of margin rather than by
 * construction. A longer drag, a busier core or a slower box eats that margin
 * and the slider snaps back to a level nobody chose before jumping to the right
 * one. Stretching the timer would only move the race; the client is the one
 * side that knows what it asked for, so it holds until it sees that answer.
 *
 * Releases on the exact target (an approximation would let a neighbouring level
 * from the same drag pass for the destination), on a source change (the volume
 * then belongs to something else entirely), and on expiry — so a level the
 * device refused, or one another client changed, cannot freeze the slider.
 *
 * The window is deliberately longer than the popover's own hold: the popover
 * covers the round trip before any event arrives, this covers the events that
 * arrive carrying stale levels, and a guard that expired first would hand the
 * slider straight back to them. The cost is borne by an output that ANSWERS a
 * level other than the one it was given — one that quantises, or clamps: its
 * true level then shows a window later instead of at the popover's release.
 * A late truth, never a wrong one, and only on a device that rounds.
 *
 * Pure, like {@link applySeekGuard}: callers own the pending value and store
 * whatever comes back.
 *
 * @param {object} state - Incoming PlayerState.
 * @param {{target: number, at: number, sourceId: string|null}|null} pending - Change in flight.
 * @param {number} [now] - Injectable clock for tests.
 * @returns {{state: object, pending: object|null}} State to apply, and the guard to keep.
 */
export function applyVolumeGuard(state, pending, now = Date.now()) {
    if (!pending) return { state, pending: null };
    if ((state.source_id ?? null) !== pending.sourceId) return { state, pending: null };
    if (state.volume === pending.target || now - pending.at > VOLUME_GUARD_MS) {
        return { state, pending: null };
    }
    return { state: { ...state, volume: pending.target }, pending };
}

/** How long a seek target overrides incoming positions (ms). */
export const SEEK_GUARD_MS = 3000;
/** How far a reported position may sit from the target and still count as arrived (s). */
export const SEEK_ARRIVED_S = 3;

/**
 * Keep a seek target on screen until the backend's position catches up.
 *
 * A state event emitted while the seek was still travelling carries the
 * pre-seek position; applying it rewinds the progress bar for a tick before it
 * jumps forward, which reads as "the seek did not work" and invites the user to
 * seek again. The guard releases as soon as a report lands near the target, on a
 * track change (a new track resets the position to 0, which would otherwise look
 * like "not arrived"), and on expiry — so a seek the device actually refused
 * cannot freeze the bar.
 *
 * Pure: callers own the pending value and store whatever comes back.
 *
 * @param {object} state - Incoming PlayerState.
 * @param {{target: number, at: number, title: string|null}|null} pending - Seek in flight.
 * @param {number} [now] - Injectable clock for tests.
 * @returns {{state: object, pending: object|null}} State to apply, and the guard to keep.
 */
export function applySeekGuard(state, pending, now = Date.now()) {
    if (!pending) return { state, pending: null };
    if ((state.title ?? null) !== pending.title) return { state, pending: null };
    const elapsed = state.elapsed ?? 0;
    if (Math.abs(elapsed - pending.target) <= SEEK_ARRIVED_S
        || now - pending.at > SEEK_GUARD_MS) {
        return { state, pending: null };
    }
    return { state: { ...state, elapsed: pending.target }, pending };
}

/**
 * Decide the rollback after a REFUSED seek.
 *
 * A refusal is truthful, not transient: the backend answers 503 on
 * /player/control precisely when MPD declined and the position did not move
 * (a live radio stream, a Tidal first listen whose remux is still
 * downloading — see API.md). Sitting on the optimistic target until the
 * guard's expiry reads as a frozen player; the honest display is the position
 * the listener was actually at, restored immediately.
 *
 * Pure, like {@link applySeekGuard}: the caller owns the state and the
 * pending value and applies whatever comes back.
 *
 * @param {object|null} state - Current displayed state (elapsed already moved
 *        optimistically to the target).
 * @param {{target: number, at: number, title: string|null}|null} pending - Seek in flight.
 * @param {number|undefined} prevElapsed - Position captured just before the
 *        optimistic move.
 * @param {number|undefined} status - HTTP status of the failed control call.
 * @returns {object|null} The state to apply (pending must then be cleared), or
 *          null when no rollback is due: another status (the seek may have
 *          landed), no seek in flight, or the track changed meanwhile — the
 *          old position would be restored onto a different song.
 */
export function seekRefusalRollback(state, pending, prevElapsed, status) {
    if (status !== 503 || !pending || !state || prevElapsed === undefined) return null;
    if ((state.title ?? null) !== pending.title) return null;
    return { ...state, elapsed: prevElapsed };
}

/**
 * The command a play/pause tap sends: what the listener asked for, read from what
 * the screen shows — not a toggle the core would have to guess from the device's
 * state when it lands. That state can have moved since the screen drew it: a queue
 * that ran out turned a Pause into a Play of the whole queue, a source that took
 * over did the same (review, 2026-10-11). Repeating it is safe: a pause on a paused
 * player changes nothing.
 *
 * @param {boolean} playing - Whether the screen shows the music playing.
 * @returns {'play'|'pause'}
 */
export function playPauseIntent(playing) {
    return playing ? 'pause' : 'play';
}

/**
 * Decide the rollback after a REFUSED play/pause toggle.
 *
 * Same contract as {@link seekRefusalRollback}: a 503 from /player/control is
 * truthful — the transport state did not change — so the optimistic flip the
 * player applied while the request travelled must be undone at once, silently
 * (user decision: a control that visibly does not act is the honest message,
 * a toast would be noise for cases as rare as a mixerless output).
 *
 * A 403 is as truthful: refused for want of Pro, before anything was sent — a queue of
 * streaming tracks alone, or the box's own HQPlayer holding the DAC, on a box without
 * Pro. That one carries what to do, and the caller shows it; the rollback is the same.
 *
 * @param {object|null} state - Current displayed state (already flipped).
 * @param {{playing: boolean, playback_status: string, title: string|null}|null} anchor -
 *        Pre-flip values captured when the toggle was applied.
 * @param {number|undefined} status - HTTP status of the failed control call.
 * @returns {object|null} The state to apply, or null when no rollback is due
 *          (other status, no anchor, or the track changed meanwhile).
 */
export function toggleRefusalRollback(state, anchor, status) {
    if ((status !== 503 && status !== 403) || !anchor || !state) return null;
    if ((state.title ?? null) !== anchor.title) return null;
    return { ...state, playing: anchor.playing, playback_status: anchor.playback_status };
}

/**
 * Detect a DSD signal from either a FormatInfo-like object
 * (`{ format?, codec? }`) or a raw NowPlayingItem `source_format` string.
 * @param {{format?:string, codec?:string}|string|null|undefined} fmtOrSourceFormat
 * @returns {boolean}
 */
export function isDsd(fmtOrSourceFormat) {
    if (!fmtOrSourceFormat) return false;
    if (typeof fmtOrSourceFormat === 'string') {
        return fmtOrSourceFormat.toUpperCase().includes('DSD');
    }
    return (fmtOrSourceFormat.format || '').toUpperCase().includes('DSD')
        || (fmtOrSourceFormat.codec  || '').toUpperCase().includes('DSD');
}

/**
 * The hi-res label a format earns: its DSD level, MQA, or "Hi·Res" from 88.2 kHz.
 * Read by the format strip, which highlights its cells, and by the full player's badge,
 * which each wrote the same test of their own.
 *
 * A lossy stream earns none, whatever its rate: an AAC decoded at 96 kHz is still lossy,
 * and its FORMAT, from the core, reads "Lossy" — a "Hi·Res" badge beside it contradicted it.
 *
 * @param {{format?: string|null, sample_rate?: string|null}|null|undefined} fmt - FormatInfo.
 * @returns {string|null} The label, or null when the format is not hi-res.
 */
export function hiResLabel(fmt) {
    if (!fmt) return null;
    const f = (fmt.format || '').toUpperCase();
    if (f === 'LOSSY') return null;
    if (f.includes('DSD')) return fmt.format;
    if (f.includes('MQA')) return 'MQA';
    return parseFloat(fmt.sample_rate || '0') >= 88.2 ? 'Hi·Res' : null;
}

/**
 * A lossless stream's resolution, written as the signal path writes it: "24bit / 48kHz".
 * The rate keeps its decimal where it has one — 44.1, 88.2, 352.8.
 *
 * @param {number|null|undefined} bits - Bits per sample.
 * @param {number|null|undefined} rateHz - Sample rate, in Hz.
 * @returns {string} The label, or '' when either is unknown.
 */
export function resolutionLabel(bits, rateHz) {
    if (!(bits > 0) || !(rateHz > 0)) return '';
    const khz = (rateHz / 1000).toFixed(rateHz % 1000 === 0 ? 0 : 1);
    return `${bits}bit / ${khz}kHz`;
}

/**
 * Whether what plays is a live broadcast: a radio stream, with no end to count
 * down to and no position to seek to. A progress bar there showed its knob
 * stuck at the start, the time listened on one side and "−0:00" on the other.
 *
 * The core's answer (`live`), read as given: it is the rule the transport acts
 * on — a station the radio module knows, or a stream that names itself and has
 * no length — so a webradio another app started at an address the radio module
 * does not know reads as one here too. This side used to decide by itself, from
 * `origin` and the duration, and showed neither the "Live" marker nor greyed
 * Repeat and Shuffle on such a station while the core greyed Previous and Next.
 *
 * A core that predates the field sends none: the old reading answers then —
 * origin `'radio'` and no length — since the two packages update separately.
 *
 * @param {{live?: boolean, origin?: string|null, duration?: number|null}|null|undefined} state -
 *   The player state rendered.
 * @returns {boolean}
 */
export function isLiveStream(state) {
    if (typeof state?.live === 'boolean') return state.live;
    return state?.origin === 'radio' && !(Number(state?.duration) > 0);
}

/**
 * A track's format in a few words, as the library's chain line writes it under the
 * chain: "FLAC 24bit / 96kHz", "DSD128", "AAC 256kbps".
 *
 * Read from the FormatInfo the core builds (`_parse_format`): `format` holds the bit
 * depth of a PCM track, the level of a DSD one, or "Lossy"; `sample_rate` and `codec`
 * what they say. A lossy stream has no bit depth to give, so its bitrate stands in.
 *
 * @param {{format?: string|null, sample_rate?: string|null, bitrate?: string|null,
 *   codec?: string|null}|null|undefined} fmt - FormatInfo.
 * @returns {string} The words, or '' when the format is not known.
 */
export function formatLabel(fmt) {
    if (!fmt) return '';
    if (isDsd(fmt)) return fmt.format || fmt.codec || '';
    if ((fmt.format || '').toUpperCase() === 'LOSSY') {
        return [fmt.codec, fmt.bitrate].filter(Boolean).join(' ');
    }
    const resolution = [fmt.format, fmt.sample_rate].filter(Boolean).join(' / ');
    return [fmt.codec, resolution].filter(Boolean).join(' ');
}

/**
 * What the player shows a track of, for as long as it holds one: its source, and the zone
 * when it is Roon's — Roon in one room may name its formats, and in another not.
 *
 * Read by the format strip (`source`) and by the mini player, where the format keeps its
 * place from one track of it to the next.
 *
 * @param {{source_id?: string|null, zone_id?: string|null, playback_status?: string|null}|null|undefined} state
 *   - PlayerState.
 * @returns {string|null} A key to compare; null when it neither plays nor pauses anything.
 */
export function playKey(state) {
    if (!state?.source_id || !['Playing', 'Paused'].includes(state.playback_status)) return null;
    return [state.source_id, state.zone_id].filter(Boolean).join(' ');
}

/**
 * What one engine of the box is doing, by its entry in the player state's `sources[]`:
 * the box's player (MPD_SOURCE_ID), HQPlayer (HQPLAYER_SOURCE_ID), an input.
 *
 * Read from the entry's own `playback_status`, not from `playing`: the core sets
 * `playing` for Paused too — it means "in the player". Each entry carries its own state,
 * so an engine is told apart from another that plays at the same time (AirPlay on one
 * connector while the queue plays on another).
 *
 * @param {Array<{source_id?: string, playback_status?: string|null}>|null|undefined} sources
 *   - `sources[]` of a PlayerState.
 * @param {string} sourceId - The engine's `source_id`.
 * @returns {'playing'|'paused'|''} '' when the entry is missing or plays nothing.
 */
export function sourceDiffusion(sources, sourceId) {
    if (!sourceId) return '';
    const status = (sources ?? []).find(s => s?.source_id === sourceId)?.playback_status;
    if (status === 'Playing') return 'playing';
    if (status === 'Paused') return 'paused';
    return '';
}

/**
 * The name the chain line gives HQPlayer when the sound goes through it and comes out
 * further on. Its step carries the product's own name ("HQPlayer Desktop", "HQPlayer
 * Embedded"): the line is read at a glance, and the full-screen player names it whole.
 * @type {string}
 */
const HQPLAYER_STEP = 'HQPlayer';

/**
 * A step of the signal path that is HQPlayer's, or its NAA's: the core names them after
 * the product ("HQPlayer Desktop"), the box's hqplayerd service, or "HQPlayer NAA".
 * @type {RegExp}
 */
const HQPLAYER_LABEL = /hqplayer/i;

/**
 * What the library's chain line says: what is in the player, from where to where.
 *
 * The two ends of the signal path the core builds for the full-screen player (the
 * source, then the DAC, the network speaker or the Roon zone the sound reaches), with
 * HQPlayer in between when the sound goes through it — its step is the first of the
 * middle ones that calls itself HQPlayer: an NAA after it may too. Not when the path
 * starts with HQPlayer — no source named ahead of it —: it is already on the line. Then
 * the player's state and the track's format.
 *
 * With nothing in the player, the core's state names no source and builds no path: the
 * line names the source chosen in Sources and the output where the queue would play,
 * as "stopped" — or "unreachable" when that output does not answer —, and is drawn at
 * rest. With something in the player and no path, the source the player names, in its
 * state.
 *
 * "Unreachable" is said of the output the box reports on only: the box's outputs say
 * nothing of a Roon zone, named in their place at rest or playing in another room — the
 * queue's speaker asleep made the line say "Roon → Living room · Unreachable" of a zone
 * that answers.
 *
 * @param {object|null} state - PlayerState-like object.
 * @param {object} [rest] - What to name when nothing is in the player.
 * @param {string} [rest.source=''] - The source chosen in Sources.
 * @param {string} [rest.output=''] - Where that source would play when the page knows
 *   it better than the box's outputs do (a Roon zone); '' for the queue's output.
 * @returns {{steps: string[], status: ('playing'|'paused'|'stopped'|'unreachable'),
 *   format: string, rest: boolean}|null} The steps to name in order, the state, the
 *   format ('' when unknown), and whether nothing is in the player — the line is then
 *   greyed, whatever its word; null when there is nothing to name.
 */
export function chainLine(state, { source = '', output = '' } = {}) {
    const status = state?.playback_status;
    const inPlayer = isInPlayer(state);
    // At rest, where the queue would play: a Roon zone the state names then, chosen in AG
    // and stopped, is where Roon would — the page names it when Roon is the source chosen.
    const shown = inPlayer ? shownOutput(state) : activeOutput(state);
    // The output the box reports on is the one named, unless the page names another.
    const ownOutput = inPlayer || !output;
    const word = ownOutput && shown?.reachable === false ? 'unreachable'
        : !inPlayer ? 'stopped' : status === 'Paused' ? 'paused' : 'playing';
    const path = (state?.signal_path ?? []).map(step => step?.label).filter(Boolean);
    if (inPlayer && path.length > 0) {
        const steps = [path[0]];
        if (!HQPLAYER_LABEL.test(path[0]) && path.slice(1, -1).some(label => HQPLAYER_LABEL.test(label))) {
            steps.push(HQPLAYER_STEP);
        }
        if (path.length > 1) steps.push(path[path.length - 1]);
        return { steps, status: word, format: formatLabel(state.format), rest: false };
    }
    // Something in the player and no path to draw — a core that builds none — names the
    // source the player says, not the one chosen, and where the player plays it.
    const from = (inPlayer && state?.source_name) || source;
    const end = (!inPlayer && output) || shown?.name || state?.output_label || '';
    const steps = [from, end].filter(Boolean);
    if (steps.length === 0) return null;
    return { steps, status: word, format: inPlayer ? formatLabel(state?.format) : '', rest: !inPlayer };
}

/**
 * Extract a saturated-boost dominant `{r, g, b}` color from an image URL.
 * Samples a 16×16 downscale, averages, then amplifies the dominant channel
 * by 1.4× (and attenuates the others) for a livelier tint.
 *
 * Resolves `null` on tainted-canvas / load error.
 *
 * @param {string} url
 * @param {object} [opts]
 * @param {boolean} [opts.crossOrigin=true] - Set `img.crossOrigin = 'anonymous'`.
 *        Required for cross-origin URLs (e.g. backend cover proxy); set false
 *        for same-origin / blob URLs where CORS would block decoding.
 * @returns {Promise<{r:number, g:number, b:number}|null>}
 */
export function extractDominantColor(url, { crossOrigin = true } = {}) {
    return new Promise((resolve) => {
        const img = new Image();
        if (crossOrigin) img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width  = 16;
                canvas.height = 16;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, 16, 16);
                const data = ctx.getImageData(0, 0, 16, 16).data;
                let r = 0, g = 0, b = 0, count = 0;
                for (let i = 0; i < data.length; i += 4) {
                    r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
                }
                if (!count) return resolve(null);
                r = Math.round(r / count);
                g = Math.round(g / count);
                b = Math.round(b / count);
                const max = Math.max(r, g, b);
                const boost = 1.4;
                r = Math.min(255, Math.round(r * (max === r ? boost : 1 / boost)));
                g = Math.min(255, Math.round(g * (max === g ? boost : 1 / boost)));
                b = Math.min(255, Math.round(b * (max === b ? boost : 1 / boost)));
                resolve({ r, g, b });
            } catch (_) {
                resolve(null);
            }
        };
        img.onerror = () => resolve(null);
        img.src = url;
    });
}
