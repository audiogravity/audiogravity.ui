/**
 * @module AgLibrarySourceCard
 * @description Source card molecule for the library source switcher.
 * Renders a single audio source card (MPD, Roon, Qobuz, UPnP…). A tap selects the
 * source — Roon included: its zones are Roon's outputs, chosen in the Outputs tab
 * (ag-roon-zone-list), where they no longer unfold under this card.
 *
 * @element ag-library-source-card
 *
 * A catalogue says a word only when something happens or stands in the way: "Playing" or
 * "Paused" while it diffuses, "Sign in" for a service not signed in; nothing at rest — the
 * card chosen says so by its frame.
 *
 * An input (AirPlay, the UPnP Bridge) is drawn as a small tile, set two to a row at the
 * bottom of Sources under "Received by the box": its name over its state, which it always
 * says once the core reports it — "On" (filled grey dot: it waits for a phone), "Off" (empty
 * ring: its software is stopped), "Playing", "Paused". Its software is a service, and a
 * tile that said nothing while it ran left "on" to be guessed from the absence of "Off".
 * One switched off leads to the Services tab, on the tile of the service that receives it,
 * where it is started — not for a guest, whose tile has no START.
 *
 * @attr {object}  .node    - Source descriptor: { id, name, status, kind, running }.
 *                            `status` is '' at rest, 'active' while it plays, 'paused'
 *                            while it is paused. `kind` decides what a tap does: a
 *                            catalogue opens, an input does not (it hides its source
 *                            behind it, so there is nothing to browse on this side).
 *                            `running: false` on an input reads "Off": its software is
 *                            stopped; `true` reads "On" at rest. Unknown (`null`, or a core
 *                            that does not send it): no word.
 * @attr {boolean} active   - Whether this source is currently active
 * @attr {boolean} locked   - A Pro source on a Starter box: the card shows the Pro padlock
 *                            instead of its state, wears the Pro tint, and a tap opens
 *                            the licence panel.
 * @attr {boolean} sign-in  - A streaming service not signed in yet: the box lists it only
 *                            once it is. The card says "Sign in" instead of a state, and a
 *                            tap opens Manage on its account. The padlock wins on Starter.
 * @attr {string}  zone-display-name - The Roon zone the library goes through: the line
 *                            under an active Roon card names it.
 *
 * @fires source-select - Bubbles. detail: { sourceId: string, zoneId: string } — `zoneId`
 *   is always '': the page says which zone it goes through (_adoptRoonZone).
 * @fires lib-manage - Bubbles, from a card to sign in: detail { section: <the source's id> }
 *   — the page opens Manage on that account (manage-link.js).
 */
import { LitElement, html, nothing } from 'lit';
import { ROON_IDS, SOURCE_ICONS } from '../library-constants.js';
import { openLicensePanel } from '../../license-tiers.js';
import { isGuest } from '../../auth.js';
import { openServiceTile } from '../../service-focus.js';
import { iconChevronRight } from '../../ag-icons.js';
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

    /** @returns {boolean} Whether the source diffuses now, playing or paused. */
    _diffuses() {
        return this.node?.status === 'active' || this.node?.status === 'paused';
    }

    /** @returns {boolean} Whether this card is an input whose software is stopped. */
    _isOff() {
        return this._isInput() && !this._diffuses() && this.node?.running === false;
    }

    /** @returns {boolean} Whether this card is an input at rest whose software runs. */
    _isOn() {
        return this._isInput() && !this._diffuses() && this.node?.running === true;
    }

    /**
     * The systemd unit of an input, as the Services tab lists it. The core names an input
     * after its service (`src_shairport-sync`, `src_upmpdcli`: the `known_services` of
     * modules/audio_pipeline/service.py, whose `systemd_service` is that same key).
     *
     * @returns {string} The unit: `shairport-sync.service`.
     */
    _unit() {
        return `${this.node.id.replace(/^src_/, '')}.service`;
    }

    /**
     * The state the card says, when it says one.
     *
     * @returns {?{state: string, label: string}} The indicator's state and word; null for
     *   a catalogue at rest, and for an input whose state the core does not report.
     */
    _status() {
        if (this.node?.status === 'active') return { state: 'up', label: 'Playing' };
        // Grey, not green: the green dot is the sound coming out.
        if (this.node?.status === 'paused') return { state: 'down', label: 'Paused' };
        if (this._isOff()) return { state: 'off', label: 'Off' };
        // Grey too, filled: the dot of a service at rest, against the empty ring of "Off".
        if (this._isOn()) return { state: 'down', label: 'On' };
        return null;
    }

    /**
     * A tap: the licence panel for a locked source, Manage for a service to sign in to,
     * the player for an input that plays, the Services tab for one switched off (nothing
     * for a guest), nothing for one at rest, and the source selected for every other.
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
            // is the only thing left to do with it, and at rest, nothing. Switched
            // off, it is started where every service is: in the Services tab.
            if (this._diffuses()) {
                window.dispatchEvent(new CustomEvent('np-expand', {
                    detail: { source_id: this.node.id, item: null },
                }));
            } else if (this._isOff() && !isGuest()) {
                openServiceTile(this._unit());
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

    /**
     * An input, as a tile of the "Received by the box" row: icon, name over state, and a
     * chevron when a tap leads somewhere — the Services tab, for one switched off.
     *
     * @param {import('lit').TemplateResult|string} icon - The source's icon.
     * @returns {import('lit').TemplateResult}
     */
    _renderInput(icon) {
        const { node } = this;
        const status = this._status();
        const off = this._isOff();
        const leads = off && !isGuest();
        // At rest and on, a tap has nothing to answer: no pointer, no press.
        const inert = !this._diffuses() && !leads;
        return html`
            <button type="button"
                class="plain-btn lib-src-input ${this._diffuses() ? 'active' : ''} ${off ? 'off' : ''} ${inert ? 'inert' : ''}"
                aria-disabled=${inert ? 'true' : 'false'}
                @click=${() => this._onTap()}>
                <span class="lib-src-ic">${icon}</span>
                <span class="lib-src-col">
                    <span class="lib-src-name">${node.name}</span>
                    ${status
                        ? html`<ag-status-indicator state="${status.state}" label="${status.label}"></ag-status-indicator>`
                        : nothing}
                </span>
                ${leads
                    ? html`<svg class="lib-src-input-chev" viewBox="0 0 24 24" aria-hidden="true">${iconChevronRight}</svg>`
                    : nothing}
            </button>
        `;
    }

    render() {
        const { node, active, zoneDisplayName } = this;
        if (!node) return nothing;

        const icon     = SOURCE_ICONS[node.id] ?? SOURCE_ICONS.default;
        if (this._isInput()) return this._renderInput(icon);
        // The core's name, not ours. It used to be the other way round — a local
        // table won over the backend and only mattered for one entry, where the
        // core answered "MPD" for the music on the box. The core names the source
        // now, so overriding it here could only reintroduce a disagreement.
        const name     = node.name;
        // Source cards carry no subtitle — the label ('Local Library', 'Qobuz'…)
        // is self-explanatory and every source stays visually consistent.
        const desc     = null;
        const isRoon   = this._isRoon() && !this.locked;
        // A word only while it diffuses: at rest a source says nothing. "Idle" said
        // nothing either, and was not checked — the frame of the chosen card is what
        // tells it apart.
        const status   = this._status();

        // The active Roon card names the zone the player shows, and the source while
        // that name is not known yet, so the line never disappears.
        const displayDesc = active && isRoon ? (zoneDisplayName || name) : desc;

        return html`
            <div class="lib-src-card ${active ? 'active' : ''} ${this.locked ? 'lib-src-card--locked' : ''}">
                <div class="lib-src-card-hd"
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
                            : status
                                ? html`<ag-status-indicator state="${status.state}" label="${status.label}"></ag-status-indicator>`
                                : nothing}
                </div>
            </div>
        `;
    }
}

customElements.define('ag-library-source-card', AgLibrarySourceCard);
