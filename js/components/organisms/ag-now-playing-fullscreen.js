/**
 * @module AgNowPlayingFullscreen
 * @description Fullscreen player overlay. Opens via swipe-up (mobile) or expand
 * button (desktop) from ag-now-playing, triggered by the ``np-expand`` window event.
 *
 * Connects to GET /player/state SSE for live playback state.
 * Slides up from the bottom on open; slides down on close (back button or swipe-down).
 * Adds ``body.npfs-open`` while visible so the topbar can animate out.
 *
 * @element ag-now-playing-fullscreen
 *
 * @listens window:np-expand — Opens the fullscreen player
 *
 * @dependency css/components/now-playing-fullscreen.css
 * @dependency js/core/LicenseController.js - Keeps `_license` in step with the box's licence
 * @dependency ag-pro-lock - The padlock of a next track a box without Pro skips
 */

import { LitElement, html, nothing } from 'lit';
import { styleMap } from 'lit/directives/style-map.js';
import { apiGet, apiPost } from '../../api.js';
import '../molecules/ag-sleep-timer.js';
import '../molecules/ag-playback-controls.js';
import '../molecules/ag-progress-bar.js';
import '../molecules/ag-format-strip.js';
import '../molecules/ag-volume-popover.js';
import '../molecules/ag-vu-meter.js';
import '../atoms/ag-filter-bar.js';
import '../atoms/ag-connector-badge.js';
import '../atoms/ag-dsd-lock.js';
import '../atoms/ag-pro-lock.js';
import '../atoms/ag-track-meta.js';
import '../atoms/ag-library-playlist-btn.js';
import { requestPlaylistAdd } from '../molecules/ag-playlist-picker.js';
import { subscribePlayerState } from '../../library-store.js';
import { coverUrl, fmtDuration, pickPrimaryCoverToken } from '../utils-lit.js';
import { extractDominantColor, inTransition, showsVolumeControl, showsDsdLock, shownOutput, outputLabel, outputHeading, isOutputStopped, isOutputUnreachable, outputErrorLabel, applySeekGuard, applyVolumeGuard, seekRefusalRollback, toggleRefusalRollback, playPauseIntent, isLiveStream, hiResLabel, isNetworkSpeakerOutput, playKey, HQPLAYER_SOURCE_ID } from '../../player-utils.js';
import { getSleepTimer, setSleepTimer, cancelSleepTimer } from '../../player-api.js';
import { iconChevronDoubleDown, iconQueuePlay, iconOutput, iconMusicNote, iconGauge, iconNetwork } from '../../ag-icons.js';
import { canAddToPlaylist, originBadge, originBadgeName } from '../library-constants.js';
import { GESTURE_SLOP_PX } from '../../core/gesture-constants.js';
import { isLicensed, isLockedSource, openLicensePanel, proState } from '../../license-tiers.js';
import { SHOWCASE_OPEN_EVENT, SHOWCASE_STATE_EVENT } from './ag-vu-showcase.js';
import { LicenseController } from '../../core/LicenseController.js';
import { showToast } from '../../ui-helpers.js';

const _ALLOWED_ACTIONS = new Set([
    'toggle', 'next', 'prev', 'seek',
    'set_volume', 'set_repeat', 'set_shuffle',
]);

// ── Drag-to-dismiss tuning (module-level so swipe handlers don't pay a
// class-static lookup per touchmove) ──
const SWIPE_COMMIT_PX   = 150;  // release past this distance commits the close
const SWIPE_REF_PX      = 600;  // normalisation denominator (≈ phone height)
const SWIPE_SCALE_MAX   = 0.08; // shrink up to 8 %
const SWIPE_RADIUS_MAX  = 24;   // corner radius up to 24 px
const SWIPE_OPACITY_MAX = 0.15; // fade up to 15 %
// Horizontal source-switch tuning
const SWIPE_SWITCH_COMMIT_PX  = 80;   // horizontal distance to commit a source switch
const SWIPE_SWITCH_RUBBER_MAX = 40;   // max translateX (px) during the rubberbanded drag
const SWIPE_DEAD_ZONE_PX      = GESTURE_SLOP_PX;  // axis-lock dead-zone, shared app-wide

/** Where this device keeps what the cover's place shows: the cover or the level meter. */
const COVER_VIEW_KEY = 'npfsCoverView';

/** The two things the cover's place can show (ag-filter-bar's options). */
const COVER_VIEWS = [{ label: 'Cover', value: 'cover' }, { label: 'VU meter', value: 'meters' }];

export class AgNowPlayingFullscreen extends LitElement {
    static properties = {
        _state:        { state: true },
        _open:         { state: true },
        _bgColor:      { state: true },
        _nextTrack:    { state: true },
        _sleepEnd:     { state: true },
        _coverSwapped: { state: true },
        /** All concurrently active sources — drives the dots source-switcher. */
        _sources:          { state: true },
        /** Cover token that failed to load — triggers placeholder fallback. */
        _coverErrorToken:  { state: true },
        /** 'cover' or 'meters': what the cover's place shows, kept per device. */
        _coverView:        { state: true },
        _showcaseOpen:     { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this._state        = null;
        this._open         = false;
        this._bgColor      = '';
        this._nextTrack    = null;
        this._sleepEnd     = null;
        this._coverErrorToken = null;
        // The level meter in the cover's place, as this device last chose
        // (MemoryCache, published by common.js in the app; absent, the cover).
        this._coverView = window.MemoryCache?.get?.(COVER_VIEW_KEY, 'cover') === 'meters' ? 'meters' : 'cover';
        /** The showcase is open over this player: its own dials pause, out of sight. */
        this._showcaseOpen = false;
        this._onShowcaseState = (e) => { this._showcaseOpen = !!e.detail?.open; };
        // Reset on track / source / station change so a fresh listen always
        // starts in the canonical "station identity first" layout.
        this._coverSwapped = false;
        // Per-token tint cache so re-swapping doesn't re-run canvas reads.
        this._tintByToken  = new Map();
        this._sleepTimeout = null;
        this._unsubscribeState = null;
        this._prevTitle    = null;
        this._prevSourceId    = null;
        this._prevStationToken = null;
        this._targetSourceId  = null;
        /** @type {boolean} True when the user manually picked a source — suspends auto-follow. */
        this._userSourceOverride = false;
        this._touchStartY  = 0;
        this._touchStartX  = 0;
        /** 'dismiss' | 'switch' | null — locked after the dead-zone. */
        this._gestureType  = null;
        /** All concurrently active sources, populated from SSE state.sources. */
        this._sources      = [];
        this._panelEl      = null;
        this._prevCoverToken  = null;
        this._pendingColorUrl = null;
        /** Keeps `_license`: the box's licence (/license/status) as ag-tabs read it, null
         *  until read — and re-renders, the field not being reactive here. */
        this._licenseCtl        = new LicenseController(this);
        this._controlRecentTime = null;
        this._boundOpen      = (e) => this._openPlayer(e.detail?.source_id ?? null, e.detail?.item ?? null);
        this._boundTouchStart = this._onTouchStart.bind(this);
        this._boundTouchMove  = this._onTouchMove.bind(this);
        this._boundTouchEnd   = this._onTouchEnd.bind(this);
        this._boundTouchCancel = this._onTouchCancel.bind(this);
    }

    connectedCallback() {
        super.connectedCallback();
        window.addEventListener('np-expand', this._boundOpen);
        window.addEventListener(SHOWCASE_STATE_EVENT, this._onShowcaseState);
        // Renderer routing, queue and "Up next" now come from PlayerState
        // (outputs[] / queue_next) — single source of truth, no separate
        // renderer_status subscription (spec decision #2).
        // Restore any backend-armed sleep timer (e.g. set before the app
        // was reloaded / closed). The backend is authoritative.
        this._syncSleepTimer();
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('np-expand', this._boundOpen);
        window.removeEventListener(SHOWCASE_STATE_EVENT, this._onShowcaseState);
        this._closeSse();
        // Only clear the local UI timeout — the backend timer must keep running.
        this._clearLocalSleepTimeout();
        this._pendingColorUrl = null;
    }

    // ------------------------------------------------------------------
    // Open / close
    // ------------------------------------------------------------------

    /**
     * Whether what plays here is behind a padlock: controlling Roon or HQPlayer is Pro and
     * the box has no Pro (the core's `pro` on the player state). The player itself — what
     * plays, the timer, the queue, the outputs — is open to every edition.
     *
     * @returns {boolean}
     */
    _isLocked() {
        return isLockedSource(this._state, this._license);
    }

    /**
     * Seed an immediate partial state from a NowPlayingItem so the fullscreen renders
     * without a flash while the SSE delivers the full PlayerState.
     * Fields unavailable in NowPlayingItem (format, signal_path) are left null and
     * will be populated by the first SSE event.
     * @param {object} item - NowPlayingItem from the mini-player poll.
     */
    _seedStateFromItem(item) {
        this._state = {
            source_id:        item.source_id,
            origin:           item.origin ?? null,
            origin_name:      item.origin_name ?? null,
            title:            item.title,
            artist:           item.artist,
            album:            item.album,
            year:             item.year ?? null,
            cover_token:      item.cover_token ?? null,
            station_logo_token: item.station_logo_token ?? null,
            playing:          item.playback_status === 'Playing',
            playback_status:  item.playback_status,
            elapsed:          item.elapsed ?? 0,
            duration:         item.duration ?? 0,
            volume:           item.volume ?? null,
            repeat:           item.repeat ?? false,
            shuffle:          item.shuffle ?? false,
            // Untold — here, or before any state — a mode keeps its button live: greyed is
            // the core's word that it does nothing on what plays.
            can_repeat:       item.can_repeat,
            can_shuffle:      item.can_shuffle,
            can_next:         item.can_next ?? false,
            can_prev:         item.can_prev ?? false,
            can_seek:         item.can_seek ?? false,
            can_set_volume:   item.can_set_volume ?? false,
            // The core's word on a broadcast, kept: without it the screen opened on
            // a webradio another app started showed a bar at "−0:00" until the
            // first live state arrived (isLiveStream falls back on origin 'radio').
            live:             item.live ?? null,
            control_id:       item.control_id ?? null,
            // Whether its controls are Pro (Roon, HQPlayer) — the padlock right from the
            // first frame, before the live state confirms it.
            pro:              item.pro ?? false,
            played_on:        item.played_on ?? null,
            // Roon in another room: the output named is that zone (shownOutput), from the
            // first frame.
            zone_elsewhere:   item.zone_elsewhere ?? false,
            zone_display_name: item.zone_display_name ?? null,
            format:           null,
            signal_path:      null,
            output_label:     null,
            output_connector: null,
            sources:          null,
            outputs:          null,
        };
    }

    _openPlayer(sourceId = null, item = null) {
        this._targetSourceId = sourceId;
        this._userSourceOverride = false;
        if (sourceId && this._state?.source_id !== sourceId) {
            // Different source — seed from the mini-player item or clear.
            if (item) this._seedStateFromItem(item);
            else this._state = null;
        } else if (this._state) {
            // Same source reopened — keep what it shows, but not its position: read when
            // the player closed, it is as old as the player stayed closed. Given to the
            // bar, it read as the source going back. The bar picks the track up where
            // the last bar left it, and the next state brings the source's own.
            this._state = { ...this._state, elapsed: null };
        }
        this._open = true;
        document.body.classList.add('npfs-open');
        this._connectSse();
        // Attach touch listeners after render
        this.updateComplete.then(() => {
            this._panelEl = this.querySelector('.npfs-panel');
            if (this._panelEl) {
                this._panelEl.addEventListener('touchstart', this._boundTouchStart, { passive: false });
                this._panelEl.addEventListener('touchmove',  this._boundTouchMove,  { passive: false });
                this._panelEl.addEventListener('touchend',   this._boundTouchEnd,   { passive: true });
                this._panelEl.addEventListener('touchcancel', this._boundTouchCancel, { passive: true });
            }
        });
    }

    _closePlayer() {
        const panel = this._panelEl ?? this.querySelector('.npfs-panel');
        if (panel) {
            // Animate the three props the drag was driving so the close
            // finishes the in-flight visual state (scale, fade, radius)
            // instead of snapping to its terminal value.
            panel.style.transition = 'transform 0.35s cubic-bezier(0.4,0,0.2,1), opacity 0.35s ease, border-radius 0.35s ease';
            panel.style.transform  = 'translateY(100%) scale(1)';
            panel.style.opacity      = '';
            panel.style.borderRadius = '';
        }
        if (this._panelEl) {
            this._panelEl.removeEventListener('touchstart', this._boundTouchStart);
            this._panelEl.removeEventListener('touchmove',  this._boundTouchMove);
            this._panelEl.removeEventListener('touchend',   this._boundTouchEnd);
            this._panelEl.removeEventListener('touchcancel', this._boundTouchCancel);
            this._panelEl = null;
        }
        setTimeout(() => {
            this._open       = false;
            this._bgColor    = '';
            this._nextTrack  = null;
            this._prevTitle  = null;
            this._prevSourceId = null;
            this._prevStationToken = null;
            this._prevCoverToken = null;
            this._coverSwapped = false;
            document.body.classList.remove('npfs-open');
            this._closeSse();
        }, 360);
    }

    // ------------------------------------------------------------------
    // SSE
    // ------------------------------------------------------------------

    _connectSse() {
        this._closeSse();
        this._unsubscribeState = subscribePlayerState(
            (state) => this._applyState(state),
            { sourceId: this._targetSourceId },
        );
    }

    _closeSse() {
        if (this._unsubscribeState) {
            this._unsubscribeState();
            this._unsubscribeState = null;
        }
    }

    /**
     * Auto-follow a newly active source without blanking the UI.
     * Unlike _switchSource (user-initiated), this keeps _state intact so there
     * is no loading flash — the displayed content stays visible while the SSE
     * reconnects to the new source_id.
     * @param {string} sourceId - Source that just became active.
     */
    _followSource(sourceId) {
        if (sourceId === this._targetSourceId) return;
        this._targetSourceId = sourceId;
        this._connectSse();
    }

    /**
     * Switch the fullscreen player to a different active source.
     * Clears current state immediately so the UI shows a loading placeholder
     * while the new SSE delivers its first event.
     * @param {string} sourceId - Target source_id to display.
     */
    _switchSource(sourceId) {
        if (sourceId === this._targetSourceId) return;
        this._userSourceOverride = true;
        this._targetSourceId   = sourceId;
        this._state            = null;
        this._nextTrack        = null;
        this._coverSwapped     = false;
        this._bgColor          = '';
        this._prevTitle        = null;
        this._prevSourceId     = null;
        this._prevStationToken = null;
        this._prevCoverToken   = null;
        this._connectSse();
    }

    /**
     * Keep the seek target on screen until the backend's position catches up.
     * Delegates to the shared guard in player-utils.
     * @param {object} state - Incoming PlayerState.
     * @returns {object} The state, with elapsed overridden while the guard holds.
     */
    _applySeekGuard(state) {
        const result = applySeekGuard(state, this._seekPending);
        this._seekPending = result.pending;
        return result.state;
    }

    /**
     * Keep the volume the user just set on screen until the backend confirms it.
     * Delegates to the shared guard in player-utils.
     * @param {object} state - Incoming PlayerState.
     * @returns {object} The state, with volume overridden while the guard holds.
     */
    _applyVolumeGuard(state) {
        const result = applyVolumeGuard(state, this._volumePending);
        this._volumePending = result.pending;
        return result.state;
    }

    _applyState(state) {
        // SSE pushes a title-less state during track transitions — keep previous state visible.
        if (!state.title && inTransition(this._controlRecentTime)) return;
        if (state.title) this._controlRecentTime = null;

        const trackChanged   = state.title !== this._prevTitle;
        const sourceChanged  = state.source_id !== this._prevSourceId;
        const stationChanged = state.station_logo_token !== this._prevStationToken;
        // "Up next" belongs to the item ON SCREEN, so key it on that item's
        // routing identity — not on whether some renderer is active somewhere.
        // With a cast running and the user switched to another concurrently
        // playing source (the dots), the global test made the AirPlay view show
        // the renderer's queue: state.queue_next travels on every state,
        // including a source-pinned one.
        // A renderer cast carries its queue in state.queue_next (live via SSE);
        // only the local-queue path (MPD) still needs a fetch.
        //
        // Keyed on played_on — the output the audio actually comes out of —
        // rather than on the internal routing handle: that handle is never
        // meant to be displayed or tested against in the UI, and matching the
        // literal 'upnp_renderer' would miss any other network output added
        // later. Any non-local output pushes its own queue.
        const playsOnNetworkOutput = !!state.played_on && state.played_on !== 'local';
        // HQPlayer plays on the box's DAC — "local" — yet holds a list of its own,
        // which the core names in state.queue_next as well, from what AG sent it.
        const holdsItsOwnList = playsOnNetworkOutput
            || (state.control_id ?? state.source_id) === HQPLAYER_SOURCE_ID;
        if (holdsItsOwnList) {
            this._nextTrack = state.queue_next ?? null;
        } else if (trackChanged && this._open) {
            this._fetchNextTrack(state);
        }
        if (trackChanged || sourceChanged || stationChanged) this._coverSwapped = false;
        // Reset the cover-error token on track change so a new cover is always
        // attempted, even if a previous track with the same token had a 404.
        if (trackChanged || sourceChanged) this._coverErrorToken = null;
        this._prevTitle         = state.title;
        this._prevSourceId      = state.source_id;
        this._prevStationToken  = state.station_logo_token;
        // state.sources lists all configured sources; filter to those with active
        // playback so dots mirror the mini-player's NowPlayingItem count.
        // Keep the freshest non-empty snapshot so dots remain stable across SSE
        // ticks where sources is omitted.
        const playing = state.sources?.filter(s => s.playing);
        if (playing?.length) this._sources = playing;
        // If the user had overridden the source, lift the override when their
        // chosen source stops playing so auto-follow resumes.
        if (this._userSourceOverride && !this._sources.find(s => s.source_id === this._targetSourceId)) {
            this._userSourceOverride = false;
            // Immediately follow the new active source. The current SSE tick comes
            // from the now-dead source (state.playing is false), so we cannot rely
            // on the condition below — use _sources directly instead.
            const next = this._sources.find(s => s.playing);
            if (next) this._followSource(next.source_id);
        }
        // Auto-follow: when the backend switches its active source (e.g. Roon
        // starts while MPD was displayed), update the dot and reconnect SSE
        // without blanking the UI — unless the user has manually navigated.
        if (!this._userSourceOverride && state.source_id && state.playing && state.source_id !== this._targetSourceId) {
            this._followSource(state.source_id);
        }
        // The position goes to the bar as reported, 0 included: the bar knows a 0
        // from a source that gives none (AirPlay on shairport-sync 4.3.7) and keeps
        // counting. Holding the last position here instead carried it onto the next
        // track, which starts at 0 — the bar stayed ahead of the music until the
        // player reopened.
        // Hold the seek target until the backend's position catches up. Events
        // already in flight when the seek was issued still carry the pre-seek
        // position; letting them through rewinds the bar for a tick. Dropped as
        // soon as a report lands near the target, or after the guard window —
        // a seek that genuinely failed must not freeze the bar forever.
        state = this._applySeekGuard(state);
        // Same hazard for the volume, and the one the slider actually shows:
        // a drag posts a command per movement, so events already in flight
        // carry levels the finger has left behind. Measured on a running box,
        // the correct value landed 1.26 s after the last command while the
        // popover only masks 1.5 s — correct by a quarter-second of margin.
        state = this._applyVolumeGuard(state);
        this._state             = state;
        this._setPrimaryCover(pickPrimaryCoverToken(state, { swapped: this._coverSwapped }));
    }

    /**
     * Drop the entry slide-in once it has played. Left on the panel, its fill (`both`)
     * kept the keyframe's transform above any inline one: Close with a mouse did not
     * slide the panel down (measured in Chromium, 2026-10-27), and whatever dropped the
     * `animation: none` a touch writes played the slide-in again. The class is static in
     * the template, so Lit never puts it back on this panel; a reopened player is a new
     * panel, and slides in.
     *
     * @param {AnimationEvent} e - Bubbled from the panel's children too: theirs are ignored.
     */
    _onEnterEnd = (e) => {
        if (e.target === e.currentTarget && e.animationName === 'npfsSlideIn') {
            e.currentTarget.classList.remove('npfs-panel--enter');
        }
    };

    _toggleCoverSwap = () => {
        const s = this._state;
        if (!s?.station_logo_token || !s?.cover_token) return;
        // Identical tokens (degenerate case) → swap is a visual no-op.
        if (s.station_logo_token === s.cover_token) return;
        this._coverSwapped = !this._coverSwapped;
        this._setPrimaryCover(pickPrimaryCoverToken(s, { swapped: this._coverSwapped }));
    };

    /**
     * Set the primary cover token and refresh the background tint. Cached by
     * token in ``_tintByToken`` so re-swapping doesn't re-run canvas reads
     * for a previously extracted cover.
     */
    _setPrimaryCover(token) {
        if (!token || token === this._prevCoverToken) return;
        this._prevCoverToken = token;
        const cached = this._tintByToken.get(token);
        if (cached) {
            this._bgColor = cached;
            return;
        }
        this._extractDominantColor(coverUrl(token), token);
    }

    async _extractDominantColor(url, token = null) {
        this._pendingColorUrl = url;
        const rgb = await extractDominantColor(url);
        if (!rgb || this._pendingColorUrl !== url) return;
        const tint = `rgb(${rgb.r} ${rgb.g} ${rgb.b})`;
        this._bgColor = tint;
        if (token) this._tintByToken.set(token, tint);
    }

    // ------------------------------------------------------------------
    // Sleep timer
    // ------------------------------------------------------------------

    /**
     * Arm the sleep timer. The backend owns the authoritative timeout so the
     * pause fires even if this client closes. The local `setTimeout` is a
     * UI-only fallback that pauses instantly if the app happens to be open
     * at expiry — idempotent with the backend pause.
     */
    async _setSleepTimer(minutes) {
        this._clearLocalSleepTimeout();
        try {
            const { sleep_end } = await setSleepTimer(minutes);
            this._sleepEnd = sleep_end ? new Date(sleep_end).getTime() : null;
            this._armLocalSleepTimeout();
        } catch (e) {
            console.error('[npfs] set sleep timer failed:', e);
        }
    }

    async _cancelSleepTimer() {
        this._clearLocalSleepTimeout();
        this._sleepEnd = null;
        try { await cancelSleepTimer(); }
        catch (e) { console.error('[npfs] cancel sleep timer failed:', e); }
    }

    /**
     * Local UI timeout that clears `_sleepEnd` at expiry so the countdown
     * disappears without waiting for the next SSE state push. Does NOT issue
     * a transport command — the backend is the single source of truth for
     * the pause (otherwise we'd race the backend's own toggle and risk
     * re-resuming playback).
     */
    _armLocalSleepTimeout() {
        if (!this._sleepEnd) return;
        const ms = this._sleepEnd - Date.now();
        if (ms <= 0) {
            this._sleepEnd = null;
            return;
        }
        this._sleepTimeout = setTimeout(() => {
            this._sleepTimeout = null;
            this._sleepEnd     = null;
        }, ms);
    }

    _clearLocalSleepTimeout() {
        if (this._sleepTimeout) {
            clearTimeout(this._sleepTimeout);
            this._sleepTimeout = null;
        }
    }

    async _syncSleepTimer() {
        try {
            const { sleep_end } = await getSleepTimer();
            const next = sleep_end ? new Date(sleep_end).getTime() : null;
            if (next === this._sleepEnd) return;
            this._clearLocalSleepTimeout();
            this._sleepEnd = next;
            this._armLocalSleepTimeout();
        } catch (_) {
            // Non-blocking — the timer will simply not display.
        }
    }

    // ------------------------------------------------------------------
    // Up Next
    // ------------------------------------------------------------------

    async _fetchNextTrack(state) {
        const s = state ?? this._state;
        // HQPlayer's next comes with the state (queue_next, _applyState), as a
        // speaker's does — keyed on the routing identity (control_id, spec §3), not
        // the display identity.
        if (!s?.source_id || (s.control_id ?? s.source_id) === HQPLAYER_SOURCE_ID) return;
        // A Roon zone's queue is Pro: not asked of the core on a Starter box.
        if (isLockedSource(s, this._license)) return;

        // Renderer casts never reach here: their queue comes from
        // state.queue_next in _applyState (the MPD queue is always empty when
        // tracks are sent via AVTransport). This fetch is the local-MPD path.
        try {
            // Windowed peek (current + next) so the backend doesn't enrich the
            // whole queue just for the one upcoming track we display here.
            const params = new URLSearchParams({ source_id: s.source_id, limit: '1' });
            if (s.zone_id) params.set('zone_id', s.zone_id);
            const queue = await apiGet(`/library/queue?${params}`);
            const items = queue?.items ?? [];
            const curIdx = items.findIndex(i => i.is_current);
            this._nextTrack = curIdx >= 0 ? (items[curIdx + 1] ?? null) : null;
        } catch (_) {
            this._nextTrack = null;
        }
    }



    // ------------------------------------------------------------------
    // Transport
    // ------------------------------------------------------------------

    async _control(action, value) {
        if (!_ALLOWED_ACTIONS.has(action)) return;
        if (this._isLocked()) {
            openLicensePanel(this._license);
            return;
        }
        let toggleAnchor;
        if (action === 'toggle' && this._state) {
            // Pre-flip anchor: a refusal (503 — the transport state did not
            // change) restores it instantly instead of showing a paused icon
            // over music that never stopped.
            toggleAnchor = {
                playing: this._state.playing,
                playback_status: this._state.playback_status,
                title: this._state.title ?? null,
            };
            this._state = { ...this._state,
                playing: !this._state.playing,
                playback_status: !this._state.playing ? 'Playing' : 'Paused',
            };
        }
        // Optimistic seek: move the progress bar to the target immediately so it
        // does not appear stuck until the backend confirms the new position
        // (renderer casts refresh their position out-of-band, ~a poll away).
        let prevSeekElapsed;
        if (action === 'seek' && value !== undefined && this._state) {
            // Snap-back anchor: a refusal restores this instantly instead of
            // sitting on the phantom target for the guard's full window.
            prevSeekElapsed = this._state.elapsed;
            this._state = { ...this._state, elapsed: value };
            // Remember the target: a state event emitted WHILE the seek is in
            // flight still carries the old position, and applying it made the
            // bar snap back before jumping forward — read as "the seek failed",
            // prompting the user to seek again.
            this._seekPending = { target: value, at: Date.now(), title: this._state.title ?? null };
        }
        // Optimistic volume, same reasoning and same shape as the seek above:
        // show what was asked for, and hold it until the backend confirms that
        // exact level. Without this the slider falls back to whatever the last
        // event carried — during a drag, a level the finger already left.
        let prevVolume;
        if (action === 'set_volume' && value !== undefined && this._state) {
            prevVolume = this._state.volume;
            this._state = { ...this._state, volume: value };
            this._volumePending = {
                target: value, at: Date.now(), sourceId: this._state.source_id ?? null,
            };
        }
        try {
            // A tap sends the intent read from the screen before the flip, never
            // a toggle for the core to guess (playPauseIntent).
            const body = { action: action === 'toggle' ? playPauseIntent(Boolean(toggleAnchor?.playing)) : action };
            if (value !== undefined) body.value = value;
            if (this._targetSourceId) body.source_id = this._targetSourceId;
            // Routing handle (spec §3): send the displayed state's control_id so
            // the command reaches the device that PLAYS the content. Only when
            // the displayed state matches the targeted source (avoids routing a
            // just-switched source through the previous state's handle).
            if (this._state?.control_id
                && (!this._targetSourceId || this._state.source_id === this._targetSourceId)) {
                body.control_id = this._state.control_id;
            }
            if (action === 'next' || action === 'prev') this._controlRecentTime = Date.now();
            await apiPost('/player/control', body);
        } catch (e) {
            // Play refused for want of Pro (403), before anything was sent: the core says why
            // and what to do — a queue of streaming tracks alone, or the box's own HQPlayer
            // holding the DAC, on a box without Pro — shown as the output's own failures
            // are (library-store, notifyOutputError). The Play button only: a volume drag
            // posts one command per movement, and would stack one toast each (review,
            // 2026-10-16). A device that declined (503) stays silent, below.
            if (action === 'toggle' && e?.status === 403 && e.detail) {
                showToast('error', 'Playback blocked', e.detail);
            }
            // A refused seek is truthful: 503 means the position did not move
            // (API.md). Restore the anchor and drop the guard, so the state
            // the backend publishes right after a refusal passes through
            // unfiltered instead of being overridden for up to 3 s.
            const rolled = seekRefusalRollback(
                this._state, this._seekPending, prevSeekElapsed, e?.status,
            );
            if (action === 'seek' && rolled) {
                this._state = rolled;
                this._seekPending = null;
                return;
            }
            // Roll back only on a truthful REFUSAL (503 — the level did not
            // change: a mixerless output, a source that lost its volume), like
            // the two rollbacks above. Any thrown error would also cover a
            // network hiccup on a command the backend had already applied,
            // snapping the slider back off a level that did take.
            //
            // And only when this call still owns the guard: a drag fires
            // overlapping commands, so an older one failing must not restore
            // ITS level over a newer one that succeeded, nor drop the guard the
            // newer one armed.
            if (action === 'set_volume' && e?.status === 503 && this._state
                    && this._volumePending?.target === value) {
                this._state = { ...this._state, volume: prevVolume };
                this._volumePending = null;
                return;
            }
            const unflipped = toggleRefusalRollback(this._state, toggleAnchor, e?.status);
            if (action === 'toggle' && unflipped) {
                this._state = unflipped;
                return;
            }
            console.error('[npfs] control failed:', e);
        }
    }

    // ------------------------------------------------------------------
    // Swipe gestures (dismiss vertical / source-switch horizontal)
    // ------------------------------------------------------------------

    _onTouchStart(e) {
        if (e.touches.length !== 1) {
            // Multi-touch — reset any in-flight gesture so a subsequent
            // single-finger touch starts clean.
            this._gestureType = null;
            return;
        }
        this._touchStartY  = e.touches[0].clientY;
        this._touchStartX  = e.touches[0].clientX;
        this._gestureType  = null;
        if (this._panelEl) {
            // Kill any in-flight CSS animation (the .npfs-panel--enter slide-in
            // uses animation-fill-mode: both, which on iOS Safari keeps the
            // keyframe's transform as the computed value and silently overrides
            // inline ``style.transform`` writes during the drag).
            this._panelEl.style.animation  = 'none';
            this._panelEl.style.transition = 'none';
            this._panelEl.style.willChange = 'transform, opacity, border-radius';
        }
    }

    /** Apply "card iOS" physical feedback during a downward dismiss swipe. */
    _applySwipeProgress(dy) {
        if (!this._panelEl) return;
        const progress = Math.min(dy / SWIPE_REF_PX, 1);
        const scale   = 1 - SWIPE_SCALE_MAX   * progress;
        const radius  =     SWIPE_RADIUS_MAX  * progress;
        const opacity = 1 - SWIPE_OPACITY_MAX * progress;
        this._panelEl.style.transform    = `translateY(${dy}px) scale(${scale})`;
        this._panelEl.style.borderRadius = `${radius}px`;
        this._panelEl.style.opacity      = opacity;
    }

    _onTouchMove(e) {
        const dy    = e.touches[0].clientY - this._touchStartY;
        const dx    = e.touches[0].clientX - this._touchStartX;
        const absDX = Math.abs(dx);
        const absDY = Math.abs(dy);

        // Lock gesture direction once past dead-zone.
        if (this._gestureType === null) {
            if (absDX < SWIPE_DEAD_ZONE_PX && absDY < SWIPE_DEAD_ZONE_PX) return;
            if (absDX > absDY && this._sources.length > 1) {
                this._gestureType = 'switch';
            } else if (dy > 0) {
                // Pull-down dismiss only from the top of the scroll area; if the
                // content is scrolled down, a downward swipe must scroll it back up,
                // not dismiss the player.
                const sc = e.target?.closest?.('.npfs-scroll');
                this._gestureType = (sc && sc.scrollTop > 0) ? 'ignore' : 'dismiss';
            } else {
                this._gestureType = 'ignore';
            }
        }

        if (this._gestureType === 'dismiss') {
            if (dy <= 0) return;
            e.preventDefault();
            this._applySwipeProgress(dy);
        } else if (this._gestureType === 'switch') {
            e.preventDefault();
            if (this._panelEl) {
                // Rubberbanded translateX — resistance increases as finger travels further.
                const rubber = Math.sign(dx) * Math.min(absDX * 0.3, SWIPE_SWITCH_RUBBER_MAX);
                this._panelEl.style.transform = `translateX(${rubber}px)`;
            }
        }
    }

    _onTouchEnd(e) {
        const dy = e.changedTouches[0].clientY - this._touchStartY;
        const dx = e.changedTouches[0].clientX - this._touchStartX;

        if (this._gestureType === 'dismiss') {
            if (dy > SWIPE_COMMIT_PX) {
                // Commit — _closePlayer's transition covers transform / opacity /
                // border-radius so the in-flight visual state finishes coherently.
                this._closePlayer();
            } else if (this._panelEl) {
                // Snap back — animate every prop the swipe was driving.
                this._panelEl.style.transition   = 'transform 0.25s ease, border-radius 0.25s ease, opacity 0.25s ease';
                this._panelEl.style.transform    = 'translateY(0) scale(1)';
                this._panelEl.style.borderRadius = '';
                this._panelEl.style.opacity      = '';
                this._panelEl.style.willChange   = '';
            }
        } else if (this._gestureType === 'switch' && Math.abs(dx) > SWIPE_SWITCH_COMMIT_PX
                   && this._sources.length > 0) {
            const curIdx = this._sources.findIndex(s => s.source_id === this._targetSourceId);
            const base   = curIdx >= 0 ? curIdx : 0;
            const newIdx = dx < 0
                ? (base + 1) % this._sources.length
                : (base - 1 + this._sources.length) % this._sources.length;
            if (this._panelEl) {
                this._panelEl.style.transition = 'transform 0.2s ease';
                this._panelEl.style.transform  = 'translateX(0)';
                this._panelEl.style.willChange = '';
            }
            this._switchSource(this._sources[newIdx].source_id);
        } else {
            this._snapBack();
        }
        this._gestureType = null;
    }

    /**
     * The system took the touch over — a call, Control Center, the app sent to the
     * background: no touchend follows, and the panel stayed where the finger had
     * dragged it. Put it back; a cancelled drag closes nothing, however far it went.
     */
    _onTouchCancel() {
        this._snapBack();
        this._gestureType = null;
    }

    /** Snap the panel back from any incomplete or cancelled gesture. */
    _snapBack() {
        const panel = this._panelEl ?? this.querySelector('.npfs-panel');
        if (panel) {
            panel.style.transition   = 'transform 0.2s ease, border-radius 0.2s ease, opacity 0.2s ease';
            panel.style.transform    = 'translateX(0) translateY(0) scale(1)';
            panel.style.borderRadius = '';
            panel.style.opacity      = '';
            panel.style.willChange   = '';
        }
    }

    // ------------------------------------------------------------------
    // Computed state
    // ------------------------------------------------------------------

    /** @returns {boolean} True when a network speaker is the active audio destination. */
    get _rendererActive() {
        return !!this._rendererOut;
    }

    /** @returns {object|null} The active network speaker's output entry (UPnP or Cast) from PlayerState. */
    get _rendererOut() {
        const out = shownOutput(this._state);
        return isNetworkSpeakerOutput(out) ? out : null;
    }

    /**
     * Raw failure reported by the engine of the output shown, when it explains the
     * silence (e.g. the exclusive DAC held by another local service). None over a Roon
     * zone of another room: what the box's output reports is not said of that zone.
     * @returns {string|null}
     */
    get _outputError() {
        return shownOutput(this._state)?.error ?? null;
    }

    /**
     * Plain-language version of _outputError — the raw ALSA/engine string is
     * not shown to the listener.
     * @returns {string}
     */
    get _outputErrorLabel() {
        return outputErrorLabel(this._outputError);
    }

    // ------------------------------------------------------------------
    // Render helpers
    // ------------------------------------------------------------------

    /**
     * Render source-switcher dots. Hidden when only one source is active.
     * Each dot represents a concurrently active source; tap or swipe to switch.
     */
    _renderDots() {
        if (this._sources.length <= 1) return nothing;
        return html`
            <div class="npfs-dots" aria-label="Active sources">
                ${this._sources.map(src => html`
                    <button
                        class="npfs-dot plain-btn ${src.source_id === this._targetSourceId ? 'npfs-dot--active' : ''}"
                        aria-label=${src.display_name ?? src.source_id}
                        @click=${() => this._switchSource(src.source_id)}
                    ></button>
                `)}
            </div>
        `;
    }

    _renderCover(s) {
        // Radio dual-cover: track cover is canonical, station logo is the
        // overlay (and clickable to swap). When only the station logo is
        // available, it takes the main slot and no overlay is rendered.
        const primaryToken   = pickPrimaryCoverToken(s, { swapped: this._coverSwapped });
        const secondaryToken = s?.station_logo_token && s?.cover_token
            ? pickPrimaryCoverToken(s, { swapped: !this._coverSwapped })
            : null;
        const primary = coverUrl(primaryToken);
        const overlay = coverUrl(secondaryToken);
        const swapLabel = this._coverSwapped ? 'Show track cover' : 'Show station logo';

        const dur         = s?.duration ?? 0;
        const tn          = s?.track_number;
        const hiLabel     = hiResLabel(s?.format);
        const tnLabel     = tn
            ? `A${Math.ceil(parseInt(tn) / 10)} · TRACK ${tn.toString().padStart(2, '0')}`
            : null;
        // Same specific name as the mini player: this screen is one tap away
        // from it, and a stream reading "MinimServer" there and "UPnP" here
        // would look like two different things playing.
        const sourceBadge = s?.origin ? originBadge(s.origin, originBadgeName(s)) : null;

        // A hidden probe <img> detects 404s on the CSS background-image URL (CSS
        // background-image errors are silent — there is no onerror event on the div).
        const coverFailed = primary && this._coverErrorToken === primaryToken;
        const showCover   = primary && !coverFailed;

        // The level meter follows the box's own MPD only (PlayerState.level_meter): for
        // any other player the cover stays, whatever this device chose. It is Pro (the
        // user's decision, 2026-11-01): a box without Pro sees its padlock.
        // While the licence is not read, neither shows: the meter's stream would be refused
        // on a box without Pro, and a padlock would flash on one with it (review, 2026-11-02).
        // The showcase over this player has its own dials: these, out of sight, pause.
        const meterAvailable = !!s?.level_meter;
        const pro = proState(this._license);
        const meterOpen = pro === 'open';
        const choseMeters = meterAvailable && meterOpen && this._coverView === 'meters';
        const showMeters = choseMeters && !this._showcaseOpen;

        return html`
            <div class="npfs-cover-wrap">
                ${showMeters ? html`
                    <ag-vu-meter class="npfs-meter" layout="stack" fit></ag-vu-meter>
                ` : html`
                <div class="npfs-cover" style=${showCover ? `background-image:url('${primary}')` : ''}>
                    ${showCover ? html`
                        <img src="${primary}" style="display:none" alt=""
                             @error=${() => { this._coverErrorToken = primaryToken; }}>
                    ` : nothing}
                    ${!showCover ? html`
                        <div class="npfs-cover-placeholder">
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconMusicNote}</svg>
                        </div>
                    ` : nothing}
                    ${overlay ? html`
                        <button class="npfs-cover-overlay"
                                aria-label=${swapLabel}
                                @click=${this._toggleCoverSwap}
                                style="background-image:url('${overlay}')"></button>
                    ` : nothing}
                    ${tnLabel     ? html`<div class="npfs-cover-corner">${tnLabel}</div>` : nothing}
                    ${dur         ? html`<div class="npfs-cover-corner right">${fmtDuration(dur)}</div>` : nothing}
                    ${hiLabel     ? html`<div class="npfs-cover-hires">${hiLabel}</div>` : nothing}
                    ${sourceBadge ? html`
                        <div class="npfs-cover-source">
                            <span class="npfs-cover-source-icon">${sourceBadge.icon}</span>
                            ${sourceBadge.label}
                        </div>
                    ` : nothing}
                </div>
                `}
                ${meterAvailable && pro !== 'unknown' ? this._renderViewSwitch(choseMeters, !meterOpen) : nothing}
                ${this._renderUpNext({ side: true })}
            </div>
        `;
    }

    /**
     * The switch between the cover and the level meter, and the showcase's button — or,
     * on a box without Pro, the meter's padlock, which leads to the licence panel.
     *
     * @param {boolean} showMeters - Whether the meter is in the cover's place.
     * @param {boolean} locked - Whether the box has no Pro.
     * @returns {import('lit').TemplateResult}
     */
    _renderViewSwitch(showMeters, locked) {
        if (locked) {
            return html`
                <div class="npfs-view-row">
                    <button class="plain-btn pro-locked npfs-view-locked"
                            @click=${() => openLicensePanel(this._license)}>
                        <ag-pro-lock></ag-pro-lock>VU meter
                    </button>
                </div>
            `;
        }
        return html`
            <div class="npfs-view-row">
                <ag-filter-bar .options=${COVER_VIEWS} .value=${showMeters ? 'meters' : 'cover'}
                               @filter-change=${(e) => this._setCoverView(e.detail.value)}></ag-filter-bar>
                <button class="npfs-header-btn npfs-view-showcase" aria-label="Showcase mode"
                        @click=${() => this._openShowcase()}>
                    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
                         stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconGauge}</svg>
                </button>
            </div>
        `;
    }

    /**
     * Show the cover or the level meter in the cover's place, and keep the choice.
     *
     * @param {'cover'|'meters'} view - What to show.
     */
    _setCoverView(view) {
        this._coverView = view;
        window.MemoryCache?.set?.(COVER_VIEW_KEY, view);
    }

    /** Open the showcase (ag-vu-showcase) on the source this player follows. */
    _openShowcase() {
        window.dispatchEvent(new CustomEvent(SHOWCASE_OPEN_EVENT, {
            detail: { source_id: this._targetSourceId ?? null },
        }));
    }

    _renderMeta(s) {
        const hasSignal = s?.signal_path?.length || s?.output_label;
        return html`
            <div class="npfs-meta">
                ${hasSignal || this._rendererActive ? html`
                    <div class="npfs-source-row">
                        ${hasSignal ? this._renderSignalPath(s?.signal_path, s?.output_label) : nothing}
                        ${!hasSignal && this._rendererActive ? html`
                            <span class="np-renderer-badge npfs-renderer-badge"
>
                                → ${this._rendererOut?.name ?? 'Renderer'}
                            </span>
                        ` : nothing}
                    </div>
                ` : nothing}
                <div class="npfs-title-row">
                    <!-- ag-track-meta is display: contents, so its three lines would
                         become items of this row; the column keeps them stacked. -->
                    <div class="npfs-title-col">
                        <ag-track-meta show-album
                            .title=${s?.title ?? ''}
                            .artist=${s?.artist ?? ''}
                            .album=${s?.album ?? ''}
                            .year=${s?.year ?? null}
                            placeholder-title="Nothing playing"
                        ></ag-track-meta>
                    </div>
                    ${canAddToPlaylist(s?.content_source_id, s?.content_item_id) ? html`
                        <ag-library-playlist-btn variant="player"
                            class=${isLicensed(this._license) ? '' : 'pro-locked'}
                            @playlist-add=${() => (isLicensed(this._license)
                                ? this._addPlayingToPlaylist(s) : openLicensePanel(this._license))}
                        ></ag-library-playlist-btn>
                    ` : nothing}
                </div>
            </div>
        `;
    }

    /**
     * Open the playlist picker for the track playing now. The id travels with the
     * state (`content_item_id`), so what is added is the track on screen when the
     * button was pressed, even if the next one starts meanwhile.
     * @param {object} s - The player state rendered.
     */
    _addPlayingToPlaylist(s) {
        requestPlaylistAdd({
            sourceId: s.content_source_id,
            itemType: 'track',
            itemId: s.content_item_id,
            title: s.title || 'This track',
            subtitle: [s.artist, s.album].filter(Boolean).join(' · '),
            coverToken: s.cover_token,
        });
    }

    /**
     * Render the audio signal path, or a single-hop fallback when topology data is unavailable.
     * @param {Array|null} steps - Ordered signal path steps from PlayerState.
     * @param {string|null} outputLabel - DAC/output label, used as fallback when steps is empty.
     */
    _renderSignalPath(steps, outputLabel) {
        if (steps?.length) {
            return html`
                <div class="npfs-signal-path">
                    ${steps.map((step, i) => html`
                        <span class="npfs-sp-step">
                            <span class="npfs-sp-dot"></span>
                            ${step.label}
                        </span>
                        ${i < steps.length - 1 ? this._renderHop(steps[i + 1]) : nothing}
                    `)}
                </div>
            `;
        }
        if (outputLabel) {
            return html`
                <div class="npfs-signal-path">
                    <span class="npfs-sp-arrow">→</span>
                    <span class="npfs-sp-step">
                        <span class="npfs-sp-dot"></span>
                        ${outputLabel}
                    </span>
                </div>
            `;
        }
        return nothing;
    }

    /**
     * The mark between two steps of the signal path: an arrow, or the network's drawing
     * when the sound reaches the next step over the local network — a network speaker,
     * the box's NAA from another computer's HQPlayer (`SignalPathStep.link`).
     *
     * Named by its `aria-label` alone, as every icon on its own: the interface shows no
     * tooltip (js/no-tooltips.test.js), and a `title` beside the label had Chromium
     * expose the same words as name AND description, read twice (measured).
     * @param {{link?: string|null}} next - The step the hop leads to.
     */
    _renderHop(next) {
        if (next?.link === 'network') {
            return html`
                <span class="npfs-sp-arrow npfs-sp-arrow--network" role="img"
                      aria-label="over the network">
                    <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none"
                         stroke="currentColor" stroke-width="2" stroke-linecap="round"
                         stroke-linejoin="round" aria-hidden="true">${iconNetwork}</svg>
                </span>`;
        }
        return html`<span class="npfs-sp-arrow">→</span>`;
    }

    _renderProgress(s) {
        return html`
            <ag-progress-bar
                style="flex:none"
                .serverElapsed=${s?.elapsed ?? null}
                .duration=${s?.duration ?? 0}
                ?can-seek=${s?.can_seek ?? false}
                ?playing=${s?.playing ?? false}
                ?live=${isLiveStream(s)}
                .title=${s?.title ?? ''}
                .source=${s?.source_id ?? ''}
                @seek=${(e) => this._control('seek', e.detail.secs)}
            ></ag-progress-bar>
        `;
    }

    _renderOutputBar(s) {
        // Name and state both come from outputs[] (spec §4): the flat
        // output_label says nothing about whether that output is running, so a
        // speaker selected but stopped looked exactly like one playing. Roon in
        // another room is the exception: its zone is none of them (shownOutput).
        const label = outputLabel(s);
        const idle = isOutputStopped(s);
        const unreachable = isOutputUnreachable(s);
        return html`
            <div class="npfs-output-bar">
                <div class="npfs-out-info">
                    <span class="npfs-out-icon">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5">
                            ${iconOutput}
                        </svg>
                    </span>
                    <div class="npfs-out-col">
                        <span class="npfs-out-label">${outputHeading(s)}</span>
                        <div class="npfs-out-value-row">
                            <span class="npfs-out-value">${label}</span>
                            ${unreachable
                                ? html`<span class="npfs-out-idle npfs-out-unreachable">Unreachable</span>`
                                : idle ? html`<span class="npfs-out-idle">Stopped</span>` : nothing}
                            ${s?.output_connector
                                ? html`<ag-connector-badge .connector=${s.output_connector}></ag-connector-badge>`
                                : nothing}
                        </div>
                        ${this._outputError
                            ? html`<span class="npfs-out-error">${this._outputErrorLabel}</span>`
                            : nothing}
                    </div>
                </div>
                <button class="npfs-switch-btn"
                    @click=${() => {
                        // Pass the source currently shown in the fullscreen so the library
                        // opens the OUTPUTS view pinned to *that* source — not whatever
                        // the library considers its active source.
                        const source_id = this._state?.source_id;
                        this._closePlayer();
                        window.dispatchEvent(new CustomEvent('lib-goto', {
                            detail: { view: 'outputs', source_id },
                        }));
                    }}>
                    Switch
                </button>
            </div>
        `;
    }

    /**
     * The next track of the queue, under the controls — or, given `side`, the same line
     * under the cover. A phone held sideways has no width to give it beside the output and
     * no height to give it a line of its own: there the stylesheet shows the copy under the
     * cover, in the height the cover leaves, and hides the other. Rendered twice because
     * CSS cannot move an element from one column to the other; the one hidden is out of
     * the accessibility tree (display: none).
     *
     * @param {{side?: boolean}} [opts] - side: the copy under the cover.
     * @returns {import('lit').TemplateResult|typeof nothing}
     */
    _renderUpNext({ side = false } = {}) {
        const t = this._nextTrack;
        if (!t) return nothing;
        const cover = t.cover_token ? coverUrl(t.cover_token) : null;
        // A streaming service's track (`pro` on the box's queue item), on a box without
        // Pro: the player will skip it. Marked as the queue view marks it.
        const locked = isLockedSource(t, this._license);
        return html`
            <div class="npfs-up-next ${side ? 'npfs-up-next--side' : ''} ${locked ? 'npfs-up-next--locked' : ''}">
                <span class="npfs-up-next-lbl">Next</span>
                <div class="npfs-up-next-cv">
                    <svg class="npfs-up-next-cv-ph" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        ${iconMusicNote}
                    </svg>
                    ${cover ? html`<img src=${cover} alt="" @error=${e => e.target.remove()}>` : nothing}
                </div>
                <div class="npfs-up-next-info">
                    <span class="npfs-up-next-title">${t.title ?? '—'}</span>
                    ${t.artist ? html`<span class="npfs-up-next-artist">${t.artist}</span>` : nothing}
                </div>
                ${locked ? html`
                    <button class="plain-btn pro-lock-btn" @click=${() => openLicensePanel(this._license)}>
                        <ag-pro-lock></ag-pro-lock>
                    </button>
                ` : nothing}
            </div>
        `;
    }

    // ------------------------------------------------------------------
    // Main render
    // ------------------------------------------------------------------

    render() {
        if (!this._open) return nothing;

        const s = this._state;

        // The tint is set as its own property, never as the whole attribute: the
        // swipe handlers write this panel's inline style too. A string here rewrote
        // the attribute at each new tint and dropped the `animation: none` a touch
        // had set, so the entry slide-in played again — tapping the inset cover
        // threw the panel off-screen and back (Chromium, touch emulated, 2026-10-27).
        const bgStyle = styleMap(this._bgColor ? { '--npfs-bg': this._bgColor } : {});

        return html`
            <div class="npfs-panel npfs-panel--enter" style=${bgStyle} @animationend=${this._onEnterEnd}>
                <div class="npfs-header">
                    <button class="npfs-back" @click=${() => this._closePlayer()} aria-label="Close player">
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                            stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            ${iconChevronDoubleDown}
                        </svg>
                    </button>
                    <span class="npfs-title">Now Playing</span>
                    <div class="npfs-header-actions">
                        <!-- The Queue tab's drawing: the button leads there. It had the
                             bulleted list, which is the Browse tab's (user, 2026-11-11). -->
                        <button class="npfs-header-btn" aria-label="Queue"
                            @click=${() => { this._closePlayer(); window.dispatchEvent(new CustomEvent('lib-goto', { detail: { view: 'queue' } })); }}>
                            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
                                ${iconQueuePlay}
                            </svg>
                        </button>
                        <ag-sleep-timer
                            ?playing=${s?.playing ?? false}
                            .sleepEnd=${this._sleepEnd}
                            @sleep-set=${(e) => this._setSleepTimer(e.detail.minutes)}
                            @sleep-cancel=${() => this._cancelSleepTimer()}
                        ></ag-sleep-timer>
                    </div>
                </div>

                ${this._renderDots()}

                <div class="npfs-scroll">
                    ${this._renderCover(s)}
                    <!-- Everything beside the cover, in one block: nothing on a phone held
                         upright (display: contents), a column a wide landscape screen
                         centres beside the cover, whatever it holds. -->
                    <div class="npfs-info">
                        ${this._renderMeta(s)}
                        <ag-format-strip .format=${s?.format ?? null} .source=${playKey(s)}></ag-format-strip>
                        <div class="npfs-controls-row ${this._isLocked() ? 'pro-locked' : ''}">
                            <ag-playback-controls
                                ?playing=${s?.playing ?? false}
                                ?can-next=${s?.can_next ?? false}
                                ?can-prev=${s?.can_prev ?? false}
                                ?repeat=${s?.repeat ?? false}
                                ?shuffle=${s?.shuffle ?? false}
                                ?can-repeat=${s?.can_repeat ?? true}
                                ?can-shuffle=${s?.can_shuffle ?? true}
                                ?live=${isLiveStream(s) && s?.playback_status !== 'Stopped'}
                                @playback-control=${(e) => this._control(e.detail.action, e.detail.value)}
                            ></ag-playback-controls>
                            ${showsVolumeControl(s, s?.format) ? html`
                                <div class="npfs-controls-vol">
                                    <ag-volume-popover
                                        .volume=${s.volume ?? 0}
                                        @volume-change=${(e) => this._control('set_volume', e.detail.volume)}
                                    ></ag-volume-popover>
                                </div>
                            ` : nothing}
                            ${showsDsdLock(s, s?.format) ? html`<ag-dsd-lock class="npfs-dsd-lock"></ag-dsd-lock>` : nothing}
                        </div>
                        ${this._renderProgress(s)}
                        ${this._renderUpNext()}
                        ${this._renderOutputBar(s)}
                    </div>
                </div>
            </div>
        `;
    }
}

customElements.define('ag-now-playing-fullscreen', AgNowPlayingFullscreen);
