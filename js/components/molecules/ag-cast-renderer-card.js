/**
 * @module AgCastRendererCard
 * @description The Google Cast speakers in the Audio Output section of the Sources page.
 *
 * Below the card of the box's own outputs and the UPnP renderers: the known Cast
 * speakers (type='cast_renderer' in GET /player/outputs), and a search for new ones.
 *
 * Tapping a speaker makes it the output — PUT /cast-renderer/{id}/connection — and
 * the core deselects any other network speaker, UPnP included. Disconnect sends the
 * music back to the box's first output. The selected speaker shows its volume.
 *
 * Loading, searching, the selected speaker's state and volume, removal, and keeping
 * in step with the UPnP card are the base class's (network-speaker-card.js); the
 * rows are network-speaker-rows.js's.
 *
 * @element ag-cast-renderer-card
 *
 * @dependency css/components/library-sources.css (lib-hqp-* and lib-rdr-* classes)
 */

import { html, nothing } from 'lit';
import { apiPut, apiDelete } from '../../api.js';
import { subscribeCastRendererStatus } from '../../library-store.js';
import { iconSpeaker } from '../../ag-icons.js';
import '../atoms/ag-status-indicator.js';
import './ag-volume-popover.js';
import { NetworkSpeakerCard } from './network-speaker-card.js';
import {
    speakerRowState, speakerHeader, activeSpeakerCard, idleSpeakerCard, scanButton,
    discoveredSpeakerCard, noneFound,
} from './network-speaker-rows.js';

class AgCastRendererCard extends NetworkSpeakerCard {

    static outputType      = 'cast_renderer';
    static routePrefix     = '/cast-renderer';
    static idField         = 'id';
    static removeTitle     = 'Remove speaker';
    static discoverTimeout = 4;
    /** Read when the card connects, not when the module loads (a page's tests stub the store). */
    static get subscribeStatus() { return subscribeCastRendererStatus; }

    // ── Selection ─────────────────────────────────────────────────────────────

    /**
     * Make a speaker the output: a known one, or one the search just found.
     * @param {{id:string, friendly_name:string, model_name?:string, host:string, port?:number}} speaker
     */
    async _select(speaker) {
        if (speaker.id === this._activeId) return;
        this._switching  = speaker.id;
        this._discovered = null;
        try {
            await apiPut(`/cast-renderer/${speaker.id}/connection`, {
                id:            speaker.id,
                friendly_name: speaker.friendly_name,
                model_name:    speaker.model_name ?? '',
                host:          speaker.host,
                port:          speaker.port ?? 8009,
            });
            await this._load();
            this._announceChange();
        } catch (e) {
            console.warn('[cast] Switch failed:', e.message);
        } finally {
            this._switching = null;
        }
    }

    /**
     * Send the music back to the box: to its first output, which deselects every
     * network speaker; without one, deselect this speaker alone.
     * @param {string} id - The selected speaker.
     */
    async _disconnect(id) {
        this._switching = 'disconnect';
        try {
            const first = this._mpdOutputs[0];
            if (first) await apiPut(`/player/mpd-output/${first.output_id}`, {});
            else await apiDelete(`/cast-renderer/${id}/connection`);
            await this._load();
            this._announceChange();
        } catch (e) {
            console.warn('[cast] Disconnect failed:', e.message);
        } finally {
            this._switching = null;
        }
    }

    // ── Render ────────────────────────────────────────────────────────────────

    render() {
        // Before the first load the card above says "Loading…" for the section; a
        // second line would only repeat it. Later reloads keep the rows and the button.
        if (!this._loaded) return nothing;
        return html`
            ${this._known.map(s => this._renderSpeakerRow(s))}
            ${this._renderScanSection()}
        `;
    }

    /**
     * Row for a known Cast speaker.
     * @param {{id:string, friendly_name:string, model_name:string, reachable:boolean, active:boolean}} speaker
     */
    _renderSpeakerRow(speaker) {
        const { id, friendly_name, reachable, active } = speaker;
        const switching = this._switching === id;
        const { desc, state, label } = speakerRowState({
            active, reachable, transportState: active ? (this._status?.transport_state ?? null) : null,
        });
        const header = speakerHeader({
            icon: iconSpeaker, name: friendly_name || id, desc, switching, state, label,
        });
        if (active) {
            return activeSpeakerCard({
                header,
                reachable,
                volume: this._volume ?? this._status?.volume ?? null,
                onVolumeChange: e => this._onVolumeChange(e),
                onDisconnect: () => this._disconnect(id),
            });
        }
        return idleSpeakerCard({
            header, swipe: this._swipe, id, switching, onSelect: () => this._select(speaker),
        });
    }

    /** The search button, and the speakers it found that are not known yet. */
    _renderScanSection() {
        const found = this._discovered?.filter(d => !this._known.some(k => k.id === d.id)) ?? [];
        return html`
            <div class="lib-hqp-discover">
                ${scanButton({ scanning: this._scanning, label: 'Scan Cast speakers', onScan: () => this._scan() })}
                ${found.map(d => discoveredSpeakerCard({
                    icon: iconSpeaker, name: d.friendly_name, desc: d.model_name || 'Google Cast',
                    onSelect: () => this._select(d),
                }))}
                ${this._discovered !== null && found.length === 0 && !this._scanning
                    ? noneFound(this._known.length > 0 ? 'No new Cast speaker found' : 'No Cast speaker found on the network')
                    : nothing}
            </div>
        `;
    }
}

customElements.define('ag-cast-renderer-card', AgCastRendererCard);

export { AgCastRendererCard };
