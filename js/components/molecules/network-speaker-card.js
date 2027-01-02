/**
 * @module NetworkSpeakerCard
 * @description What the network speaker cards share beyond their rows — the UPnP
 * renderers' card, the Google Cast speakers' and the AirPlay speakers': loading their
 * speakers, searching the network, the selected speaker's state and volume, sending the
 * music back to the box, removing a speaker, and keeping each other right when one
 * changes the output.
 *
 * Each card is shown twice in the library, as its `mode` says:
 * - `choose` (the default) — the Network speakers of the Outputs tab: a tap on a known
 *   speaker sends the music there; the selected one has Disconnect and its volume.
 *   Nothing is searched for or forgotten there.
 * - `manage` — the Network speakers of Manage: a swipe forgets a known speaker (not the
 *   selected one, which plays), and the search finds new ones — a tap on one found makes
 *   it the output, which is how the core comes to know it (PUT …/connection: there is no
 *   route that keeps a speaker without choosing it).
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

import { LitElement, nothing } from 'lit';
import { apiGet, apiPut, apiDelete } from '../../api.js';
import { SwipeToDismissController } from '../../core/SwipeToDismissController.js';
import { confirmRemoval, showToast } from '../../ui-helpers.js';
import { tellTracksLeftBehind } from '../../library-api.js';
import { searchErrorMessage } from '../utils-lit.js';
import {
    AUDIO_OUTPUT_CHANGED, announceOutputChange, activeSpeakerCard, idleSpeakerCard, inUseSpeakerCard,
    searchOutcome,
} from './network-speaker-rows.js';

/** The read of the outputs asked for and not sent yet; null when there is none. */
let outputsRead = null;

/**
 * The outputs, in one request for all the cards that ask at the same moment: the three of
 * the Outputs tab, and Manage's three once it is opened, are created together and all read
 * again when the stream connects or the output changes.
 *
 * Sent once they have all asked, never joined on its way: an answer older than its question
 * would put the mark back on the output a card has just left.
 * @returns {Promise<Array<object>|null>} GET /player/outputs.
 */
function readOutputs() {
    outputsRead ??= Promise.resolve().then(() => {
        outputsRead = null;
        return apiGet('/player/outputs');
    });
    return outputsRead;
}

export class NetworkSpeakerCard extends LitElement {

    static properties = {
        mode:        { type: String }, // 'choose' (Outputs tab) | 'manage' (Manage)
        _known:      { state: true },  // the card's speakers from GET /player/outputs (its outputType)
        _status:     { state: true },  // RendererStatus of the selected speaker (SSE)
        _volume:     { state: true },  // optimistic volume for a responsive slider
        _loaded:     { state: true },  // a first load has ended: later ones keep the rows shown
        _scanning:   { state: true },
        _discovered: { state: true },  // what the last search found | null
        _scanError:  { state: true },  // why the last search failed | null
        _switching:  { state: true },  // id being switched to
    };

    /** @override Light DOM — inherits global CSS. */
    createRenderRoot() { return this; }

    constructor() {
        super();
        this.mode        = 'choose';
        this._known      = [];
        this._status     = null;
        this._volume     = null;
        this._loaded     = false;
        this._scanning   = false;
        this._discovered = null;
        this._scanError  = null;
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

    /** @returns {boolean} Whether the card is Manage's: forgetting and searching, not choosing. */
    get _manages() {
        return this.mode === 'manage';
    }

    /**
     * A known speaker's row, as the card's mode wants it.
     *
     * In the Outputs tab: the selected one with Disconnect, its volume and what its kind
     * adds; another one selected by a tap. In Manage: the selected one shown, never
     * swiped away while it plays; another one forgotten by a swipe.
     *
     * @param {{id: string, header: object, active: boolean, reachable: boolean,
     *          onSelect: Function, actions?: object}} row
     *   ``header`` is the row's speakerHeader; ``onSelect`` selects the speaker;
     *   ``actions`` follows Disconnect in the Outputs tab (an AirPlay speaker's Pair).
     * @returns {import('lit').TemplateResult}
     */
    _speakerRow({ id, header, active, reachable, onSelect, actions }) {
        const manages = this._manages;
        if (active) {
            if (manages) return inUseSpeakerCard(header);
            return activeSpeakerCard({
                header,
                reachable,
                volume: this._volume ?? this._status?.volume ?? null,
                onVolumeChange: e => this._onVolumeChange(e),
                onDisconnect: () => this._disconnect(id),
                actions,
            });
        }
        return idleSpeakerCard({
            header, id,
            switching: this._switching === id,
            swipe:    manages ? this._swipe : null,
            onSelect: manages ? null : onSelect,
        });
    }

    /** Tell every card the output changed — this one included, which skips it. */
    _announceChange() {
        announceOutputChange(this);
    }

    /**
     * A speaker is the output now: the tracks that did not follow are told, the rows read
     * again, and the other cards told. Shared by the three cards.
     * @param {object} answer - What the selection request answered.
     * @returns {Promise<void>}
     */
    async _selected(answer) {
        tellTracksLeftBehind(answer);
        await this._load();
        this._announceChange();
    }

    /**
     * Say why a speaker was not selected, as the core words it: out of reach, an access
     * it asks for, or the music playing that could not move there (a DSD file to a
     * speaker that takes none…). The core gives each its reason, and the output that
     * played plays on. Shared by the three cards: only AirPlay's said it, the others
     * wrote it to the console alone.
     * @param {Error & {detail?: string|null}} error - What the selection request threw.
     * @param {string} name - The speaker's name, for a refusal that gives no reason.
     */
    _selectionRefused(error, name) {
        console.warn(`[${this.constructor.outputType}] Switch failed:`, error?.message);
        showToast('error', 'Not selected', error?.detail || error?.message
            || `${name} could not be selected.`);
    }

    /**
     * Read the speakers again, the rows kept on screen meanwhile (see _loaded): Manage
     * and the Outputs tab, shown again, ask it of their cards. The events above keep the
     * selected speaker current; this catches what they do not carry, such as a speaker
     * forgotten from another device (the core publishes nothing then). Nothing to tell
     * anyone of a change: the page lists no speaker, and each of the two views has all
     * its speaker cards read again when shown.
     * @returns {Promise<void>}
     */
    reload() {
        return this._load();
    }

    /** Load the card's speakers, and the selected speaker's state. */
    async _load() {
        const { outputType, routePrefix } = this.constructor;
        try {
            const outputs = await readOutputs() ?? [];
            this._known = outputs.filter(o => o.type === outputType);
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
            this._known = [];
        } finally {
            this._loaded = true;
        }
    }

    /**
     * Search the network for the card's kind of speaker. A search that fails keeps its
     * reason, apart from one that finds nothing: the fault is then on the box's side.
     */
    async _scan() {
        const { outputType, routePrefix, discoverTimeout } = this.constructor;
        this._scanning   = true;
        this._discovered = null;
        this._scanError  = null;
        try {
            this._discovered = await apiGet(`${routePrefix}/discover?timeout=${discoverTimeout}`);
        } catch (e) {
            console.warn(`[${outputType}] Discovery failed:`, e.message);
            this._scanError = searchErrorMessage(e);
        }
        this._scanning = false;
    }

    /**
     * The line under the search button when the last search lists no speaker: why it
     * failed, or that it found nothing, or nothing new. Shared by the three cards.
     * @param {number} newCount - How many of the speakers found are not known yet.
     * @param {{none: string, noNew: string}} words - The card's words, without and with
     *   speakers known already.
     * @returns {import('lit').TemplateResult|typeof nothing}
     */
    _renderSearchOutcome(newCount, { none, noNew }) {
        if (this._scanning) return nothing;
        if (this._scanError) return searchOutcome(this._scanError);
        if (this._discovered === null || newCount > 0) return nothing;
        return searchOutcome(this._known.length > 0 ? noNew : none);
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
        if (!await confirmRemoval(removeTitle, speaker.friendly_name || id, 'Network speakers')) return;
        await this._remove(id);
    }

    /**
     * Forget a speaker. Optimistic: gone from the list at once; re-fetched on error.
     * The other cards are told: the same speaker is listed in the Outputs tab, which
     * stays mounted behind Manage.
     * @param {string} id
     */
    async _remove(id) {
        const { idField, routePrefix, outputType } = this.constructor;
        this._known = this._known.filter(s => s[idField] !== id);
        try {
            await apiDelete(`${routePrefix}/${id}`);
            this._announceChange();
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
     * The box plays again on the output it had, the connector the Outputs tab marks:
     * selecting a speaker leaves MPD's outputs as they are. Disconnect used to enable
     * the FIRST of MPD's outputs — the box's only one when it was written, but a box set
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
