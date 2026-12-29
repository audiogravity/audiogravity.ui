/**
 * @module AgHqplayerConnection
 * @description Which HQPlayer the box uses, in the library's Manage screen: find one on
 * the network, give the address of one the search cannot reach, forget the one chosen,
 * and open the settings page of this box's own.
 *
 * HQPlayer as an output — "Use as output", its volume, its filters — stays in the
 * Outputs tab (ag-hqplayer-output): it is touched while listening, this is set once.
 * Each card reads the connection again when the other changed it, and both follow this
 * box's own HQPlayer as it starts and stops (their base class, hqplayer-card.js).
 *
 * - **None chosen**: "Scan network" lists the HQPlayers of the local subnet, a tap
 *   chooses one (PUT /hqplayer/connection); an address can be typed for one on another,
 *   routable subnet, which the scan does not reach. The ones found carry no word: the
 *   list is the search's result.
 * - **One on the network chosen**: its name and address, and Forget
 *   (DELETE /hqplayer/connection — the core stops it first: its NAA holds the box's
 *   sound card until then).
 * - **This box's own running** (HQPlayer Embedded, `connection.local`): the core talks to
 *   it whatever is chosen, so it is shown as "This box", with its settings page.
 *   An instance chosen before is named, since the core returns to it when this box's own
 *   stops, and can be forgotten.
 *
 * Self-contained: fetches its own state from the /hqplayer/* endpoints.
 *
 * @element ag-hqplayer-connection
 *
 * @fires sources-changed - Bubbles when an HQPlayer is chosen or forgotten.
 *
 * @dependency css/components/library-sources.css (lib-hqp-* and lib-inline-* classes)
 */

import { html, nothing } from 'lit';
import { apiGet, apiPut, apiDelete } from '../../api.js';
import { showToast } from '../../ui-helpers.js';
import { iconWifi, iconExternalLink } from '../../ag-icons.js';
import { searchErrorMessage } from '../utils-lit.js';
import { HqplayerCard } from './hqplayer-card.js';

/** HQPlayer's control port: the only one it listens on, for a typed address too. */
const HQPLAYER_PORT = 4321;

class AgHqplayerConnection extends HqplayerCard {

    static properties = {
        _scanning:   { state: true },
        _discovered: { state: true },   // what the last scan found | null
        _scanError:  { state: true },   // why the last scan failed | null
        _manualHost: { state: true },
        _busy:       { state: true },   // a choice or a Forget is being sent
    };

    constructor() {
        super();
        this._scanning   = false;
        this._discovered = null;
        this._scanError  = null;
        this._manualHost = '';
        this._busy       = false;
    }

    /**
     * Scan the local subnet for HQPlayer instances. A scan that fails keeps its reason,
     * apart from one that finds none.
     */
    async _scan() {
        if (this._scanning) return;
        this._scanning   = true;
        this._discovered = null;
        this._scanError  = null;
        try {
            this._discovered = await apiGet('/hqplayer/discover');
        } catch (e) {
            console.warn('[hqplayer] Discovery failed:', e.message);
            this._scanError = searchErrorMessage(e);
        } finally {
            this._scanning = false;
        }
    }

    /**
     * Choose an HQPlayer: one the scan found, or a typed address.
     * @param {{host: string, port: number}} instance
     * @returns {Promise<boolean>} Whether the core took it.
     */
    async _connect(instance) {
        if (this._busy) return false;
        this._busy = true;
        try {
            this._connection = await apiPut('/hqplayer/connection', {
                host: instance.host,
                port: instance.port,
            });
            this._discovered = null;
            this._scanError  = null;
            this._announceConnectionChange();
            return true;
        } catch (e) {
            console.warn('[hqplayer] Connect failed:', e.message);
            showToast('error', 'HQPlayer not chosen',
                e?.message || `HQPlayer at ${instance.host} could not be chosen.`);
            return false;
        } finally {
            this._busy = false;
        }
    }

    /**
     * Choose the HQPlayer at the address typed.
     *
     * Used when the scan cannot reach the instance — typically a cross-subnet setup
     * where HQPlayer lives outside the local /24 that `discover()` scans. The host is
     * routable but not found by the subnet sweep, so the user supplies its IP directly.
     * The field is emptied once the core took it, and kept for a correction otherwise.
     */
    async _connectManual() {
        const host = this._manualHost.trim();
        if (!host) return;
        if (await this._connect({ host, port: HQPLAYER_PORT })) this._manualHost = '';
    }

    /**
     * Forget the HQPlayer chosen.
     *
     * No explicit stop here: the backend stops HQPlayer itself before clearing the
     * host, because the invariant belongs to it — its NAA holds the exclusive sound
     * card until then, and any other client (an older build, a script) would otherwise
     * leave the card stuck.
     */
    async _forget() {
        if (this._busy) return;
        this._busy = true;
        try {
            const remaining = await apiDelete('/hqplayer/connection');
            // What forgetting the chosen instance leaves: this box's own HQPlayer,
            // while it runs, is still the one the core talks to.
            this._connection = remaining?.local ? remaining : null;
            this._discovered = null;
            this._announceConnectionChange();
        } catch (e) {
            console.warn('[hqplayer] Forget failed:', e.message);
            showToast('error', 'HQPlayer not forgotten', e?.message || 'The core refused it.');
            // What the core kept, rather than a card cleared on a guess.
            await this._loadConnection();
        } finally {
            this._busy = false;
        }
    }

    // ── Render ─────────────────────────────────────────────────────────────

    render() {
        if (this._loading) {
            return html`<div class="lib-empty" style="padding:12px 0">Loading…</div>`;
        }
        return this._connection?.host ? this._renderChosen() : this._renderDiscovery();
    }

    /** Render the discovery panel (no HQPlayer chosen). */
    _renderDiscovery() {
        return html`
            <div class="lib-hqp-discover">
                <button class="action-btn compact"
                        aria-disabled=${this._scanning ? 'true' : 'false'}
                        @click=${this._scan}>
                    ${this._scanning
                        ? 'Scanning…'
                        : html`<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">${iconWifi}</svg> Scan network`
                    }
                </button>

                ${this._discovered?.map(inst => html`
                    <div class="lib-hqp-card" @click=${() => this._connect(inst)} style="cursor:pointer">
                        <div class="lib-hqp-card-hd">
                            <div class="lib-hqp-ic">
                                <img src="./pics/hqplayer.webp" alt="HQPlayer" width="24" height="24" />
                            </div>
                            <div class="lib-hqp-col">
                                <div class="lib-hqp-name">HQPlayer</div>
                                <div class="lib-hqp-desc">
                                    ${inst.host}:${inst.port}
                                    ${this._identity(inst.product, inst.engine_version)
                                        ? ` · ${this._identity(inst.product, inst.engine_version)}` : ''}
                                    ${inst.active_mode ? ` · ${inst.active_mode}` : ''}
                                </div>
                            </div>
                        </div>
                    </div>
                `)}

                ${this._scanError || this._discovered?.length === 0 ? html`
                    <div class="lib-empty" style="padding:12px 0">${this._scanError
                        ?? 'No HQPlayer found on the network'}</div>
                ` : nothing}

                <div class="lib-inline-row">
                    <input
                        class="form-control form-control--raised lib-inline-input"
                        type="text"
                        placeholder="HQPlayer IP (e.g. 10.0.4.200)"
                        .value=${this._manualHost}
                        @input=${(e) => { this._manualHost = e.target.value; }}
                        @keydown=${(e) => e.key === 'Enter' && this._connectManual()}
                    />
                    <button
                        class="action-btn compact"
                        aria-disabled=${!this._manualHost.trim() || this._busy ? 'true' : 'false'}
                        @click=${this._connectManual}
                    >
                        Connect
                    </button>
                </div>
                <p class="lib-inline-help">
                    Discovery only scans the local subnet. For a HQPlayer on a
                    different subnet (still routable), enter its IP manually.
                </p>
            </div>
        `;
    }

    /**
     * Render the HQPlayer chosen: what it is, where it answers, and what can be done
     * with it here — its settings page (this box's own), Forget.
     */
    _renderChosen() {
        const local = !!this._connection.local;
        const chosen = this._connection.configured_host
            ? `${this._connection.configured_host}:${this._connection.configured_port}` : null;
        const web = this._webInterfaceUrl();
        // This box's own is not forgotten: it is the one shown while it runs. What it
        // hides — an instance chosen before, which comes back when it stops — is.
        const forgettable = !local || !!chosen;

        return html`
            <div class="lib-hqp-card">
                <div class="lib-hqp-card-hd">
                    <div class="lib-hqp-ic">
                        <img src="./pics/hqplayer.webp" alt="HQPlayer" width="24" height="24" />
                    </div>
                    <div class="lib-hqp-col">
                        <div class="lib-hqp-name">${this._cardName()}</div>
                        <div class="lib-hqp-desc">
                            ${local ? 'This box' : `${this._connection.host}:${this._connection.port}`}
                        </div>
                    </div>
                </div>

                ${local && chosen ? html`
                    <p class="lib-hqp-note">
                        While it runs, it takes the place of HQPlayer at ${chosen}, which comes back when it stops.
                    </p>
                ` : nothing}

                ${web || forgettable ? html`
                    <div class="lib-hqp-actions">
                        ${web ? html`
                            <a class="action-btn compact secondary" href="${web}"
                               target="_blank" rel="noopener noreferrer">
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">${iconExternalLink}</svg>
                                Web UI
                            </a>
                        ` : nothing}
                        ${forgettable ? html`
                            <!-- For an instance hidden by this box's own, the address stays
                                 in the note above and the accessible name: in the label it
                                 pushed the button out of the card on a phone. -->
                            <button class="action-btn compact secondary"
                                    aria-label=${local ? `Forget ${chosen}` : nothing}
                                    aria-disabled=${this._busy ? 'true' : 'false'}
                                    @click=${this._forget}>
                                Forget
                            </button>
                        ` : nothing}
                    </div>
                ` : nothing}
            </div>
        `;
    }
}

customElements.define('ag-hqplayer-connection', AgHqplayerConnection);

export { AgHqplayerConnection };
