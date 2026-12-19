/**
 * @module AgLibrarySourceCard
 * @description Source card molecule for the library source switcher.
 * Renders a single audio source card (MPD, Roon, Qobuz, UPnP…). A tap selects the
 * source — Roon included: its zones are Roon's outputs, chosen in the Outputs tab
 * (ag-roon-zone-list), where they no longer unfold under this card.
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
 * @attr {boolean} sign-in  - A streaming service not signed in yet: the box lists it only
 *                            once it is. The card says "Sign in" instead of a state, and a
 *                            tap opens Manage on its account. The padlock wins on Starter.
 * @attr {string}  zone-display-name - The Roon zone the player shows: the line under an
 *                            active Roon card names it.
 *
 * @fires source-select - Bubbles. detail: { sourceId: string, zoneId: string } — `zoneId`
 *   is always '': the page takes the zone the player shows (_adoptRoonZone).
 * @fires lib-manage - Bubbles, from a card to sign in: detail { section: <the source's id> }
 *   — the page opens Manage on that account (manage-link.js).
 */
import { LitElement, html, nothing } from 'lit';
import { ROON_IDS, SOURCE_ICONS } from '../library-constants.js';
import { openLicensePanel } from '../../license-tiers.js';
import { openManage } from './manage-link.js';
import '../atoms/ag-pro-lock.js';
import '../atoms/ag-status-indicator.js';

export class AgLibrarySourceCard extends LitElement {
    static properties = {
        node:            { type: Object },
        active:          { type: Boolean },
        locked:          { type: Boolean },
        signIn:          { type: Boolean, attribute: 'sign-in' },
        zoneDisplayName: { type: String, attribute: 'zone-display-name' },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.node            = null;
        this.active          = false;
        this.locked          = false;
        this.signIn          = false;
        this.zoneDisplayName = '';
    }

    _isRoon() {
        return this.node && ROON_IDS.has(this.node.id);
    }

    /** @returns {boolean} Whether this card is an input rather than a catalogue. */
    _isInput() {
        return this.node?.kind === 'input';
    }

    /**
     * A tap: the licence panel for a locked source, Manage for a service to sign in to,
     * the player for an input that plays, nothing for one at rest, and the source
     * selected for every other.
     *
     * @returns {void}
     */
    _onTap() {
        if (this.locked) {
            openLicensePanel();
            return;
        }
        if (this.signIn) {
            // Nothing to browse until it is signed in: the account is set in Manage.
            openManage(this, this.node.id);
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
        // Roon too, without a zone: the page takes the one the player shows, and the
        // zones are chosen in the Outputs tab.
        this.dispatchEvent(new CustomEvent('source-select', {
            detail: { sourceId: this.node.id, zoneId: '', zoneDisplayName: '' },
            bubbles: true,
        }));
    }

    render() {
        const { node, active, zoneDisplayName } = this;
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
        // An input whose software is stopped is not waiting: a phone does not see
        // the box at all. It says so twice — an empty ring with "Off", and its icon
        // and name faded. One not installed never reaches this card (the core leaves
        // it out); running unknown stays "Idle".
        const off      = this._isInput() && node.status !== 'active' && node.running === false;
        const stCls    = node.status === 'active' ? 'up' : off ? 'off' : 'down';
        const stLbl    = node.status === 'active' ? 'Active' : off ? 'Off' : 'Idle';

        // The active Roon card names the zone the player shows, and the source while
        // that name is not known yet, so the line never disappears.
        const displayDesc = active && isRoon ? (zoneDisplayName || name) : desc;

        // An idle input answers no tap, so it must not offer one.
        const inert = this._isInput() && node.status !== 'active';

        return html`
            <div class="lib-src-card ${active ? 'active' : ''} ${this.locked ? 'lib-src-card--locked' : ''}">
                <div class="lib-src-card-hd ${inert ? 'inert' : ''} ${off ? 'off' : ''}"
                    @click=${() => this._onTap()}>
                    <div class="lib-src-ic">${icon}</div>
                    <div class="lib-src-col">
                        <span class="lib-src-name">${name}</span>
                        ${displayDesc ? html`<span class="lib-src-desc">${displayDesc}</span>` : nothing}
                    </div>
                    ${this.locked
                        ? html`<ag-pro-lock></ag-pro-lock>`
                        : this.signIn
                            ? html`<span class="lib-src-signin">Sign in</span>`
                            : html`<ag-status-indicator state="${stCls}" label="${stLbl}"></ag-status-indicator>`}
                </div>
            </div>
        `;
    }
}

customElements.define('ag-library-source-card', AgLibrarySourceCard);
