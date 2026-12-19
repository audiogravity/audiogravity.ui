/**
 * @module AgRoonZoneList
 * @description The zones of Roon, to choose the one the library goes through and the
 * player shows: Roon's outputs, listed in the Outputs tab while Roon is the source.
 *
 * They unfolded under the Roon card of the Sources tab, which mixed choosing what to
 * hear with choosing where to hear it; tapping Roon there now selects it straight away.
 *
 * The zones are read through the store (GET /library/roon-zones), on mount and each
 * time the list comes back on screen: a zone started or stopped in Roon changes on its
 * own. When none comes back, ag-roon-status takes their place — "No zones available"
 * was a dead end, and the reason is always something the owner can act on.
 *
 * @element ag-roon-zone-list
 *
 * Each zone says what Roon does there in the library's words, one only while something
 * happens (zoneStateWord): Playing, Paused, Loading…; nothing when stopped. They were
 * Roon's own, raw — a stopped zone said STOPPED, an unknown one UNKNOWN. Playing is
 * green, as wherever the sound goes (chain line, connector badge, speaker rows); Paused
 * and Loading… stay grey.
 *
 * @attr {string}  zone-id - The zone chosen: the one the player shows. It carries the
 *   check mark, and tapping it again does nothing.
 * @attr {boolean} visible - Whether the list is on screen. Becoming visible reads the
 *   zones again, past the store's cache.
 *
 * @fires zone-select - Bubbles. detail: { zoneId: string, zoneDisplayName: string }
 *
 * @dependency ag-roon-status - What stands where no zone comes back
 */
import { LitElement, html, nothing } from 'lit';
import { getRoonZones } from '../../library-store.js';
import { iconOutput, iconCheck } from '../../ag-icons.js';
import './ag-roon-status.js';

/**
 * Roon's states of a zone, in the library's words. A state not listed says nothing:
 * stopped — the check mark says which zone is chosen — and any Roon may add later,
 * which was shown raw.
 * @type {Readonly<Record<string, string>>}
 */
const ZONE_WORDS = Object.freeze({ playing: 'Playing', paused: 'Paused', loading: 'Loading…' });

/**
 * The word a Roon zone's row says.
 *
 * @param {?string} state - The zone's `state`, as GET /library/roon-zones gives it: Roon's
 *   own (playing, paused, loading, stopped), or "unknown".
 * @returns {string} The word; '' when there is nothing to say.
 */
export function zoneStateWord(state) {
    return ZONE_WORDS[String(state ?? '').toLowerCase()] ?? '';
}

export class AgRoonZoneList extends LitElement {
    static properties = {
        zoneId:   { type: String, attribute: 'zone-id' },
        visible:  { type: Boolean },
        _zones:   { state: true },
        _loaded:  { state: true },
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
    }

    connectedCallback() {
        super.connectedCallback();
        this.load();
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
        try {
            const zones = await getRoonZones({ force });
            this._zones = Array.isArray(zones) ? zones : [];
        } catch (_) {
            this._zones = [];
        } finally {
            this._loaded = true;
        }
    }

    /**
     * Choose a zone. The chosen one is already the player's: nothing to tell.
     *
     * @param {{zone_id: string, display_name?: string}} zone - The zone tapped.
     * @returns {void}
     */
    _select(zone) {
        if (zone.zone_id === this.zoneId) return;
        this.dispatchEvent(new CustomEvent('zone-select', {
            detail: { zoneId: zone.zone_id, zoneDisplayName: zone.display_name || '' },
            bubbles: true,
        }));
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
        return html`
            <div class="lib-zone-list">
                ${this._zones.map(zone => {
                    const chosen = zone.zone_id === this.zoneId;
                    const playing = String(zone.state ?? '').toLowerCase() === 'playing';
                    return html`
                        <button type="button" class="lib-zone-row plain-btn ${chosen ? 'active' : ''}"
                            aria-current=${chosen ? 'true' : nothing}
                            @click=${() => this._select(zone)}>
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                                stroke="currentColor" stroke-width="1.5">
                                ${iconOutput}
                            </svg>
                            <span class="lib-zone-name">${zone.display_name}</span>
                            <span class="lib-zone-state ${playing ? 'playing' : ''}">${zoneStateWord(zone.state)}</span>
                            ${chosen
                                ? html`<svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                                    stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                                    ${iconCheck}
                                  </svg>`
                                : nothing}
                        </button>
                    `;
                })}
            </div>
        `;
    }
}

customElements.define('ag-roon-zone-list', AgRoonZoneList);
