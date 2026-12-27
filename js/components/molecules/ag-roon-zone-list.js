/**
 * @module AgRoonZoneList
 * @description The zones of Roon, to choose the one the library goes through and the
 * player shows: Roon's outputs, listed in the Outputs tab while Roon is the source.
 *
 * They unfolded under the Roon card of the Sources tab, which mixed choosing what to
 * hear with choosing where to hear it; tapping Roon there now selects it straight away.
 *
 * The zones are read through the store (GET /library/roon-zones), on mount and each
 * time the list comes back on screen. Between the two, the box sends them each time one
 * changes in Roon: read only as the tab opened, a zone started since said "Paused" for as
 * long as it stayed open, under a line that said "Playing". When none comes back,
 * ag-roon-status takes their place — "No zones available" was a dead end, and the reason
 * is always something the owner can act on.
 *
 * Tapping a zone chooses it and moves nothing: the music of another goes on where it is.
 * "Move here", a button of its own as in Roon's app, brings that music to the zone it stands
 * on (zoneToMove says which), and the player with it.
 *
 * @element ag-roon-zone-list
 *
 * Each zone says what Roon does there in the library's words, one only while something
 * happens (zoneStateWord): Playing, Paused, Loading…; nothing when stopped. They were
 * Roon's own, raw — a stopped zone said STOPPED, an unknown one UNKNOWN. Playing is
 * green, as wherever the sound goes (chain line, connector badge, speaker rows); Paused
 * and Loading… stay grey.
 *
 * @attr {string}  zone-id - The zone chosen, on this screen or on another, which carries
 *   the check mark. Tapped again it is chosen again: the player shows it until music starts
 *   on this box, and that tap brings the player back to it.
 * @attr {boolean} visible - Whether the list is on screen. Becoming visible reads the
 *   zones again, past the store's cache; hidden, it leaves what the box sends.
 *
 * @fires zone-select - Bubbles. detail: { zoneId: string, zoneDisplayName: string }
 *
 * @dependency ag-roon-status - What stands where no zone comes back
 */
import { LitElement, html, nothing } from 'lit';
import { failureReason, moveRoonMusic } from '../../library-api.js';
import { getRoonZones, subscribeRoonZones } from '../../library-store.js';
import { showConfirm, showToast } from '../../ui-helpers.js';
import { iconOutput, iconCheck } from '../../ag-icons.js';
import './ag-roon-status.js';

/**
 * Roon's states of a zone, in the library's words. A state not listed says nothing:
 * stopped — the check mark says which zone is chosen — and any Roon may add later,
 * which was shown raw.
 * @type {Readonly<Record<string, string>>}
 */
const ZONE_WORDS = Object.freeze({ playing: 'Playing', paused: 'Paused', loading: 'Loading…' });

/** Roon's states of a zone that music goes through, or is about to. */
const SOUNDING = Object.freeze(['playing', 'loading']);

/**
 * What Roon does in a zone.
 *
 * @param {?{state?: string}} zone - As GET /library/roon-zones gives it.
 * @returns {string} Roon's own word, in lower case; '' for no zone, or no state.
 */
const stateOf = (zone) => String(zone?.state ?? '').toLowerCase();

/**
 * The zone whose music "Move here" moves: the one that is heard.
 *
 * The one chosen while it plays, else the only one that does. With nothing playing, the
 * one chosen if it is paused: its music is the one the player shows.
 *
 * @param {Array<{zone_id: string, state?: string}>} zones - Every zone of Roon.
 * @param {string} chosenId - The zone chosen, '' for none.
 * @returns {?object} The zone; null when there is no music to move, or when several zones
 *   play, none of them chosen: a button could not say which it moves.
 */
export function zoneToMove(zones, chosenId) {
    const chosen = zones.find((zone) => zone.zone_id === chosenId);
    const sounding = zones.filter((zone) => SOUNDING.includes(stateOf(zone)));
    if (sounding.includes(chosen)) return chosen;
    if (sounding.length > 0) return sounding.length === 1 ? sounding[0] : null;
    return stateOf(chosen) === 'paused' ? chosen : null;
}

/**
 * The word a Roon zone's row says.
 *
 * @param {?string} state - The zone's `state`, as GET /library/roon-zones gives it: Roon's
 *   own (playing, paused, loading, stopped), or "unknown".
 * @returns {string} The word; '' when there is nothing to say.
 */
export function zoneStateWord(state) {
    return ZONE_WORDS[stateOf({ state })] ?? '';
}

export class AgRoonZoneList extends LitElement {
    static properties = {
        zoneId:   { type: String, attribute: 'zone-id' },
        visible:  { type: Boolean },
        _zones:   { state: true },
        _loaded:  { state: true },
        _move:    { state: true },
    };

    /** @override Light DOM — inherits the library's styles. */
    createRenderRoot() { return this; }

    constructor() {
        super();
        this.zoneId   = '';
        this.visible  = false;
        /** @type {Array<{zone_id: string, display_name?: string, state?: string}>} */
        this._zones   = [];
        /** Whether the zones have been read once, well or not: only then is "none" known. */
        this._loaded  = false;
        /**
         * The move under way: the zone the music leaves, and the id of the one it goes to
         * once Roon is asked — '' while the listener is.
         * @type {?{from: object, to: string}}
         */
        this._move    = null;
        this._unsubscribe = null;
    }

    connectedCallback() {
        super.connectedCallback();
        // Not while hidden: with no zone left, the status panel would be mounted, and have
        // the box look for Roon, for nobody.
        this._unsubscribe = subscribeRoonZones(({ zones }) => {
            if (this.visible) this._show(zones);
        });
        this.load();
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._unsubscribe?.();
        this._unsubscribe = null;
    }

    /**
     * Read the zones again when the list comes back on screen.
     *
     * @param {Map<string, unknown>} changed - Lit's changed-properties map.
     * @returns {void}
     */
    updated(changed) {
        // A change from hidden to shown, not the first render: the mount has just read them.
        if (changed.has('visible') && this.visible && changed.get('visible') === false) {
            this.load({ force: true });
        }
    }

    /**
     * Read Roon's zones. "Loading zones…" shows only before the first answer: read
     * again, what stands on screen stays — the list, its marks moving in it, or the
     * status panel.
     *
     * @param {object} [opts]
     * @param {boolean} [opts.force=false] - Past the store's cache: after the status panel
     *   reports a live session — the zones were read before Roon authorised anything,
     *   and an empty list would stay cached for a minute — or when the list is shown.
     * @returns {Promise<void>}
     */
    async load({ force = false } = {}) {
        let zones = [];
        try {
            zones = await getRoonZones({ force });
        } catch (_) { /* none: the status panel says why */ }
        this._show(zones);
    }

    /**
     * Put these zones on screen, read or sent by the box.
     *
     * @param {?Array<{zone_id: string, display_name?: string, state?: string}>} zones
     * @returns {void}
     */
    _show(zones) {
        this._zones  = Array.isArray(zones) ? zones : [];
        this._loaded = true;
    }

    /**
     * Choose a zone, the one already chosen too: the player may show another since.
     *
     * @param {{zone_id: string, display_name?: string}} zone - The zone tapped.
     * @returns {void}
     */
    _select(zone) {
        this.dispatchEvent(new CustomEvent('zone-select', {
            detail: { zoneId: zone.zone_id, zoneDisplayName: zone.display_name || '' },
            bubbles: true,
        }));
    }

    /**
     * Move the music to a zone, then choose that zone: the check mark and the player follow
     * the music. The zone's own music, when it plays some, is not replaced unasked.
     *
     * Not when another zone or source was chosen while the music was on its way, which takes
     * Roon seconds: that is the listener's last word. On another screen, the core says so;
     * tapped here, the core may not have heard of it yet.
     *
     * @param {{zone_id: string, display_name?: string, state?: string}} zone - Where it goes.
     * @param {{zone_id: string, display_name?: string}} from - The zone it leaves.
     * @returns {Promise<void>}
     */
    async _moveHere(zone, from) {
        if (this._move) return;
        this._move = { from, to: '' };
        try {
            if (SOUNDING.includes(stateOf(zone)) && !await showConfirm(
                `Move the music to ${zone.display_name}?`,
                `${zone.display_name} is already playing: the music from ${from.display_name} will replace it.`,
                { okLabel: 'Move', cancelLabel: 'Cancel' },
            )) return;
            this._move = { from, to: zone.zone_id };
            const chosenBefore = this.zoneId;
            const { chosen } = await moveRoonMusic(from.zone_id, zone.zone_id);
            // The check mark may be on the zone already: the player says so before this answer.
            if (chosen && [chosenBefore, zone.zone_id].includes(this.zoneId)) this._select(zone);
        } catch (e) {
            console.error('[roon-zones] move failed:', e);
            showToast('error', 'Move failed', failureReason(e));
        } finally {
            this._move = null;
        }
    }

    render() {
        if (this._zones.length === 0) {
            // The status panel stays in place while the zones are read again. Replaced by
            // "Loading zones…" for each reading, it was mounted afresh after it, said
            // "connected" again, and that read the zones again: with Roon connected and no
            // zone, 1,116 requests in 6 s, the Outputs tab not even open (measured in
            // Chromium, 2026-12-19).
            return this._loaded
                ? html`<ag-roon-status @roon-connected=${() => this.load({ force: true })}></ag-roon-status>`
                : html`<div class="lib-zone-list"><div class="lib-zone-row loading">Loading zones…</div></div>`;
        }
        // While a move runs, the zone it leaves stays the one it left: the buttons keep their
        // places until it is done, whatever Roon says of the two meanwhile.
        const from = this._move?.from ?? zoneToMove(this._zones, this.zoneId);
        return html`
            <div class="lib-zone-list">${this._zones.map((zone) => this._renderZone(zone, from))}</div>
        `;
    }

    /**
     * A zone: a button that chooses it, and "Move here" beside it when there is music to move.
     *
     * @param {{zone_id: string, display_name?: string, state?: string}} zone - The zone.
     * @param {?{zone_id: string, display_name?: string}} from - The zone whose music would
     *   move (zoneToMove): its own row has no button.
     * @returns {import('lit').TemplateResult}
     */
    _renderZone(zone, from) {
        const chosen = zone.zone_id === this.zoneId;
        return html`
            <div class="lib-zone-row ${chosen ? 'active' : ''}">
                <button type="button" class="lib-zone-choose plain-btn"
                    aria-current=${chosen ? 'true' : nothing}
                    @click=${() => this._select(zone)}>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                        stroke="currentColor" stroke-width="1.5">
                        ${iconOutput}
                    </svg>
                    <span class="lib-zone-name">${zone.display_name}</span>
                    <span class="lib-zone-state ${stateOf(zone) === 'playing' ? 'playing' : ''}">${zoneStateWord(zone.state)}</span>
                    ${chosen
                        ? html`<svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                            stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                            ${iconCheck}
                          </svg>`
                        : nothing}
                </button>
                ${from && from.zone_id !== zone.zone_id ? this._renderMoveButton(zone, from) : nothing}
            </div>
        `;
    }

    /**
     * "Move here", which waits, as every other, while a move runs.
     *
     * @param {{zone_id: string, display_name?: string}} zone - The zone it stands on.
     * @param {{zone_id: string, display_name?: string}} from - The zone whose music moves.
     * @returns {import('lit').TemplateResult}
     */
    _renderMoveButton(zone, from) {
        const moving = this._move?.to === zone.zone_id;
        const word = moving ? 'Moving…' : 'Move here';
        return html`
            <button type="button" class="action-btn compact secondary lib-zone-move ${moving ? 'moving' : ''}"
                aria-label="${word}: ${from.display_name} to ${zone.display_name}"
                aria-disabled=${this._move ? 'true' : 'false'}
                @click=${() => this._moveHere(zone, from)}>${word}</button>
        `;
    }
}

customElements.define('ag-roon-zone-list', AgRoonZoneList);
