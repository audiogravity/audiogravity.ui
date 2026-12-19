/**
 * @module NetworkSpeakerCard
 * @description What the Audio Output cards share beyond their rows: the UPnP
 * renderers' card, the Google Cast speakers' and the AirPlay speakers' — loading the
 * outputs, searching the network, the selected speaker's state and volume, removing a
 * speaker, and keeping each other right when one changes the output.
 *
 * A base class, not a component: each card extends it, names its kind of speaker in
 * static fields, and keeps what is its own — selecting (the requests differ), and its
 * rows (see network-speaker-rows.js). Taken out of ag-upnp-renderer-card.js as it
 * was when the Cast card arrived, so that the second card would not copy it.
 *
 * Static fields a card sets:
 * - `outputType` — its `type` in GET /player/outputs (`upnp_renderer`, `cast_renderer`,
 *   `airplay_renderer`)
 * - `routePrefix` — its core routes (`/upnp-renderer`, `/cast-renderer`, `/airplay-renderer`)
 * - `idField` — the field naming a speaker (`udn`, `id`)
 * - `removeTitle` — the removal dialog's title
 * - `discoverTimeout` — seconds the search lasts
 * - `subscribeStatus` — subscribes to its kind's status event (library-store.js)
 */

import { LitElement } from 'lit';
import { apiGet, apiPut, apiDelete } from '../../api.js';
import { SwipeToDismissController } from '../../core/SwipeToDismissController.js';
import { confirmRemoval } from '../../ui-helpers.js';
import { AUDIO_OUTPUT_CHANGED, announceOutputChange } from './network-speaker-rows.js';

export class NetworkSpeakerCard extends LitElement {

    static properties = {
        _mpdOutputs: { state: true },  // List<MpdOutput> from GET /player/outputs (type=mpd_output)
        _known:      { state: true },  // the card's speakers from GET /player/outputs (its outputType)
        _status:     { state: true },  // RendererStatus of the selected speaker (SSE)
        _volume:     { state: true },  // optimistic volume for a responsive slider
        _loading:    { state: true },
        _loaded:     { state: true },  // a first load has ended: later ones keep the rows shown
        _scanning:   { state: true },
        _discovered: { state: true },  // what the last search found | null
        _switching:  { state: true },  // id being switched to
    };

    /** @override Light DOM — inherits global CSS. */
    createRenderRoot() { return this; }

    constructor() {
        super();
        this._mpdOutputs = [];
        this._known      = [];
        this._status     = null;
        this._volume     = null;
        this._loading    = true;
        this._loaded     = false;
        this._scanning   = false;
        this._discovered = null;
        this._switching  = null;
        this._swipe = new SwipeToDismissController(this, {
            onCommit: (id) => this._onSwipeRemove(id),
        });
    }

    connectedCallback() {
        super.connectedCallback();
        this._load();
        this._unsubscribeStatus = this.constructor.subscribeStatus(this._onStatusEvent.bind(this));
        // Reload when SSE reconnects — the core publishes the speaker's status right
        // after startup/reconnect, before the SSE stream is back, so it is missed.
        this._onConnectionStatus = ({ connected }) => { if (connected) this._load(); };
        window.EventEmitter?.on('connection-status', this._onConnectionStatus);
        // Another card changed the output: this card's active mark moves. Its own
        // announcement is skipped — it has just reloaded — never another card's.
        this._onOutputChanged = (e) => { if (e.detail?.sender !== this) this._load(); };
        window.addEventListener(AUDIO_OUTPUT_CHANGED, this._onOutputChanged);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._unsubscribeStatus?.();
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, this._onOutputChanged);
        if (this._onConnectionStatus) window.EventEmitter?.off('connection-status', this._onConnectionStatus);
        this._onConnectionStatus = null;
    }

    /** Id of the card's selected speaker, or null when none of its speakers is selected. */
    get _activeId() {
        return this._known.find(s => s.active)?.[this.constructor.idField] ?? null;
    }

    /** Tell every card the output changed — this one included, which skips it. */
    _announceChange() {
        announceOutputChange(this);
    }

    /** Load the box's outputs, the card's speakers, and the selected speaker's state. */
    async _load() {
        const { outputType, routePrefix } = this.constructor;
        this._loading = true;
        try {
            const outputs = await apiGet('/player/outputs') ?? [];
            this._mpdOutputs = outputs.filter(o => o.type === 'mpd_output');
            this._known      = outputs.filter(o => o.type === outputType);
            const id = this._activeId;
            if (id) {
                try {
                    this._status = await apiGet(`${routePrefix}/${id}/status`);
                    this._volume = this._status?.volume ?? null;
                } catch (_) { /* will arrive via SSE */ }
            } else {
                // None of its speakers is selected: what was shown of one is stale.
                this._status = null;
                this._volume = null;
            }
        } catch (e) {
            console.warn(`[${outputType}] Load failed:`, e.message);
            this._mpdOutputs = [];
            this._known      = [];
        } finally {
            this._loading = false;
            this._loaded  = true;
        }
    }

    /** Search the network for the card's kind of speaker. */
    async _scan() {
        const { outputType, routePrefix, discoverTimeout } = this.constructor;
        this._scanning   = true;
        this._discovered = null;
        try {
            this._discovered = await apiGet(`${routePrefix}/discover?timeout=${discoverTimeout}`);
        } catch (e) {
            console.warn(`[${outputType}] Discovery failed:`, e.message);
            this._discovered = [];
        }
        this._scanning = false;
    }

    /**
     * A swipe on a speaker's row asks before removing it: carried a little too far,
     * meaning to scroll, it used to be enough to drop one from the list. Named as
     * the row names it, which falls back to its id.
     * @param {string} id - The swiped speaker's id.
     */
    async _onSwipeRemove(id) {
        const { idField, removeTitle } = this.constructor;
        const speaker = this._known.find(s => s[idField] === id);
        if (!speaker) return;
        if (!await confirmRemoval(removeTitle, speaker.friendly_name || id, 'Audio Output')) return;
        await this._remove(id);
    }

    /**
     * Forget a speaker. Optimistic: gone from the list at once; re-fetched on error.
     * @param {string} id
     */
    async _remove(id) {
        const { idField, routePrefix, outputType } = this.constructor;
        this._known = this._known.filter(s => s[idField] !== id);
        try {
            await apiDelete(`${routePrefix}/${id}`);
        } catch (e) {
            console.warn(`[${outputType}] Remove failed:`, e.message);
            await this._load();
        }
    }

    /**
     * The card's status event: its selected speaker's state.
     *
     * The speaker it names becomes the selected one when connected — chosen from
     * another phone, say — and the others lose the mark. A speaker the card does
     * not list yet, or none named (deselected), reloads the list.
     * @param {object} data - RendererStatus, `renderer_udn` naming the speaker.
     */
    _onStatusEvent(data) {
        if (!data) return;
        const { idField } = this.constructor;
        this._status = data;
        if (data.volume !== null && data.volume !== undefined) {
            this._volume = data.volume;
        }
        const id = data.renderer_udn;
        if (id === undefined) return;
        // Not listed yet (the event came before _load() ended), or no speaker named:
        // reread rather than drop the update.
        if (!id || !this._known.some(s => s[idField] === id)) {
            this._load();
            return;
        }
        const isNowActive = !!data.connected;
        this._known = this._known.map(s => ({
            ...s,
            active:    s[idField] === id ? isNowActive : (isNowActive ? false : s.active),
            reachable: s[idField] === id ? !!(data.reachable ?? s.reachable) : s.reachable,
        }));
    }

    /**
     * Send the music back to the box: deselect this speaker, through its own route.
     *
     * The box plays again on the output it had: selecting a speaker leaves MPD's
     * outputs as they are. Disconnect used to enable the FIRST of MPD's outputs
     * (PUT /player/mpd-output) — the box's only one when it was written, but a box set
     * up by AG has one per connector, enabled one at a time, and the music came back on
     * the first, not on the one in use (read in the code, 2026-12-19: build_mpd,
     * enable_mpd_output).
     * @param {string} id - The selected speaker.
     */
    async _disconnect(id) {
        const { routePrefix, outputType } = this.constructor;
        this._switching = 'disconnect';
        try {
            await apiDelete(`${routePrefix}/${id}/connection`);
            await this._load();
            this._announceChange();
        } catch (e) {
            console.warn(`[${outputType}] Disconnect failed:`, e.message);
        } finally {
            this._switching = null;
        }
    }

    /** The volume slider: the selected speaker's own volume. */
    async _onVolumeChange(e) {
        const { routePrefix, outputType } = this.constructor;
        const volume = e.detail.volume;
        const id = this._activeId;
        this._volume = volume;
        try {
            if (id) await apiPut(`${routePrefix}/${id}/volume`, { volume });
        } catch (err) {
            console.warn(`[${outputType}] Volume failed:`, err.message);
        }
    }
}
