/**
 * @module AgHqplayerOutput
 * @description HQPlayer as an output, in the Outputs tab of the library: its state,
 * "Use as output", HQPlayer's volume, and the DSP controls (filter, shaper, mode
 * dropdowns). Which HQPlayer — finding one, giving its address, forgetting it, the page
 * of this box's own — is chosen in Manage (ag-hqplayer-connection); with none chosen,
 * the card says so and leads there. It reads the connection again when Manage changes it.
 *
 * The volume is on the card's face, for whichever HQPlayer the card shows —
 * this box's own or one on the network, playing through the box or not. It is
 * HQPlayer's, in dB, over the range set in HQPlayer (*Volume min* / *Volume
 * max*, −60 to −3 on the Mac's, 2026-10-18), and follows HQPlayer while the
 * card is on screen: the status is read again every VOLUME_POLL_MS, and not at
 * all while the card or the page is out of sight.
 *
 * Self-contained: fetches its own state from the /hqplayer/* endpoints.
 * The parent organism only needs to render `<ag-hqplayer-output>`. What it shares
 * with the other HQPlayer cards — reading the connection, following this box's own
 * HQPlayer, naming an instance, switching it as the output — is their base class's
 * (hqplayer-card.js).
 *
 * While this box's own HQPlayer runs (HQPlayer Embedded, `connection.local`), it is
 * the one the card shows, as "This box", with an output setting of its own: on until it
 * is switched off, and it runs on either way. Off, the core takes the DAC from it, so
 * nothing sent to it is heard, and the box's own player uses that DAC: the card says so
 * under the switch, and says when MPD is stopped, as nothing plays on the DAC then. It
 * also names the instance chosen in Manage, which the core returns to when it stops —
 * with that instance's own setting, so the music goes to it only if that was on. The
 * card follows it starting and stopping from the service-state events.
 *
 * Until an output is chosen for it in the Config tab (`connection.no_output`),
 * the box's own HQPlayer plays to nothing — as its package installs it — and the
 * core refuses a play: the card reads "No output", and says where the output is
 * chosen (2026-11-30).
 *
 * Its word follows the library's rule — one only when something happens or something
 * stands in the way: "Playing" or "Paused" while HQPlayer has something in the player
 * (`diffusion`), "Applying…" while a setting goes to it — some seconds for the switch of
 * this box's own, whose settings are put back after, from another device too —, "No
 * output", "NAA offline" or
 * "Unreachable" when it cannot play; nothing when it is joined and idle. It said
 * "Connected" then, playing or not. The three that stand in the way are a steady
 * orange, as "Unreachable" everywhere: something blocks the sound. "No output" and
 * "NAA offline" were grey, the look of a pause.
 *
 * @element ag-hqplayer-output
 *
 * @prop {('playing'|'paused'|'')} diffusion - What HQPlayer is doing, from its entry in
 *   the player state (sourceDiffusion): the Outputs tab passes it with every state.
 *
 * @fires lib-manage - Bubbles, from the line shown while no HQPlayer is chosen:
 *   detail { section: 'hqplayer' } — the page opens Manage there (manage-link.js).
 *
 * @dependency css/components/library-sources.css (lib-hqp-* classes)
 */

import { html, nothing } from 'lit';
import { apiGet, apiPut, apiDelete } from '../../api.js';
import { iconSliders, iconChevronDown } from '../../ag-icons.js';
import { AgTimerManager } from '../../timer.js';
import { HqplayerCard } from './hqplayer-card.js';
import { manageLink } from './manage-link.js';
import '../atoms/ag-status-indicator.js';
import '../atoms/ag-switch.js';

/** Numbers the cards, so each one's timer has an id of its own. */
let cardCount = 0;

class AgHqplayerOutput extends HqplayerCard {

    /**
     * How often the status is read again while the card is on screen, so the
     * volume shown follows a change made in HQPlayer itself or by Roon. A read
     * costs the core one connection to HQPlayer — answered in 0.46 s by this
     * box's own, in 2.43 s by the Mac's (measured 2026-10-18) — and none is made
     * while the card or the page is out of sight.
     * @type {number}
     */
    static VOLUME_POLL_MS = 5000;

    /**
     * How long after the finger lets go of the slider the value under it is
     * released when nothing was sent (see _endDrag). Measured in Chromium on
     * letting go: pointerup, then the card's render, then `change`.
     * @type {number}
     */
    static DRAG_RELEASE_MS = 250;

    static properties = {
        diffusion:    { attribute: false },
        _filters:     { state: true },
        _shapers:     { state: true },
        _modes:       { state: true },
        _status:      { state: true },
        _dspExpanded:  { state: true },
        _applying:     { state: true },
        _useAsOutput:  { state: true },
        _volumeDrag:   { state: true },
    };

    constructor() {
        super();
        /** @type {'playing'|'paused'|''} */
        this.diffusion    = '';
        this._filters     = [];
        this._shapers     = [];
        this._modes       = [];
        this._status      = null;
        this._dspExpanded = false;
        this._applying    = false;
        this._useAsOutput = false;  // seeded from the server in _loadConnection()
        this._volumeDrag  = null;   // the dB under the finger while the slider moves
        this._statusSeq   = 0;      // which status read is the latest asked
        this._onScreen    = false;
        this._timerId     = `hqplayer-volume-${++cardCount}`;
        this._watching    = false;
    }

    connectedCallback() {
        // The base reads the connection and follows this box's own HQPlayer.
        super.connectedCallback();
        this._boundHandleNaaMetrics = this._handleNaaMetrics.bind(this);
        window.EventEmitter?.on('service-metrics-sse', this._boundHandleNaaMetrics);
        // A browser without it shows the card as always on screen.
        if (typeof IntersectionObserver === 'undefined') {
            this._onScreen = true;
        } else {
            // The last entry: several queue up when the card leaves the screen and
            // comes back before the callback runs, the oldest first.
            this._observer = new IntersectionObserver((entries) => {
                this._onScreen = entries[entries.length - 1].isIntersecting;
                this._syncVolumeWatch();
            });
            this._observer.observe(this);
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        if (this._boundHandleNaaMetrics) {
            window.EventEmitter?.off('service-metrics-sse', this._boundHandleNaaMetrics);
        }
        this._observer?.disconnect();
        this._observer = null;
        this._onScreen = false;
        this._syncVolumeWatch();
        clearTimeout(this._dragRelease);
    }

    /**
     * Read the status again every VOLUME_POLL_MS while the card shows an
     * HQPlayer that answers and is on screen; stop otherwise. The timer manager
     * also holds it while the page is hidden. Starting reads the status at once:
     * the volume appears with the card, not one interval later.
     */
    _syncVolumeWatch() {
        const wanted = this._onScreen && !!this._connection?.available;
        if (wanted === this._watching) return;
        this._watching = wanted;
        if (wanted) {
            AgTimerManager.setInterval(this._timerId, () => this._followStatus(),
                AgHqplayerOutput.VOLUME_POLL_MS);
            this._followStatus();
        } else {
            AgTimerManager.clearInterval(this._timerId);
        }
    }

    /**
     * One read of the watch. Skipped while a change is being applied or the
     * slider moves — the change reads the status back itself, and a value read
     * before it would put the slider back under the finger — and while the
     * previous read has not answered, so a slow HQPlayer is never asked twice.
     */
    async _followStatus() {
        if (this._applying || this._switching || this._volumeDrag !== null || this._following) return;
        this._following = true;
        try {
            await this._loadStatus();
        } finally {
            this._following = false;
        }
    }

    /**
     * Update naa_available in-place when a services_metrics SSE event arrives
     * for the networkaudiod service — no round-trip to /hqplayer/connection.
     * @param {{ serviceId: string, metrics: { state: string } }} param
     */
    _handleNaaMetrics({ serviceId, metrics }) {
        // `naa`, not `hqplayer`: this is the LOCAL adaptor's service id, as
        // audio-config.json names it. The word `hqplayer` in this file means the
        // remote player everywhere else — which is why the id was renamed.
        if (serviceId !== 'naa' || !this._connection) return;
        const naaActive = metrics?.state === 'active';
        if (this._connection.naa_available !== naaActive) {
            this._connection = { ...this._connection, naa_available: naaActive };
        }
    }

    // ── Data fetching ──────────────────────────────────────────────────────

    /**
     * Adopt the connection just read (the base's _loadConnection): on its first read,
     * when this box's own HQPlayer started or stopped, when Manage chose or forgot one.
     * DSP options are loaded lazily, on panel open.
     * @param {string|null} shown - The instance the card showed before.
     */
    _connectionLoaded(shown) {
        if (this._instanceKey() !== shown) this._forgetInstance();
        // None chosen any more (forgotten in Manage): the menu closes with it, as it
        // did when the card still had its own Disconnect.
        if (!this._connection?.host) this._dspExpanded = false;
        // The "use as output" choice is server-side: adopt whatever it says, so
        // every client shows the same state (it used to be per-browser). Not while it
        // is being changed: once it is, the base calls this again.
        if (!this._switching) this._useAsOutput = !!this._connection?.use_as_output;
        this._followSwitch();
        this._syncVolumeWatch();
    }

    /** @override And the volume: the core puts it back after a switch. */
    _readAgain() {
        return Promise.all([super._readAgain(), this._loadStatus()]);
    }

    /**
     * Drop what was read from the HQPlayer the card showed, now that it shows
     * another — this box's own started or stopped, or one was forgotten. Its
     * volume and range are not the other's, nor are its lists: a filter is sent
     * as a POSITION in the list, and the Mac's Desktop 5 and the x86 box's
     * Embedded 6.1 name different filters at 54 of the 70 positions they share
     * (measured 2026-09-29). A read still in flight for the one left is dropped
     * as well. What the panel or the watch needs is read again from the new one.
     */
    _forgetInstance() {
        this._statusSeq++;
        this._status  = null;
        this._filters = [];
        this._shapers = [];
        this._modes   = [];
        if (this._connection?.available) {
            if (this._dspExpanded) this._loadDspOptions();
            // Not through _followStatus, which waits for a read of the one left.
            if (this._watching) this._loadStatus();
        }
    }

    /** Fetch filter/shaper/mode lists in parallel. */
    async _loadDspOptions() {
        try {
            const [filters, shapers, modes] = await Promise.all([
                apiGet('/hqplayer/filters'),
                apiGet('/hqplayer/shapers'),
                apiGet('/hqplayer/modes'),
            ]);
            this._filters = filters;
            this._shapers = shapers;
            this._modes   = modes;
        } catch (e) {
            console.debug('[hqplayer] DSP options load failed:', e.message);
        }
    }

    /**
     * Fetch current HQPlayer status (active filter/shaper/mode, volume and its range).
     *
     * Only the latest read asked is kept: a read of the watch still in flight
     * when a change is applied answers with HQPlayer as it was, and landing
     * after the read the change made, it put the old volume back on screen.
     */
    async _loadStatus() {
        const seq = ++this._statusSeq;
        try {
            const status = await apiGet('/hqplayer/status');
            if (seq === this._statusSeq) this._status = status;
        } catch (e) {
            console.debug('[hqplayer] Status load failed:', e.message);
            if (seq === this._statusSeq) this._status = null;
        }
    }

    // ── DSP control ────────────────────────────────────────────────────────

    /** @param {Event} e */
    async _setFilter(e) {
        await this._applyDsp('filter', '/hqplayer/filter', { value: parseInt(e.target.value) });
    }

    /** @param {Event} e */
    async _setShaper(e) {
        await this._applyDsp('shaper', '/hqplayer/shaper', { value: parseInt(e.target.value) });
    }

    /** @param {Event} e */
    async _setMode(e) {
        await this._applyDsp('mode', '/hqplayer/mode', { value: parseInt(e.target.value) });
        // The filters and shapers HQPlayer offers depend on the mode, and what it
        // takes is a POSITION in that list. Kept from the previous mode, picking a
        // filter applied a different one, silently — measured on HQPlayer Embedded
        // 6.0.4: 77 filters in SDM, 67 in PCM, with the same names at other places.
        await this._loadDspOptions();
    }

    /**
     * Show the value under the finger while the slider moves; nothing is sent
     * until it is let go (see _setVolume).
     * @param {Event} e
     */
    _dragVolume(e) {
        this._volumeDrag = parseFloat(e.target.value);
    }

    /**
     * The finger let go: release the value under it, unless it is being sent.
     *
     * A drag that ends on the value it started from fires no `change` (measured
     * in Chromium, 2026-10-18), so _setVolume never runs, and the card would stop
     * following HQPlayer for good. Not released at once: on letting go the card
     * renders before `change` comes (pointerup, render, change — measured), and
     * the slider put back on the old value would lose the gesture. DRAG_RELEASE_MS
     * later a `change` has run, and _setVolume holds the value while it applies.
     */
    _endDrag() {
        clearTimeout(this._dragRelease);
        this._dragRelease = setTimeout(() => {
            if (!this._applying) this._volumeDrag = null;
        }, AgHqplayerOutput.DRAG_RELEASE_MS);
    }

    /**
     * Send the volume the slider was let go on, then show what HQPlayer took —
     * the status read back after it, which may be the end of its range.
     * @param {Event} e
     */
    async _setVolume(e) {
        const db = parseFloat(e.target.value);
        this._volumeDrag = db;
        try {
            await this._applyDsp('volume', '/hqplayer/volume', { db });
        } finally {
            this._volumeDrag = null;
        }
    }

    /**
     * Send a DSP change, refresh status, and flash the field to confirm.
     * @param {string} field  - CSS selector suffix for the flash target.
     * @param {string} endpoint - Backend PUT endpoint.
     * @param {object} body   - Request body.
     */
    async _applyDsp(field, endpoint, body) {
        this._applying = true;
        try {
            await apiPut(endpoint, body);
            await this._loadStatus();
            this._flashField(field);
        } catch (e) {
            console.warn('[hqplayer] DSP change failed:', e.message);
        }
        this._applying = false;
    }

    /**
     * Briefly flash a DSP field green to confirm the change was applied.
     * @param {string} field - Field identifier (filter|shaper|mode|volume).
     */
    _flashField(field) {
        const el = this.querySelector(`[data-field="${field}"]`);
        if (!el) return;
        el.classList.add('lib-hqp-applied');
        setTimeout(() => el.classList.remove('lib-hqp-applied'), 1200);
    }

    /**
     * Reset persisted DSP config and re-snapshot from HQPlayer defaults.
     */
    async _resetDsp() {
        this._applying = true;
        try {
            await apiDelete('/hqplayer/dsp');
            await this._loadStatus();
        } catch (e) {
            console.warn('[hqplayer] DSP reset failed:', e.message);
        }
        this._applying = false;
    }

    /**
     * Toggle HQPlayer as the destination for library playback: shown as it was put at
     * once, then as the core says it is (_switchOutput).
     */
    async _toggleOutput(e) {
        // One write at a time: two quick flips used to race, and the SLOWER
        // response won, leaving the switch showing the opposite of the stored
        // setting until the next connection reload.
        if (this._switching) return;
        this._useAsOutput = e.detail.checked;
        await this._switchOutput(e.detail.checked);
    }

    // The NAA-offline guard that used to live here (an updated() hook clearing
    // the flag) was removed: since the setting moved server-side it no longer
    // cleared a local preference but WROTE to the box, so any browser merely
    // displaying this panel during a transient networkaudiod restart — the
    // steering restarts it on every ALSA output switch — silently turned the
    // output off for every client. A view must not mutate shared state.
    // The backend now owns the invariant: it refuses to enable without a live
    // NAA, and refuses to route a play to a dead one (core.playback_output),
    // explaining why instead of changing the user's choice behind their back.

    async _toggleDsp() {
        this._dspExpanded = !this._dspExpanded;
        if (this._dspExpanded && this._filters.length === 0) {
            await Promise.all([this._loadDspOptions(), this._loadStatus()]);
        }
    }

    // ── Render ─────────────────────────────────────────────────────────────

    render() {
        if (this._loading) {
            return html`<div class="lib-empty" style="padding:12px 0">Loading…</div>`;
        }

        if (!this._connection?.host) {
            return this._renderNone();
        }

        return this._renderCard();
    }

    /**
     * No HQPlayer chosen: which one is chosen in Manage, where the line leads.
     * @returns {import('lit').TemplateResult}
     */
    _renderNone() {
        return manageLink({ lead: 'No HQPlayer chosen yet. Find one in', section: 'hqplayer' });
    }

    /**
     * The word of an HQPlayer joined and ready to play: "Playing" or "Paused" while it
     * has something in the player, nothing at rest.
     *
     * @returns {import('lit').TemplateResult|typeof nothing}
     */
    _renderDiffusion() {
        if (this.diffusion === 'playing') {
            return html`<ag-status-indicator state="up" label="Playing"></ag-status-indicator>`;
        }
        if (this.diffusion === 'paused') {
            return html`<ag-status-indicator state="down" label="Paused"></ag-status-indicator>`;
        }
        return nothing;
    }

    /** Render the connected/offline HQPlayer card with optional DSP panel. */
    _renderCard() {
        const local         = !!this._connection.local;
        const available     = this._connection.available;
        const naaAvailable  = this._connection.naa_available;
        // The box's own HQPlayer as its package installs it plays to nothing: it
        // takes a play and nothing is heard, and the core refuses one (2026-11-30).
        const noOutput      = local && this._connection.no_output === true;
        // This box's own HQPlayer plays straight to the DAC: no NAA to wait for —
        // once it has a DAC to play to.
        const fullyConnected = available && (local ? !noOutput : naaAvailable);
        // Switched off, this box's own gives the rate it plays to nothing at (384 kHz on
        // Embedded 6.3.2), which no DAC gets: not shown.
        const rate = local && !this._connection.use_as_output ? null : this._status?.active_rate;

        return html`
            <div class="lib-hqp-card ${fullyConnected ? 'connected' : ''}">
                <div class="lib-hqp-card-hd">
                    <div class="lib-hqp-ic">
                        <img src="./pics/hqplayer.webp" alt="HQPlayer" width="24" height="24" />
                    </div>
                    <div class="lib-hqp-col">
                        <div class="lib-hqp-name">${this._cardName()}</div>
                        <div class="lib-hqp-desc">
                            ${local ? 'This box' : `${this._connection.host}:${this._connection.port}`}
                            ${this._status?.active_mode ? ` · ${this._status.active_mode}` : ''}
                            ${rate ? ` · ${this._formatRate(rate)}` : ''}
                        </div>
                    </div>
                    ${this._applying || this._switching
                        ? html`<ag-status-indicator state="pending" label="Applying…"></ag-status-indicator>`
                        : fullyConnected
                            ? this._renderDiffusion()
                            : available
                                ? html`<ag-status-indicator state="warning"
                                       label=${noOutput ? 'No output' : 'NAA offline'}></ag-status-indicator>`
                                : html`<ag-status-indicator state="warning" label="Unreachable"></ag-status-indicator>`
                    }
                </div>

                <!--
                  Also shown while the setting is ON but HQPlayer is unreachable,
                  otherwise the user is trapped: the setting lives server-side and
                  keeps routing every play to an HQPlayer that cannot answer, while
                  the only control able to turn it off is hidden. Nothing else
                  turns it off on their behalf — a view must not mutate shared
                  state, see the note above _toggleDsp.
                  Still hidden when OFF and unreachable: nothing to act on. Always
                  there for this box's own: the core switches it whether it answers or not.
                -->
                ${this._connection.pairing_ok === false ? html`
                    <div class="lib-hqp-pairing" role="status">
                        This box runs <strong>NAA ${this._connection.naa_version}</strong>,
                        which does not work with <strong>HQPlayer ${this._connection.major}.x</strong>.
                        Install the matching line from <strong>Audio Software</strong> —
                        Audiogravity now offers it there. Until then HQPlayer cannot be
                        used as the output.
                    </div>
                ` : nothing}

                ${noOutput ? html`
                    <div class="lib-hqp-no-output" role="status">
                        <strong>${this._cardName()}</strong> has no output yet, so it plays
                        nothing. Open <strong>Config</strong>, click <strong>EDIT CONFIG</strong>
                        on its tile and pick the <strong>Audio output</strong> your DAC is
                        connected to.
                    </div>
                ` : nothing}

                ${local || fullyConnected || this._useAsOutput ? html`
                    <div class="lib-hqp-output-toggle">
                        <span class="lib-hqp-output-label">Use as output</span>
                        <ag-switch .checked=${this._useAsOutput} ?disabled=${this._switching}
                                   label="Use as output" @ag-change=${this._toggleOutput}></ag-switch>
                    </div>
                ` : nothing}
                ${local ? this._renderLocalNote() : nothing}

                ${available ? this._renderVolume() : nothing}

                <!-- DSP alone: which HQPlayer — forgetting it, the page of this box's own —
                     is Manage's (ag-hqplayer-connection). -->
                ${available ? html`
                    <div class="lib-hqp-actions">
                        <button class="action-btn compact" @click=${this._toggleDsp}>
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">${iconSliders}</svg>
                            DSP
                            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                                 class="lib-hqp-chevron ${this._dspExpanded ? 'open' : ''}">${iconChevronDown}</svg>
                        </button>
                    </div>
                ` : nothing}

                ${this._dspExpanded && available ? this._renderDsp() : nothing}
            </div>
        `;
    }

    /**
     * What "Use as output" does for this box's own HQPlayer, under its switch: where the
     * music plays, what is not heard, and the instance the card returns to.
     *
     * As the core last said, not as the switch was just put: it changes with the output.
     * @returns {import('lit').TemplateResult}
     */
    _renderLocalNote() {
        const { use_as_output: on, mpd_stopped: mpdStopped,
                configured_host: host, configured_port: port } = this._connection;
        const elsewhere = mpdStopped
            ? "MPD is stopped, so nothing plays on this box's DAC: start MPD in Services, or turn this back on."
            : "The music plays on this box's DAC, or on the network speaker you chose.";
        return html`
            <p class="lib-hqp-note">
                ${on
                    ? 'HQPlayer is running on this box: the music plays through it.'
                    : `HQPlayer keeps running without sound: nothing sent to it is heard, Roon included. ${elsewhere}`}
                ${host
                    ? `When HQPlayer stops here, the card returns to the one at ${host}:${port}, with its own output setting.`
                    : ''}
            </p>
        `;
    }

    /**
     * Render HQPlayer's volume, on the card's face.
     *
     * In dB, as HQPlayer shows it, over the range the core gives with the status
     * — the one set in HQPlayer, or −60 to 0 when HQPlayer has not said one: the
     * core decides, the card uses it as given. A dash when the volume is not
     * known — it read 0.0 dB, the loudest setting there is. No slider when
     * HQPlayer's volume is fixed in its settings: it refuses every change then
     * (measured on HQPlayer Embedded 6.2.6, 2026-10-18).
     */
    _renderVolume() {
        const status = this._status;
        const db = this._volumeDrag ?? status?.volume_db;
        const known = typeof db === 'number' && Number.isFinite(db);
        const fixed = !!status?.volume_fixed;
        const min = status?.volume_min_db;
        const max = status?.volume_max_db;
        const ranged = Number.isFinite(min) && Number.isFinite(max);
        const shown = known ? `${db.toFixed(1)} dB` : '—';
        return html`
            <div class="lib-hqp-volume" data-field="volume">
                <div class="lib-hqp-volume-hd">
                    <span class="lib-hqp-output-label">Volume</span>
                    <span class="lib-hqp-vol-val">${shown}</span>
                </div>
                ${known && !fixed && ranged ? html`
                    <input class="lib-hqp-slider" type="range"
                           min=${min} max=${max} step="0.1"
                           .value=${db.toFixed(1)}
                           aria-label="HQPlayer volume"
                           aria-valuetext=${shown}
                           ?disabled=${this._switching}
                           @input=${this._dragVolume}
                           @pointerup=${this._endDrag}
                           @pointercancel=${this._endDrag}
                           @change=${this._setVolume}
                    />
                ` : nothing}
                ${fixed ? html`
                    <span class="lib-hqp-volume-note">Fixed in HQPlayer's settings</span>
                ` : nothing}
            </div>
        `;
    }

    /** Render the DSP controls panel (filter, shaper, mode dropdowns). */
    _renderDsp() {
        const filterIdx = this._filters.find(f => f.name === this._status?.active_filter)?.value;
        const shaperIdx = this._shapers.find(s => s.name === this._status?.active_shaper)?.value;
        const modeIdx   = this._modes.find(m => m.name === this._status?.active_mode)?.value;

        return html`
            <div class="lib-hqp-dsp">
                <div class="lib-hqp-field" data-field="filter">
                    <label class="lib-hqp-label">Filter</label>
                    <select class="lib-hqp-select"
                            .value=${String(filterIdx ?? '')}
                            ?disabled=${this._switching}
                            @change=${this._setFilter}>
                        ${this._filters.map(f => html`
                            <option value=${f.value} ?selected=${f.value === filterIdx}>${f.name}</option>
                        `)}
                    </select>
                </div>
                <div class="lib-hqp-field" data-field="shaper">
                    <label class="lib-hqp-label">Shaper</label>
                    <select class="lib-hqp-select"
                            .value=${String(shaperIdx ?? '')}
                            ?disabled=${this._switching}
                            @change=${this._setShaper}>
                        ${this._shapers.map(s => html`
                            <option value=${s.value} ?selected=${s.value === shaperIdx}>${s.name}</option>
                        `)}
                    </select>
                </div>
                <div class="lib-hqp-field" data-field="mode">
                    <label class="lib-hqp-label">Mode</label>
                    <select class="lib-hqp-select"
                            .value=${String(modeIdx ?? '')}
                            ?disabled=${this._switching}
                            @change=${this._setMode}>
                        ${this._modes.map(m => html`
                            <option value=${m.value} ?selected=${m.value === modeIdx}>${m.name}</option>
                        `)}
                    </select>
                </div>
                ${this._connection?.local ? nothing : html`
                    <!-- It drops the settings Audiogravity keeps, which belong to the
                         HQPlayer chosen in the card — none are kept for this box's own. -->
                    <div class="lib-hqp-reset">
                        <button class="action-btn compact secondary" @click=${this._resetDsp}>
                            Reset to HQPlayer defaults
                        </button>
                    </div>
                `}
            </div>
        `;
    }

    /**
     * Format a sample rate for display.
     * @param {number} rate - Sample rate in Hz (e.g. 5644800).
     * @returns {string} Formatted string (e.g. "DSD128" or "192 kHz").
     */
    _formatRate(rate) {
        if (rate >= 2822400) {
            const dsdMultiplier = Math.round(rate / 44100);
            return `DSD${dsdMultiplier}`;
        }
        return `${(rate / 1000).toFixed(0)} kHz`;
    }
}

customElements.define('ag-hqplayer-output', AgHqplayerOutput);

export { AgHqplayerOutput };
