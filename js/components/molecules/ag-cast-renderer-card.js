/**
 * @module AgCastRendererCard
 * @description The Google Cast speakers, in the Network speakers section of the Outputs
 * tab and of Manage.
 *
 * Below the UPnP renderers: the known Cast speakers (type='cast_renderer' in
 * GET /player/outputs) — and in Manage (`mode="manage"`), a swipe that forgets one and a
 * search for new ones.
 *
 * Tapping a speaker makes it the output — PUT /cast-renderer/{id}/connection — and
 * the core deselects any other network speaker, UPnP included: a known one in the
 * Outputs tab, one the search found in Manage. What plays follows there, at its place
 * in the track; a speaker that cannot be reached, or refuses that music (a DSD file),
 * is not selected, and the reason the core gives is shown (_selectionRefused) — the
 * output that played plays on. Disconnect sends the music back to the
 * box, on the output it had. The selected speaker shows its volume, in the Outputs tab.
 * Each speaker, known or found, says "Google Cast" and its address under its name
 * (speakerLine), as the UPnP and AirPlay speakers say theirs.
 *
 * Loading, searching, the selected speaker's state and volume, disconnecting,
 * removal, and keeping in step with the other cards are the base class's
 * (network-speaker-card.js); the rows are network-speaker-rows.js's.
 *
 * @element ag-cast-renderer-card
 *
 * @attr {string} mode - 'choose' (the Outputs tab, the default) or 'manage' (Manage):
 *   see network-speaker-card.js.
 *
 * @dependency css/components/library-sources.css (lib-hqp-* and lib-rdr-* classes)
 */

import { html, nothing } from 'lit';
import { apiPut } from '../../api.js';
import { subscribeCastRendererStatus } from '../../library-store.js';
import { iconSpeaker } from '../../ag-icons.js';
import '../atoms/ag-status-indicator.js';
import './ag-volume-popover.js';
import { NetworkSpeakerCard } from './network-speaker-card.js';
import {
    speakerRowState, speakerHeader, speakerLine, scanButton, discoveredSpeakerCard, noneFound,
} from './network-speaker-rows.js';

/** What a speaker's line under its name starts with. */
const PROTOCOL = 'Google Cast';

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
            this._selectionRefused(e, speaker.friendly_name || speaker.id);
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
            ${this._manages ? this._renderScanSection() : nothing}
        `;
    }

    /**
     * Row for a known Cast speaker, as the card's mode wants it (the base's _speakerRow).
     * @param {{id:string, friendly_name:string, host?:string, reachable:boolean, active:boolean}} speaker
     */
    _renderSpeakerRow(speaker) {
        const { id, friendly_name, host, reachable, active } = speaker;
        const switching = this._switching === id;
        const { state, label } = speakerRowState({
            active, reachable, transportState: active ? (this._status?.transport_state ?? null) : null,
        });
        const header = speakerHeader({
            icon: iconSpeaker, name: friendly_name || id,
            desc: speakerLine(PROTOCOL, host), switching, state, label,
        });
        return this._speakerRow({
            id, header, active, reachable, onSelect: () => this._select(speaker),
        });
    }

    /** The search button, and the speakers it found that are not known yet. */
    _renderScanSection() {
        const found = this._discovered?.filter(d => !this._known.some(k => k.id === d.id)) ?? [];
        return html`
            <div class="lib-hqp-discover">
                ${scanButton({ scanning: this._scanning, label: 'Scan Cast speakers', onScan: () => this._scan() })}
                ${found.map(d => discoveredSpeakerCard({
                    icon: iconSpeaker, name: d.friendly_name, desc: speakerLine(PROTOCOL, d.host),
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
