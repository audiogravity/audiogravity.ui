/**
 * @module AgUpnpRendererCard
 * @description The UPnP renderers, in the Network speakers section of the Outputs tab
 * and of Manage.
 *
 * Shows the known UPnP renderers (GET /player/outputs, type='upnp_renderer'); in the
 * Outputs tab, tapping one sends the music to it (PUT /upnp-renderer/{udn}/connection):
 * what plays follows there, at its place in the track. A renderer that cannot be reached,
 * or refuses that music, is not selected, and the reason the core gives is shown
 * (_selectionRefused) — the output that played plays on.
 * The box's own outputs — MPD's audio_output blocks — were listed here too, under the
 * names mpd.conf gives them; they are now the box's connectors, at the top of the tab
 * (ag-library-outputs), named by the device each feeds.
 *
 * In Manage (`mode="manage"`), a swipe forgets a renderer, and "Scan renderers" discovers
 * new ones via GET /upnp-renderer/discover — a tap on one found makes it the output.
 * Volume control is shown for the active renderer when reachable, in the Outputs tab.
 * Each renderer, known or found, says "UPnP" and its address under its name
 * (speakerLine), as the Cast and AirPlay speakers say theirs — the box's own one too,
 * "this device" between them.
 *
 * @element ag-upnp-renderer-card
 *
 * @attr {string} mode - 'choose' (the Outputs tab, the default) or 'manage' (Manage):
 *   see network-speaker-card.js.
 *
 * @dependency css/components/library-sources.css (lib-hqp-* and lib-rdr-* classes)
 */

import { html, nothing } from 'lit';
import { apiPut } from '../../api.js';
import { subscribeRendererStatus } from '../../library-store.js';
import { iconCast } from '../../ag-icons.js';
import { locationHost } from '../utils-lit.js';
import '../atoms/ag-status-indicator.js';
import './ag-volume-popover.js';
import { NetworkSpeakerCard } from './network-speaker-card.js';
import {
    speakerRowState, speakerHeader, speakerLine, scanButton, discoveredSpeakerCard, noneFound,
} from './network-speaker-rows.js';

/** What a renderer's line under its name starts with. */
const PROTOCOL = 'UPnP';

/**
 * The UPnP renderers. Loading, searching, the selected
 * renderer's state and volume, and removal are the base class's
 * (network-speaker-card.js), shared with the Google Cast speakers' card.
 */
class AgUpnpRendererCard extends NetworkSpeakerCard {

    static outputType      = 'upnp_renderer';
    static routePrefix     = '/upnp-renderer';
    static idField         = 'udn';
    static removeTitle     = 'Remove renderer';
    static discoverTimeout = 6;
    /** Read when the card connects, not when the module loads (a page's tests stub the store). */
    static get subscribeStatus() { return subscribeRendererStatus; }

    // ── Output selection ──────────────────────────────────────────────────────
    // Disconnect is the base class's, as for the other kinds: the renderer deselected,
    // the box back on the output it had.

    /**
     * Switch to a known renderer.
     * @param {{udn:string, friendly_name:string, location:string, manufacturer:string, model_name:string}} renderer
     */
    async _selectRenderer(renderer) {
        if (renderer.udn === this._activeId) return;
        this._switching = renderer.udn;
        try {
            await apiPut(`/upnp-renderer/${renderer.udn}/connection`, {
                udn:           renderer.udn,
                friendly_name: renderer.friendly_name,
                location:      renderer.location     ?? '',
                manufacturer:  renderer.manufacturer ?? '',
                model_name:    renderer.model_name   ?? '',
            });
            await this._load();
            this._announceChange();
        } catch (e) {
            this._selectionRefused(e, renderer.friendly_name || renderer.udn);
        } finally {
            this._switching = null;
        }
    }

    /**
     * Connect to a newly discovered renderer (not yet in the known list).
     * @param {{udn:string, friendly_name:string, location:string, manufacturer:string, model_name:string}} renderer
     */
    async _connectNew(renderer) {
        // BACKLOG: the same request as _selectRenderer (audiogravity.ops/BACKLOG.md,
        // « 🔁 Carte des renderers UPnP »).
        this._switching  = renderer.udn;
        this._discovered = null;
        try {
            await apiPut(`/upnp-renderer/${renderer.udn}/connection`, {
                udn:           renderer.udn,
                friendly_name: renderer.friendly_name,
                location:      renderer.location     ?? '',
                manufacturer:  renderer.manufacturer ?? '',
                model_name:    renderer.model_name   ?? '',
            });
            await this._load();
            this._announceChange();
        } catch (e) {
            this._selectionRefused(e, renderer.friendly_name || renderer.udn);
        } finally {
            this._switching = null;
        }
    }

    // ── Render ────────────────────────────────────────────────────────────────

    render() {
        // Only before the first load: a reload — the other card changed the output —
        // keeps the rows in place rather than collapsing them under the finger.
        if (!this._loaded) {
            return html`<div class="lib-empty" style="padding:12px 0">Loading…</div>`;
        }
        return html`
            ${this._known.map(r => this._renderRendererRow(r))}
            ${this._manages ? this._renderScanSection() : nothing}
        `;
    }

    /**
     * Row for a known renderer, as the card's mode wants it (the base's _speakerRow):
     * in the Outputs tab the active one shows Disconnect + Volume and a tap selects
     * another; in Manage another one is swiped away (drag left past the threshold,
     * then confirm), the active one never.
     *
     * @param {{udn:string, friendly_name:string, location?:string, reachable:boolean, active:boolean}} renderer
     */
    _renderRendererRow(renderer) {
        const { udn, friendly_name, location, reachable, active } = renderer;
        const switching = this._switching === udn;
        const { state, label } = speakerRowState({
            active, reachable, transportState: this._status?.transport_state ?? null,
        });
        const header = speakerHeader({
            icon: iconCast, name: friendly_name || udn,
            desc: speakerLine(PROTOCOL, locationHost(location)), switching, state, label,
        });
        return this._speakerRow({
            id: udn, header, active, reachable,
            onSelect: () => this._selectRenderer(renderer),
        });
    }

    /** Scan button + discovered renderers not yet in the known list. */
    _renderScanSection() {
        const newFound = this._discovered?.filter(
            d => !this._known.some(k => k.udn === d.udn)
        ) ?? [];

        return html`
            <div class="lib-hqp-discover">
                ${scanButton({ scanning: this._scanning, label: 'Scan renderers', onScan: () => this._scan() })}

                ${newFound.map(r => r.is_local
                    ? this._renderLocalDeviceRow(r)
                    : discoveredSpeakerCard({
                        icon: iconCast, name: r.friendly_name,
                        desc: speakerLine(PROTOCOL, locationHost(r.location)),
                        onSelect: () => this._connectNew(r),
                    }))}

                ${this._discovered !== null && newFound.length === 0 && !this._scanning
                    ? noneFound(this._known.length > 0 ? 'No new renderer found' : 'No UPnP renderer found on the network')
                    : nothing}
            </div>
        `;
    }

    /**
     * Info-only row for a renderer co-located with AG (its own on-host upmpdcli).
     *
     * Surfaced for transparency — AG advertises itself as a UPnP target so
     * external controllers can cast *to* it — but it is deliberately NOT
     * selectable as an output: it bridges to the same local MPD / DAC as the
     * "Local DAC" output, so selecting it would be a redundant duplicate. The
     * backend also rejects a connect to it (HTTP 400).
     *
     * Its line is every renderer's, with "this device" between the protocol and the
     * address. It said "This device · receives external casts", the one line of the
     * list that read otherwise.
     *
     * @param {{udn:string, friendly_name:string, location?:string}} r - The discovered
     *   local renderer.
     * @returns {import('lit').TemplateResult}
     */
    _renderLocalDeviceRow(r) {
        return html`
            <div class="lib-hqp-card"
                 style="margin-top:var(--spacing-xs); opacity:0.6"
>
                <div class="lib-hqp-card-hd">
                    <div class="lib-hqp-ic lib-rdr-ic">
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="none"
                             stroke="currentColor" stroke-width="1.5">${iconCast}</svg>
                    </div>
                    <div class="lib-hqp-col">
                        <div class="lib-hqp-name">${r.friendly_name || r.udn}</div>
                        <div class="lib-hqp-desc">${speakerLine(PROTOCOL, 'this device', locationHost(r.location))}</div>
                    </div>
                    <span class="lib-hqp-desc">Not selectable</span>
                </div>
            </div>
        `;
    }
}

customElements.define('ag-upnp-renderer-card', AgUpnpRendererCard);

export { AgUpnpRendererCard };
