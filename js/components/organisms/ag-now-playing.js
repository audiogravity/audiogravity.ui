import { LitElement, html, nothing } from 'lit';
import { apiGet, apiPost } from '../../api.js';
import { subscribePlayerState, getOfflinePlayerSnapshot } from '../../library-store.js';
import { coverUrl, pickPrimaryCoverToken } from '../utils-lit.js';
import { originBadgeName } from '../library-constants.js';
import { extractDominantColor, inTransition, showsVolumeControl, showsDsdLock, shownOutput, applyVolumeGuard, playPauseIntent, playKey, isLiveStream, isNetworkSpeakerOutput } from '../../player-utils.js';
import { iconChevronUp, iconMusicNote, iconSkipBack, iconUpNext, iconPause, iconPlay } from '../../ag-icons.js';
import '../molecules/ag-progress-bar.js';
import '../atoms/ag-connector-badge.js';
import '../atoms/ag-dsd-lock.js';
import '../atoms/ag-dsd-delivery.js';
import '../atoms/ag-track-meta.js';
import '../atoms/ag-source-badge.js';
import '../molecules/ag-volume-popover.js';
import { GESTURE_SLOP_PX } from '../../core/gesture-constants.js';
import { isLockedSource, openLicensePanel } from '../../license-tiers.js';
import { LicenseController } from '../../core/LicenseController.js';

/**
 * @module AgNowPlaying
 * @description Sticky "Now Playing" banner that shows all active audio sources
 * and provides transport controls (play/pause, next, volume).
 *
 * Repeat and shuffle are deliberately NOT here — they belong to the fullscreen
 * player, where ag-playback-controls draws them. See the guard in
 * ag-now-playing.test.js, which holds both halves of that.
 *
 * Placed above the footer, it updates `--now-playing-height` on `:root` via
 * ResizeObserver so `.main-content` can adjust its bottom inset automatically.
 *
 * Supported sources: MPD, AirPlay (shairport-sync),
 * Roon Bridge (mono-sgen), UPnP (upmpdcli).
 *
 * Swipe gestures (mobile):
 * - Swipe down on the banner: dismiss (slides off screen downward)
 * - Tap or swipe up on the pull-tab that appears after dismissal: re-open
 * The banner auto-reappears when playback starts from idle.
 *
 * The progress bar along its bottom shows the position only — moving in the track is
 * the full-screen player's — so a swipe may start on it. The cover is a button that
 * opens the album-details bubble, which hangs beside it rather than inside it.
 *
 * @element ag-now-playing
 *
 * @dependency api.js - apiGet / apiPost for now-playing and control endpoints
 * @dependency css/layout.css - Sets --now-playing-height on :root
 * @dependency js/core/LicenseController.js - Keeps `_license` in step with the box's licence
 */
export class AgNowPlaying extends LitElement {
    static properties = {
        /** @type {Array} Active now-playing items from the backend */
        _items: { state: true },
        /** @type {boolean} Whether any source is currently active */
        _hasItems: { state: true },
        /** @type {boolean} Whether the banner was dismissed by a swipe gesture */
        _dismissed: { state: true },
        /** @type {string|null} source_id whose detail popover is currently open */
        _detailOpenId: { state: true },
        /** @type {Map<string, Array>} Tracklist per source_id */
        _albumTracks: { state: true },
        /** @type {number} Index of the currently displayed source (multi-source swipe) */
        _activeSourceIdx: { state: true },
        /** @type {Map<string, string>} Dominant color per cover_token */
        _bgColors: { state: true },
        /** @type {Set<string>} Cover tokens whose image URL failed to load (404/network). */
        _brokenCovers: { state: true },
        /** @type {string} License status for gating controls */
        _license: { state: true },
        /** @type {Array<object>} Runtime outputs from PlayerState (local DAC + selected renderer). */
        _outputs: { state: true },
        /** @type {boolean} True when the browser has no network connectivity. */
        _offline: { state: true },
    };

    constructor() {
        super();
        this._items = [];
        this._hasItems = false;
        this._dismissed = false;
        this._detailOpenId = null;
        this._albumTracks = new Map();
        this._activeSourceIdx = 0;
        /** @type {boolean} True when the user manually navigated sources — suspends auto-follow. */
        this._userSourceOverride = false;
        this._bgColors = new Map();
        /** Keeps `_license`: the box's licence (/license/status) as ag-tabs read it, null until read. */
        this._licenseCtl = new LicenseController(this);
        this._outputs = [];
        this._offline = !navigator.onLine;
        this._unsubscribeState = null;
        this._resizeObserver = null;
        /** @type {Set<string>} Tokens for which the dominant-color extraction has been run. */
        this._extractedColors = new Set();
        /** @type {Set<string>} What named a format since the page is open (playKey): its line stays. */
        this._formatNamed = new Set();
        this._brokenCovers = new Set();
        // Touch state — dismiss / switch gestures
        this._touchStartX = 0;
        this._touchStartY = 0;
        this._touchIgnored = false;
        this._gestureType = null; // null | 'dismiss' | 'switch' | 'open-player' | 'ignore'
        this._barEl = null;
        this._rafId = null;
        this._pendingTouchY = 0;
        this._pendingTouchX = 0;

        // Timer handle for post-control metadata refresh
        this._controlRecentTime = null;

        this._boundCloseDetail = this._closeDetailPopover.bind(this);
        /** @type {boolean} Whether the document click-outside listener for detail is active */
        this._detailListenerActive = false;

        // Pre-bind handlers — bar listeners use manual add/remove (passive: false requires explicit options match)
        this._boundTouchStart = this._handleTouchStart.bind(this);
        this._boundTouchMove = this._handleTouchMove.bind(this);
        this._boundTouchEnd = this._handleTouchEnd.bind(this);
        this._boundTouchCancel = this._handleTouchCancel.bind(this);

        this._boundRestore   = () => { this._dismissed = false; this._reportHeight(); };
        this._unsubscribeRenderer = null;
        this._boundOnline  = () => { this._offline = false; };
        this._boundOffline = () => { this._offline = true; };
    }

    createRenderRoot() {
        return this;
    }

    connectedCallback() {
        super.connectedCallback();
        this._unsubscribeState = subscribePlayerState(state => this._onState(state));
        this._setupResizeObserver();

        this.addEventListener('touchstart', this._boundTouchStart, { passive: false });
        this.addEventListener('touchmove', this._boundTouchMove, { passive: false });
        this.addEventListener('touchend', this._boundTouchEnd, { passive: true });
        this.addEventListener('touchcancel', this._boundTouchCancel, { passive: true });

        document.addEventListener('ag-np-restore', this._boundRestore);
        // Renderer routing now comes from PlayerState.outputs[] (single source
        // of truth) — no separate renderer_status subscription needed.

        // Online/offline connectivity listeners — drive the offline indicator.
        window.addEventListener('online',  this._boundOnline);
        window.addEventListener('offline', this._boundOffline);

        // Restore last known state from localStorage when starting offline so
        // the player is not empty on a cold load without network.
        if (!navigator.onLine && this._items.length === 0) {
            const saved = getOfflinePlayerSnapshot();
            if (saved) this._onState(saved);
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        if (this._unsubscribeState) { this._unsubscribeState(); this._unsubscribeState = null; }
        window.removeEventListener('online',  this._boundOnline);
        window.removeEventListener('offline', this._boundOffline);
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
        if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = null; }
        document.removeEventListener('click', this._boundCloseDetail);

        // Options must match the addEventListener call to remove correctly
        this.removeEventListener('touchstart', this._boundTouchStart, { passive: false });
        this.removeEventListener('touchmove', this._boundTouchMove, { passive: false });
        this.removeEventListener('touchend', this._boundTouchEnd, { passive: true });
        this.removeEventListener('touchcancel', this._boundTouchCancel, { passive: true });

        document.removeEventListener('ag-np-restore', this._boundRestore);
    }

    updated(changedProperties) {
        if (changedProperties.has('_dismissed') || changedProperties.has('_hasItems')) {
            document.dispatchEvent(new CustomEvent('ag-np-state', {
                detail: { dismissed: this._dismissed, hasItems: this._hasItems }
            }));
            this._reportHeight();
        }

        // Check title/artist overflow for marquee scroll animation
        this.querySelectorAll('.np-track').forEach(el => {
            const overflow = el.scrollWidth - el.clientWidth;
            if (overflow > 0) {
                el.style.setProperty('--np-scroll-dist', `-${overflow}px`);
                el.classList.add('np-text--scroll');
            } else {
                el.classList.remove('np-text--scroll');
                el.style.removeProperty('--np-scroll-dist');
            }
        });
    }

    // ------------------------------------------------------------------
    // Polling
    // ------------------------------------------------------------------

    /** @returns {boolean} True within the transition guard window after a control action. */
    get _inTransition() {
        return inTransition(this._controlRecentTime);
    }

    /**
     * The output outside the box a source plays on, which its card names: a network
     * speaker, or the zone for Roon in another room. Each card's own (shownOutput): two
     * sources in the player can play in two places.
     *
     * @param {object} item - One of the state's `sources[]`.
     * @returns {{name?: string}|null} Null for the box's own output, which the card names
     *   by its connector.
     */
    _outputElsewhere(item) {
        const out = shownOutput({ ...item, outputs: this._outputs });
        return item.zone_elsewhere || isNetworkSpeakerOutput(out) ? out : null;
    }

    /**
     * Handle a PlayerState event from the SSE stream.
     * Maps state.sources (enriched SourceInfo) to the _items array
     * that the template renders.
     */
    _onState(state) {
        if (!state?.sources) return;
        // Runtime outputs (local DAC + selected renderer) — drives the routing badge.
        this._outputs = state.outputs ?? [];

        const items = state.sources.filter(s => s.playing).map(s => {
            // For the active source, prefer root state values (fresher than
            // the stabilized SourceInfo which may lag by a few poll cycles).
            const merged = (s.active && state.source_id === s.source_id)
                ? { ...s,
                    volume: state.volume ?? s.volume,
                    can_set_volume: state.can_set_volume ?? s.can_set_volume,
                    elapsed: state.elapsed ?? s.elapsed,
                }
                : s;
            // Hold a volume the user just set until the backend confirms that
            // exact level. A drag fires a command per movement and they overlap,
            // so events still in flight carry levels the finger already left —
            // measured at up to a second of trailing values after the release,
            // where the popover only masks 1.5 s. Keyed per source: the mini
            // player can control a source that is not the active one, whose
            // level the root state does not describe.
            if (!this._volumePending || merged.source_id !== this._volumePending.sourceId) {
                return merged;
            }
            const held = applyVolumeGuard(merged, this._volumePending);
            this._volumePending = held.pending;
            return held.state;
        });

        // Don't collapse during the post-control transition guard.
        if (items.length === 0 && this._inTransition) return;

        const wasEmpty = !this._hasItems;

        // Capture the user's chosen source BEFORE replacing _items so the
        // override-lift check below identifies the right source_id even after
        // the index is clamped to fit the shorter new list.
        const prevShownId = this._userSourceOverride
            ? this._items[this._activeSourceIdx]?.source_id
            : null;

        this._items = items;
        this._hasItems = items.length > 0;

        if (wasEmpty && this._hasItems) {
            this._dismissed = false;
            this._reportHeight();
        }

        for (const item of items) {
            if (item.source_format) this._formatNamed.add(playKey(item));
            const token = pickPrimaryCoverToken(item, { preferStation: true });
            if (!token || this._extractedColors.has(token)) continue;
            this._extractedColors.add(token);
            this._extractDominantColor(token);
        }

        if (this._activeSourceIdx >= items.length) this._activeSourceIdx = 0;

        // If the user had overridden the source, check if their chosen source
        // is still playing. If not, lift the override so auto-follow resumes.
        if (this._userSourceOverride) {
            if (!prevShownId || !items.find(s => s.source_id === prevShownId)) {
                this._userSourceOverride = false;
            }
        }

        // Auto-follow: switch to the backend-active source unless the user
        // has manually navigated to a different source.
        if (!this._userSourceOverride) {
            const activeIdx = items.findIndex(s => s.active);
            if (activeIdx !== -1 && activeIdx !== this._activeSourceIdx) {
                this._activeSourceIdx = activeIdx;
            }
        }
    }

    /**
     * Extract a dominant tint from a cover and store it in `_bgColors` keyed
     * by token. Uses the backend cover URL directly — the browser handles
     * caching, CORS is required so the canvas can read pixels.
     * @param {string} token
     */
    async _extractDominantColor(token) {
        const url = coverUrl(token);
        if (!url) return;
        const rgb = await extractDominantColor(url);
        if (!rgb) return;
        this._bgColors = new Map(this._bgColors).set(token, `rgb(${rgb.r} ${rgb.g} ${rgb.b} / 0.18)`);
    }

    // ------------------------------------------------------------------
    // Layout height reporting
    // ------------------------------------------------------------------

    _setupResizeObserver() {
        this._resizeObserver = new ResizeObserver(() => this._reportHeight());
        this._resizeObserver.observe(this);
        // Also observe the fixed bar directly (ag-now-playing has 0 layout height)
        this.updateComplete.then(() => {
            const bar = this.querySelector('.now-playing-bar');
            if (bar) this._resizeObserver.observe(bar);
        });
    }

    _reportHeight() {
        const bar = this.querySelector('.now-playing-bar');
        const h = (this._hasItems && !this._dismissed && bar) ? bar.getBoundingClientRect().height : 0;
        document.documentElement.style.setProperty('--now-playing-height', `${h}px`);
    }

    // ------------------------------------------------------------------
    // Controls
    // ------------------------------------------------------------------

    /**
     * Whether what this item plays is behind a padlock: controlling Roon or HQPlayer is
     * Pro, and the box has no Pro. Every other player — the box's own, an input, a
     * network speaker — is open to Starter (the core's `pro` on each source).
     *
     * @param {object} item - An entry of the player's `sources[]`.
     * @returns {boolean}
     */
    _isLocked(item) {
        return isLockedSource(item, this._license);
    }

    // BACKLOG: the mini-player posts to /audio_pipeline/control while the
    // fullscreen posts to /player/control with a different payload shape —
    // unify on one endpoint/contract. See audiogravity.ops/BACKLOG.md.
    async _sendControl(sourceId, action, volume = null, item = null) {
        if (this._isLocked(item)) {
            openLicensePanel(this._license);
            return;
        }
        // The intent a play/pause tap carries, read from the screen before the
        // flip below — never a toggle for the core to guess (playPauseIntent).
        const wire = action === 'toggle' ? playPauseIntent(item?.playback_status === 'Playing') : action;
        // Optimistic update: toggle playback_status locally before the server
        // confirms, so the progress bar stops/starts immediately.
        // Replace _items with a new array so Lit detects the state change.
        if (action === 'toggle' && item) {
            const isPlaying = item.playback_status === 'Playing';
            item.playback_status = isPlaying ? 'Paused' : 'Playing';
            this._items = [...this._items];
        }
        // Same for the volume: show the level asked for at once, and hold it
        // until the backend confirms that exact value (see the guard in
        // _onState). Without it the slider falls back to whatever the last
        // event carried — during a drag, a level already left behind.
        let prevVolume;
        if (action === 'set_volume' && item && volume !== null) {
            prevVolume = item.volume;
            item.volume = volume;
            this._items = [...this._items];
            this._volumePending = { target: volume, at: Date.now(), sourceId: sourceId };
        }
        try {
            const body = { source_id: sourceId, action: wire };
            // Routing handle (spec §3): commands go to the device that PLAYS
            // the content. source_id is kept as the backend fallback.
            if (item?.control_id) body.control_id = item.control_id;
            if (action === 'seek' && volume !== null) {
                body.seek_position = volume;
            } else if (volume !== null) {
                body.volume = volume;
            }
            if (item?.zone_id) body.zone_id = item.zone_id;
            if (item?.output_id) body.output_id = item.output_id;
            const r = await apiPost('/audio_pipeline/control', body);
            if (r?.success === false) {
                // A refusal is truthful (see API.md): nothing changed on the
                // device. Undo the optimistic flip silently — a control that
                // visibly does not act is the honest message — and do NOT arm
                // the transition guard: it suppresses incoming state for a
                // moment, and the very next event carries the truth the bar
                // and the icons need to settle on.
                if (action === 'toggle' && item) {
                    item.playback_status =
                        item.playback_status === 'Playing' ? 'Paused' : 'Playing';
                    this._items = [...this._items];
                }
                // Only when this call still owns the guard: a drag fires
                // overlapping commands, and an older one being refused must not
                // restore ITS level over a newer one that took, nor drop the
                // guard the newer one armed. `success: false` also covers a
                // verdict that timed out (API.md), which makes a stale rollback
                // that much likelier here.
                if (action === 'set_volume' && this._volumePending?.target === volume) {
                    // Re-find the item: _onState replaces _items with fresh
                    // objects on every tick, so the reference captured before
                    // the round trip may be detached by then — mutating it would roll
                    // back nothing at all, silently.
                    const live = this._items.find(i => i.source_id === sourceId);
                    if (live) {
                        live.volume = prevVolume;
                        this._items = [...this._items];
                    }
                    this._volumePending = null;
                }
            } else {
                this._controlRecentTime = Date.now();
            }
        } catch (_e) {
            // ignore
        }
    }

    /**
     * Toggle the album detail popover for a given source.
     * Fetches the tracklist on first open.
     * @param {string} sourceId
     * @param {Event} e
     */
    _toggleDetailPopover(sourceId, e) {
        e.stopPropagation();
        if (this._detailOpenId === sourceId) {
            this._closeDetailPopover();
        } else {
            this._detailOpenId = sourceId;
            // Not asked of a source behind a padlock: the core refuses it the tracklist.
            const item = (this._items || []).find(i => i.source_id === sourceId);
            if (!this._isLocked(item)) this._fetchAlbumTracks(sourceId);
            requestAnimationFrame(() => {
                document.addEventListener('click', this._boundCloseDetail, { once: true });
                this._detailListenerActive = true;
            });
        }
    }

    /**
     * Fetch album tracklist for a source and store in _albumTracks.
     * @param {string} sourceId
     */
    async _fetchAlbumTracks(sourceId) {
        try {
            const data = await apiGet(`/audio_pipeline/album-tracks?source_id=${encodeURIComponent(sourceId)}`);
            if (data?.tracks) {
                this._albumTracks = new Map(this._albumTracks).set(sourceId, data.tracks);
            }
        } catch (_e) {
            // silently ignore
        }
    }

    /** Close the detail popover. */
    _closeDetailPopover() {
        this._detailOpenId = null;
        this._detailListenerActive = false;
    }

    // ------------------------------------------------------------------
    // Touch — dismiss gesture (swipe down on the bar)
    // ------------------------------------------------------------------

    _handleTouchStart(e) {
        if (!this._hasItems || this._dismissed) return;
        if (e.touches.length > 1) return; // ignore pinch-zoom
        // The buttons and the cover keep the touch for themselves. The progress bar does
        // not: it only shows the position (see _renderItem), so a swipe that starts on
        // it — the bar runs along the very bottom of a phone's screen — is a swipe.
        if (e.target.closest('.np-controls, .np-cover-wrap')) {
            this._touchIgnored = true;
            return;
        }
        this._touchIgnored = false;
        // Prevent iOS Safari from claiming this gesture for native scroll/bounce
        e.preventDefault();
        this._gestureType = null;
        this._touchStartX = e.touches[0].clientX;
        this._touchStartY = e.touches[0].clientY;
        this._touchStartTime = Date.now();
        this._barEl = this.querySelector('.now-playing-bar');
        if (this._barEl) {
            this._barEl.style.transition = 'none';
            this._barEl.style.willChange = 'transform';
        }
    }

    _handleTouchMove(e) {
        if (!this._hasItems || this._dismissed) return;
        if (this._touchIgnored) return;
        if (e.touches.length > 1) return; // ignore pinch-zoom

        const deltaY = e.touches[0].clientY - this._touchStartY;
        const deltaX = e.touches[0].clientX - this._touchStartX;
        const absDX = Math.abs(deltaX);
        const absDY = Math.abs(deltaY);

        // Commit to a gesture type once movement crosses the dead-zone
        if (this._gestureType === null) {
            if (absDX > GESTURE_SLOP_PX || absDY > GESTURE_SLOP_PX) {
                if (absDX > absDY) {
                    this._gestureType = this._items.length > 1 ? 'switch' : 'ignore';
                } else if (deltaY > 0) {
                    this._gestureType = 'dismiss';
                } else {
                    this._gestureType = 'open-player';
                }
            }
        }
        if (this._gestureType === null || this._gestureType === 'ignore') return;

        e.preventDefault();
        // Upward: the bar stays where it is, and the release opens the full-screen player
        // (_handleTouchEnd). It used to follow the finger at 30 %, which lifted it off the
        // bottom of the screen and left a strip of page under it (user's iPhone capture,
        // 2026-11-23: bar raised 14pt, everything else in place).
        if (this._gestureType === 'open-player') return;
        this._pendingTouchY = e.touches[0].clientY;
        this._pendingTouchX = e.touches[0].clientX;
        if (this._rafId) return;
        this._rafId = requestAnimationFrame(() => {
            this._rafId = null;
            const freshEl = this.querySelector('.now-playing-bar');
            if (freshEl && freshEl !== this._barEl) {
                // Lit re-rendered mid-gesture: suppress transition on the new element
                freshEl.style.transition = 'none';
                freshEl.style.willChange = 'transform';
                this._barEl = freshEl;
            }
            if (!this._barEl) return;
            if (this._gestureType === 'dismiss') {
                const dy = this._pendingTouchY - this._touchStartY;
                if (dy > 0) {
                    this._barEl.style.setProperty('transform', `translate3d(0, ${dy}px, 0)`, 'important');
                }
            } else if (this._gestureType === 'switch') {
                const dx = this._pendingTouchX - this._touchStartX;
                this._barEl.style.setProperty('transform', `translate3d(${dx}px, 0, 0)`, 'important');
            }
        });
    }

    _handleTouchEnd(e) {
        if (!this._hasItems || this._dismissed) return;
        if (this._touchIgnored) { this._touchIgnored = false; return; }
        if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = null; }

        const deltaY = e.changedTouches[0].clientY - this._touchStartY;
        const deltaX = e.changedTouches[0].clientX - this._touchStartX;
        const barEl = this.querySelector('.now-playing-bar') || this._barEl;
        const gesture = this._gestureType;
        this._gestureType = null;

        const elapsed = Date.now() - (this._touchStartTime || 0);
        const velocityY = elapsed > 0 ? deltaY / elapsed : 0;

        const isOpenPlayer = gesture === 'open-player' && deltaY < -Math.abs(deltaX) &&
            (velocityY < -0.3 || deltaY < -40);
        if (isOpenPlayer) {
            // The bar has not moved (_handleTouchMove): this only hands its style back.
            this._snapBarBack(barEl);
            window.dispatchEvent(new CustomEvent('np-expand', {
                detail: {
                    source_id: this._items[this._activeSourceIdx]?.source_id,
                    item:      this._items[this._activeSourceIdx] ?? null,
                },
            }));
            return;
        }

        const isDismiss = gesture === 'dismiss' && deltaY > Math.abs(deltaX) &&
            (velocityY > 0.4 || deltaY > 50);
        if (isDismiss) {
            // Animate bar off screen, then commit dismissed state.
            // setTimeout is used instead of transitionend because a poll firing during
            // the 200ms animation causes Lit to re-render, orphaning the transitionend
            // listener on the old element — _dismissed would never be set to true.
            if (barEl) {
                barEl.style.willChange = '';
                barEl.style.transition = 'transform 0.25s ease';
                barEl.style.setProperty('transform', 'translate3d(0, 100%, 0)', 'important');
            }
            setTimeout(() => {
                this._dismissed = true;
                this._reportHeight();
            }, 260);
        } else if (gesture === 'switch' && Math.abs(deltaX) > 80 && this._items.length > 1) {
            // Switch to next or previous source
            const newIdx = deltaX < 0
                ? (this._activeSourceIdx + 1) % this._items.length
                : (this._activeSourceIdx - 1 + this._items.length) % this._items.length;
            this._activeSourceIdx = newIdx;
            this._userSourceOverride = true;
            if (barEl) {
                barEl.style.willChange = '';
                barEl.style.transition = 'transform 0.2s ease';
                barEl.style.setProperty('transform', 'translate3d(0, 0, 0)', 'important');
                barEl.addEventListener('transitionend', () => {
                    barEl.style.transition = '';
                    barEl.style.removeProperty('transform');
                }, { once: true });
            }
        } else {
            this._snapBarBack(barEl);
        }
    }

    /**
     * The system took the touch over — the swipe home, which starts from the bottom edge
     * where the bar sits, a call, Control Center: no touchend follows, and the bar stayed
     * where the finger had dragged it, down or sideways. Put it back; a cancelled swipe
     * folds nothing, switches nothing and opens nothing, however far it went.
     */
    _handleTouchCancel() {
        if (!this._hasItems || this._dismissed) return;
        if (this._touchIgnored) { this._touchIgnored = false; return; }
        if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = null; }
        this._gestureType = null;
        this._snapBarBack(this.querySelector('.now-playing-bar') || this._barEl);
    }

    /**
     * Let the bar slide back to its place (the stylesheet's own transition) from a swipe
     * that did not go far enough, or that the system cancelled.
     * @param {HTMLElement|null} barEl
     */
    _snapBarBack(barEl) {
        if (!barEl) return;
        barEl.style.transition = '';
        barEl.style.removeProperty('transform');
        barEl.style.willChange = '';
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /**
     * Format seconds into mm:ss or h:mm:ss.
     * @param {number} seconds
     * @returns {string}
     */
    _formatDuration(seconds) {
        const s = Math.floor(seconds);
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = s % 60;
        if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
        return `${m}:${String(sec).padStart(2, '0')}`;
    }

    // ------------------------------------------------------------------
    // Text scroll
    // ------------------------------------------------------------------


    // ------------------------------------------------------------------
    // Render
    // ------------------------------------------------------------------

    _renderItem(item) {
        const primaryToken = pickPrimaryCoverToken(item, { preferStation: true });
        const coverSrc = coverUrl(primaryToken);
        const isPlaying = item.playback_status === 'Playing';
        const statusLabel = isPlaying ? 'Pause' : 'Play';
        const bgColor = primaryToken ? (this._bgColors.get(primaryToken) ?? '') : '';
        const elsewhere = this._outputElsewhere(item);

        return html`
            <div class="np-row" data-source="${item.source_id}" style="--np-bg-color: ${bgColor}">
                <!-- Cover art, and the album-details bubble it opens. The bubble hangs from
                     the slot beside the cover button, never inside it: a button takes the
                     press — it shrinks and fades under the finger (press.css) — and a
                     bubble drawn inside the cover shrank and faded with it at every tap,
                     its top jumping 23px (measured in Chromium, 2026-11-10). -->
                <div class="np-cover-wrap">
                    <button class="np-cover-btn plain-btn"
                        aria-label="Album details"
                        aria-expanded=${this._detailOpenId === item.source_id ? 'true' : 'false'}
                        @click="${(e) => this._toggleDetailPopover(item.source_id, e)}"
                    >
                        ${coverSrc && !this._brokenCovers.has(primaryToken)
                            ? html`<img class="np-cover" src="${coverSrc}" alt="Album cover" loading="lazy"
                                  @error=${() => { this._brokenCovers = new Set([...this._brokenCovers, primaryToken]); }}>`
                            : html`<span class="np-cover np-cover--placeholder"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconMusicNote}</svg></span>`
                        }
                    </button>
                    ${this._detailOpenId === item.source_id ? html`
                        <div class="np-detail-popover" @click="${(e) => e.stopPropagation()}">
                            <!-- Left: cover + metadata -->
                            <div class="np-detail-left">
                                ${coverSrc && !this._brokenCovers.has(primaryToken)
                                    ? html`<img class="np-detail-cover" src="${coverSrc}" alt="Album cover"
                                          @error=${() => { this._brokenCovers = new Set([...this._brokenCovers, primaryToken]); }}>`
                                    : nothing}
                                <div class="np-detail-meta">
                                    ${item.album       ? html`<div class="np-detail-row"><span class="np-detail-label">Album</span><span class="np-detail-value">${item.album}</span></div>` : nothing}
                                    ${item.artist      ? html`<div class="np-detail-row"><span class="np-detail-label">Artist</span><span class="np-detail-value">${item.artist}</span></div>` : nothing}
                                    ${item.year        ? html`<div class="np-detail-row"><span class="np-detail-label">Year</span><span class="np-detail-value">${item.year}</span></div>` : nothing}
                                    ${item.genre       ? html`<div class="np-detail-row"><span class="np-detail-label">Genre</span><span class="np-detail-value">${item.genre}</span></div>` : nothing}
                                    ${item.source_format ? html`<div class="np-detail-row"><span class="np-detail-label">Format</span><span class="np-detail-value">${item.source_format}</span></div>` : nothing}
                                    ${item.elapsed !== null && item.elapsed !== undefined && item.duration ? html`<div class="np-detail-row"><span class="np-detail-label">Position</span><span class="np-detail-value">${this._formatDuration(item.elapsed)} / ${this._formatDuration(item.duration)}</span></div>` : nothing}
                                    <div class="np-detail-row"><span class="np-detail-label">Source</span><span class="np-detail-value">${item.display_name}</span></div>
                                </div>
                            </div>
                            <!-- Right: tracklist, disc by disc. BACKLOG: the track playing is
                                 found by its number alone — on an album of several discs, it is
                                 marked on each one. See audiogravity.ops/BACKLOG.md. -->
                            ${(this._albumTracks.get(item.source_id) ?? []).length > 0 ? html`
                                <div class="np-detail-tracks">
                                    <div class="np-detail-tracks-title">Tracklist</div>
                                    <ol class="np-tracklist">
                                        ${(this._albumTracks.get(item.source_id) ?? []).map(t => html`
                                            <li class="np-tracklist-item ${t.track_number === item.track_number ? 'np-tracklist-item--active' : ''}">
                                                <span class="np-tracklist-num">${t.track_number ?? ''}</span>
                                                <span class="np-tracklist-title">${t.title}</span>
                                                ${t.duration ? html`<span class="np-tracklist-dur">${this._formatDuration(t.duration)}</span>` : nothing}
                                            </li>
                                        `)}
                                    </ol>
                                </div>
                            ` : nothing}
                        </div>
                    ` : nothing}
                </div>

                <!-- Track info -->
                <div class="np-info">
                    <div class="np-source-row">
                        ${item.origin
                            ? html`<ag-source-badge .origin=${item.origin} .name=${originBadgeName(item)}></ag-source-badge>`
                            : html`<span class="np-service-badge">${item.display_name}</span>`}
                        ${item.output_connector && !elsewhere
                            ? html`<ag-connector-badge .connector=${item.output_connector}></ag-connector-badge>`
                            : nothing}
                        ${elsewhere
                            ? html`<span class="np-renderer-badge">→ ${elsewhere.name ?? 'Renderer'}</span>`
                            : nothing}
                        ${this._offline
                            ? html`<span class="np-offline-badge">Offline</span>`
                            : nothing}
                    </div>
                    <div class="np-track">
                        <ag-track-meta
                            .title=${item.title ?? ''}
                            .artist=${item.artist ?? ''}
                        ></ag-track-meta>
                    </div>
                    <!-- What named a format keeps its line, blank while the next one is unknown:
                         Roon's comes a few seconds into each track, and the title above it
                         moved by 8px at every one of them (measured in Chromium, 2026-12-27). -->
                    ${item.source_format || this._formatNamed.has(playKey(item))
                        ? html`<span class="np-format">${item.source_format || html`&nbsp;`}<ag-dsd-delivery
                            .delivery=${item.dsd_delivery ?? null}></ag-dsd-delivery></span>`
                        : nothing}
                </div>

                <!-- Transport controls, on every width. Previous / Next are greyed when
                     they would go nowhere — read from the same can_prev / can_next as the
                     full player's — never removed: removed, Play slid into the place of a
                     Next that went away under the finger (the last track of an album). -->
                <div class="np-controls ${this._isLocked(item) ? 'pro-locked' : ''}">
                    <button
                        class="np-btn"
                        aria-label="Previous"
                        ?disabled=${!item.can_prev}
                        @click="${() => this._sendControl(item.source_id, 'prev', null, item)}"
                    >
                        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconSkipBack}</svg>
                    </button>
                    <button
                        class="np-btn"
                        aria-label="${statusLabel}"
                        @click="${() => this._sendControl(item.source_id, 'toggle', null, item)}"
                    >
                        ${isPlaying
                            ? html`<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconPause}</svg>`
                            : html`<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconPlay}</svg>`}
                    </button>
                    <button
                        class="np-btn"
                        aria-label="Next"
                        ?disabled=${!item.can_next}
                        @click="${() => this._sendControl(item.source_id, 'next', null, item)}"
                    >
                        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconUpNext}</svg>
                    </button>
                    ${showsVolumeControl(item, item.source_format) ? html`
                        <ag-volume-popover
                            .volume=${item.volume ?? 0}
                            @volume-change=${(e) => this._sendControl(item.source_id, 'set_volume', e.detail.volume, item)}
                        ></ag-volume-popover>
                    ` : nothing}
                    ${showsDsdLock(item, item.source_format) ? html`<ag-dsd-lock></ag-dsd-lock>` : nothing}
                </div>
            </div>
            <!-- No bar on a broadcast, whatever length its player reports: a station AG
                 cast to a renderer is live by AG's word, as the full player shows it.
                 The bar shows the position and takes no finger: moving in the track is
                 the full-screen player's. It runs along the very bottom of a phone's
                 screen, where the phone's own gestures start, and a touch there moved
                 the track without being meant to (user's report, 2026-11-10). -->
            ${item.duration && !isLiveStream(item) ? html`
                <ag-progress-bar
                    compact
                    .serverElapsed=${item.elapsed ?? null}
                    .duration=${item.duration}
                    ?playing=${isPlaying}
                    .title=${item.title ?? ''}
                    .source=${item.source_id ?? ''}
                ></ag-progress-bar>
            ` : nothing}
        `;
    }

    render() {
        if (!this._hasItems) return nothing;

        if (this._dismissed) {
            // Pull-tab is handled by <ag-pull-tab> (sibling in index.html)
            return nothing;
        }

        const activeItem = this._items[this._activeSourceIdx] ?? this._items[0];

        return html`
            <div class="now-playing-bar">
                ${!window.matchMedia('(pointer: coarse)').matches ? html`
                <!-- Outlined in the cards' border, not --control-border: the tab continues the
                     bar's top edge, and its chevron is what tells it apart (js/control-border.test.js). -->
                <button
                    aria-label="Open fullscreen player"
                    style="position:absolute;top:-24px;right:0;z-index:104;width:32px;height:24px;display:flex;align-items:center;justify-content:center;background:var(--bg-secondary);border:1px solid var(--border-color);border-bottom:none;border-radius:var(--radius-sm,4px) var(--radius-sm,4px) 0 0;padding:0;color:var(--text-secondary);cursor:pointer;"
                    @click="${() => window.dispatchEvent(new CustomEvent('np-expand', {
                        detail: {
                            source_id: this._items[this._activeSourceIdx]?.source_id,
                            item:      this._items[this._activeSourceIdx] ?? null,
                        },
                    }))}"
                >
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        ${iconChevronUp}
                    </svg>
                </button>` : nothing}
                <div class="np-inner">
                    ${activeItem ? this._renderItem(activeItem) : nothing}
                    ${this._items.length > 1 ? html`
                        <div class="np-dots" aria-label="Sources">
                            ${this._items.map((_, idx) => html`
                                <button
                                    class="np-dot plain-btn ${idx === this._activeSourceIdx ? 'np-dot--active' : ''}"
                                    aria-label="Source ${idx + 1}"
                                    @click="${() => { this._activeSourceIdx = idx; this._userSourceOverride = true; }}"
                                ></button>
                            `)}
                        </div>
                    ` : nothing}
                </div>
            </div>
        `;
    }
}

customElements.define('ag-now-playing', AgNowPlaying);
