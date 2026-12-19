/**
 * @module AgUpnpRendererCard
 * @description The UPnP renderers, in the Network speakers section of the Outputs tab.
 *
 * Shows the known UPnP renderers (GET /player/outputs, type='upnp_renderer'); tapping
 * one sends the music to it (PUT /upnp-renderer/{udn}/connection). The box's own
 * outputs — MPD's audio_output blocks — were listed here too, under the names mpd.conf
 * gives them; they are now the box's connectors, at the top of the tab
 * (ag-library-outputs), named by the device each feeds.
 *
 * "Scan renderers" discovers new UPnP renderers via GET /upnp-renderer/discover.
 * Volume control is shown for the active renderer when reachable.
 *
 * @element ag-upnp-renderer-card
 *
 *
 * @dependency css/components/library-sources.css (lib-hqp-* and lib-rdr-* classes)
 */

import { html, nothing } from 'lit';
import { apiPut } from '../../api.js';
import { subscribeRendererStatus } from '../../library-store.js';
import { iconCast } from '../../ag-icons.js';
import '../atoms/ag-status-indicator.js';
import './ag-volume-popover.js';
import { NetworkSpeakerCard } from './network-speaker-card.js';
import {
    speakerRowState, speakerHeader, activeSpeakerCard, idleSpeakerCard, scanButton,
    discoveredSpeakerCard, noneFound,
} from './network-speaker-rows.js';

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
            console.warn('[renderer] Switch failed:', e.message);
        } finally {
            this._switching = null;
        }
    }

    /**
     * Connect to a newly discovered renderer (not yet in the known list).
     * @param {{udn:string, friendly_name:string, location:string, manufacturer:string, model_name:string}} renderer
     */
    async _connectNew(renderer) {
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
            console.warn('[renderer] Connect failed:', e.message);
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
            ${this._renderScanSection()}
        `;
    }

    /**
     * Row for a known renderer.
     *
     * Inactive renderers are wrapped in a swipe-to-delete container driven by the
     * shared SwipeToDismissController (drag left past the threshold, then confirm).
     *
     * Active renderers are rendered without the swipe wrapper — they show
     * Disconnect + Volume controls instead.
     *
     * @param {{udn:string, friendly_name:string, reachable:boolean, active:boolean}} renderer
     */
    _renderRendererRow(renderer) {
        const { udn, friendly_name, reachable, active } = renderer;
        const switching = this._switching === udn;
        const { desc, state, label } = speakerRowState({
            active, reachable, transportState: this._status?.transport_state ?? null,
        });
        const header = speakerHeader({
            icon: iconCast, name: friendly_name || udn, desc, switching, state, label,
        });

        if (active) {
            // Active renderer — no swipe, just the card with Disconnect + Volume.
            return activeSpeakerCard({
                header,
                reachable,
                volume: this._volume ?? this._status?.volume ?? null,
                onVolumeChange: e => this._onVolumeChange(e),
                onDisconnect: () => this._disconnect(udn),
            });
        }
        // Inactive renderer — swipeable via the shared swipeRow directive.
        return idleSpeakerCard({
            header, swipe: this._swipe, id: udn, switching,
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
                        desc: `${r.manufacturer || ''} ${r.model_name || ''}`,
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
     * @param {{udn:string, friendly_name:string}} r - The discovered local renderer.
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
                        <div class="lib-hqp-desc">This device · receives external casts</div>
                    </div>
                    <span class="lib-hqp-desc">Not selectable</span>
                </div>
            </div>
        `;
    }
}

customElements.define('ag-upnp-renderer-card', AgUpnpRendererCard);

export { AgUpnpRendererCard };
