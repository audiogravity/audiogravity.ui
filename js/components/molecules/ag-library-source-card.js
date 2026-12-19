/**
 * @module AgLibrarySourceCard
 * @description Source card molecule for the library source switcher.
 * Renders a single audio source card (MPD, Roon, Qobuz, UPnP…).
 * For Roon sources, toggles an inline zone picker and fetches zones autonomously.
 * When no zone comes back, ag-roon-status takes that place: "No zones available"
 * was a dead end, and the reason is always something the owner can act on.
 *
 * @element ag-library-source-card
 *
 * @attr {object}  .node    - Source descriptor: { id, name, status, kind, running }.
 *                            `kind` decides what a tap does: a catalogue opens, an
 *                            input does not (it hides its source behind it, so there
 *                            is nothing to browse on this side). `running: false` on
 *                            an input reads "Off": its software is stopped.
 * @attr {boolean} active   - Whether this source is currently active
 * @attr {boolean} locked   - A Pro source on a Starter box: the card shows the Pro padlock
 *                            instead of its state, wears the Pro tint, and a tap opens
 *                            the licence panel.
 * @attr {string}  zone-id  - Currently active zone ID (used to display zone name when active)
 *
 * @fires source-select - Bubbles. detail: { sourceId: string, zoneId: string }
 */
import { LitElement, html, nothing } from 'lit';
import { getRoonZones } from '../../library-store.js';
import { ROON_IDS, SOURCE_ICONS } from '../library-constants.js';
import { iconChevronDown, iconOutput, iconCheck } from '../../ag-icons.js';
import { openLicensePanel } from '../../license-tiers.js';
import '../atoms/ag-pro-lock.js';
import '../atoms/ag-status-indicator.js';
import './ag-roon-status.js';

export class AgLibrarySourceCard extends LitElement {
    static properties = {
        node:            { type: Object },
        active:          { type: Boolean },
        locked:          { type: Boolean },
        zoneId:          { type: String, attribute: 'zone-id' },
        zoneDisplayName: { type: String, attribute: 'zone-display-name' },
        _expanded:       { state: true },
        _roonZones:      { state: true },
        _zonesLoading:   { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.node            = null;
        this.active          = false;
        this.locked          = false;
        this.zoneId          = '';
        this.zoneDisplayName = '';
        this._expanded       = false;
        this._roonZones      = [];
        this._zonesLoading   = false;
    }

    _isRoon() {
        return this.node && ROON_IDS.has(this.node.id);
    }

    /** @returns {boolean} Whether this card is an input rather than a catalogue. */
    _isInput() {
        return this.node?.kind === 'input';
    }

    async _toggleExpand() {
        if (this.locked) {
            openLicensePanel();
            return;
        }
        if (this._isInput()) {
            // An input has nothing to browse: what a phone pushes over AirPlay is
            // played by a source AG cannot see, on the far side of the door. So
            // there is no catalogue to open — while it plays, showing the player
            // is the only thing left to do with it, and at rest, nothing.
            if (this.node.status === 'active') {
                window.dispatchEvent(new CustomEvent('np-expand', {
                    detail: { source_id: this.node.id, item: null },
                }));
            }
            return;
        }
        if (!this._isRoon()) {
            this._emit('');
            return;
        }
        this._expanded = !this._expanded;
        if (this._expanded && this._roonZones.length === 0) {
            this._zonesLoading = true;
            try {
                this._roonZones = await getRoonZones();
            } catch (_) {
                this._roonZones = [];
            } finally {
                this._zonesLoading = false;
            }
        }
    }

    /**
     * Re-fetch the zones after the status panel reports a live session.
     *
     * The card asks for zones when it is expanded, which is usually before Roon
     * has authorized anything — so it caches an empty list for a minute. Without
     * this, the panel would say "Connected — 2 zones" above a list still showing
     * none, and collapsing and reopening would hit the same cached emptiness.
     *
     * Without "Loading zones…": shown in the panel's place, it took the panel off the
     * page, and the panel, put back once the zones came, said "connected" again. With
     * Roon connected and no zone, the card read the zones without pause for as long as
     * it stayed unfolded (read in the code, 2026-12-19).
     *
     * @returns {Promise<void>}
     */
    async _reloadZones() {
        try {
            this._roonZones = await getRoonZones({ force: true });
        } catch (_) {
            this._roonZones = [];
        }
    }

    _selectZone(e, zone) {
        e.stopPropagation();
        this._expanded = false;
        this._emit(zone.zone_id, zone.display_name || '');
    }

    _emit(zoneId, zoneDisplayName = '') {
        this.dispatchEvent(new CustomEvent('source-select', {
            detail: { sourceId: this.node.id, zoneId, zoneDisplayName },
            bubbles: true,
        }));
    }

    render() {
        const { node, active, zoneId, zoneDisplayName } = this;
        if (!node) return nothing;

        const icon     = SOURCE_ICONS[node.id] ?? SOURCE_ICONS.default;
        // The core's name, not ours. It used to be the other way round — a local
        // table won over the backend and only mattered for one entry, where the
        // core answered "MPD" for the music on the box. The core names the source
        // now, so overriding it here could only reintroduce a disagreement.
        const name     = node.name;
        // Source cards carry no subtitle — the label ('Local Library', 'Qobuz'…)
        // is self-explanatory and every source stays visually consistent.
        const desc     = null;
        const isRoon   = this._isRoon() && !this.locked;
        const expanded = isRoon && this._expanded;
        // An input whose software is stopped is not waiting: a phone does not see
        // the box at all. It says so twice — an empty ring with "Off", and its icon
        // and name faded. One not installed never reaches this card (the core leaves
        // it out); running unknown stays "Idle".
        const off      = this._isInput() && node.status !== 'active' && node.running === false;
        const stCls    = node.status === 'active' ? 'up' : off ? 'off' : 'down';
        const stLbl    = node.status === 'active' ? 'Active' : off ? 'Off' : 'Idle';

        // For Roon active source, prefer the backend-provided display name.
        // Fall back to the picker's cached zones, then to the source name so the
        // description row never disappears during the async zones-load window.
        const displayDesc = active && isRoon
            ? (zoneDisplayName
                || this._roonZones.find(z => z.zone_id === zoneId)?.display_name
                || name)
            : desc;

        // An idle input answers no tap, so it must not offer one.
        const inert = this._isInput() && node.status !== 'active';

        return html`
            <div class="lib-src-card ${active ? 'active' : ''} ${expanded ? 'expanded' : ''} ${this.locked ? 'lib-src-card--locked' : ''}">
                <div class="lib-src-card-hd ${inert ? 'inert' : ''} ${off ? 'off' : ''}"
                    @click=${() => this._toggleExpand()}>
                    <div class="lib-src-ic">${icon}</div>
                    <div class="lib-src-col">
                        <span class="lib-src-name">${name}</span>
                        ${displayDesc ? html`<span class="lib-src-desc">${displayDesc}</span>` : nothing}
                    </div>
                    ${this.locked
                        ? html`<ag-pro-lock></ag-pro-lock>`
                        : html`<ag-status-indicator state="${stCls}" label="${stLbl}"></ag-status-indicator>`}
                    ${isRoon ? html`
                        <svg class="lib-src-chevron ${expanded ? 'open' : ''}"
                            viewBox="0 0 24 24" width="14" height="14"
                            fill="none" stroke="currentColor" stroke-width="2"
                            stroke-linecap="round">
                            ${iconChevronDown}
                        </svg>
                    ` : nothing}
                </div>

                ${expanded ? html`
                    <div class="lib-src-zones">
                        ${this._zonesLoading
                            ? html`<div class="lib-src-zone-row loading">Loading zones…</div>`
                            : this._roonZones.length === 0
                                ? html`<ag-roon-status
                                        @roon-connected=${() => this._reloadZones()}
                                    ></ag-roon-status>`
                                : this._roonZones.map(zone => html`
                                    <div
                                        class="lib-src-zone-row ${zone.zone_id === zoneId ? 'active' : ''}"
                                        @click=${(e) => this._selectZone(e, zone)}
                                    >
                                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                                            stroke="currentColor" stroke-width="1.5">
                                            ${iconOutput}
                                        </svg>
                                        <span class="lib-src-zone-name">${zone.display_name}</span>
                                        <span class="lib-src-zone-state">${zone.state ?? ''}</span>
                                        ${zone.zone_id === zoneId
                                            ? html`<svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                                                stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                                                ${iconCheck}
                                              </svg>`
                                            : nothing
                                        }
                                    </div>
                                `)
                        }
                    </div>
                ` : nothing}
            </div>
        `;
    }
}

customElements.define('ag-library-source-card', AgLibrarySourceCard);
