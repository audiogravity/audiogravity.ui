/**
 * @module AgAirPlayRendererCard
 * @description The AirPlay speakers, in the Network speakers section of the Outputs tab
 * and of Manage.
 *
 * Below the UPnP renderers and the Google Cast speakers: the known AirPlay speakers
 * (type='airplay_renderer' in GET /player/outputs) — and in Manage (`mode="manage"`), a
 * swipe that forgets one and a search for new ones. The box plays there itself — it
 * decodes each track and sends the sound — where a UPnP or Cast speaker fetches the
 * track.
 *
 * Tapping a speaker makes it the output — PUT /airplay-renderer/{id}/connection, which
 * takes the id alone: what the speaker announced is the box's own reading of the
 * network — and the core deselects any other network speaker. A speaker that asks for
 * something before anything plays there gets it first, in ag-airplay-access-dialog:
 * the code an Apple TV shows, or the password set on a receiver. The selected speaker
 * shows Disconnect, its volume, and — when it asks for a code the box does not hold
 * any more, or for a password — the button that gives it.
 *
 * What the speaker is, and what it asks for, is said under its name: AirPlay 2 or
 * AirPlay (the first version) for a speaker found by the search or one known and not
 * selected — whether that one is on, the box does not know: it follows the selected
 * speaker alone — then "asks for a code" or "asks for a password" while the box holds
 * neither, "not supported" for the first Apple TVs' pairing. Two speakers of the
 * same name — two boxes both called "audiogravity" — are told apart by their address.
 * A refusal of the core (the first Apple TVs, the box's own receiver, a speaker that
 * does not answer) is shown as it words it.
 *
 * Loading, searching, the selected speaker's state and volume, disconnecting, removal,
 * and keeping in step with the other cards are the base class's
 * (network-speaker-card.js); the rows are network-speaker-rows.js's.
 *
 * @element ag-airplay-renderer-card
 *
 * @attr {string} mode - 'choose' (the Outputs tab, the default) or 'manage' (Manage):
 *   see network-speaker-card.js. Pair and Password are the Outputs tab's, beside
 *   Disconnect; a speaker the search found that asks for something gets it first, in
 *   Manage too.
 *
 * @dependency ag-airplay-access-dialog
 * @dependency css/components/library-sources.css (lib-hqp-* and lib-rdr-* classes)
 */

import { html, nothing } from 'lit';
import { apiPut } from '../../api.js';
import { subscribeAirPlayRendererStatus } from '../../library-store.js';
import { iconAirplay } from '../../ag-icons.js';
import { showToast } from '../../ui-helpers.js';
import { BodyPortalController } from '../../core/BodyPortalController.js';
import '../atoms/ag-status-indicator.js';
import './ag-volume-popover.js';
import './ag-airplay-access-dialog.js';
import { NetworkSpeakerCard } from './network-speaker-card.js';
import {
    speakerRowState, speakerHeader, scanButton, discoveredSpeakerCard, noneFound,
} from './network-speaker-rows.js';

/** What a speaker asks for before anything plays there, said under its name (core ACCESS_VALUES). */
const ASKS_FOR = {
    pin:         'asks for a code',
    password:    'asks for a password',
    unsupported: 'not supported',
};

/**
 * Whether the box must be given something before it plays on a speaker: the code it
 * shows, or its password — and holds neither yet.
 * @param {{access?: string, access_granted?: boolean}} speaker
 * @returns {boolean}
 */
export function needsAccess(speaker) {
    return (speaker?.access === 'pin' || speaker?.access === 'password') && !speaker.access_granted;
}

/**
 * The AirPlay a speaker speaks, as its line says it: AirPlay 2, or AirPlay — the first
 * version (core ``airplay2``).
 * @param {{airplay2?: boolean}} speaker
 * @returns {string}
 */
export function airplayVersion(speaker) {
    return speaker?.airplay2 ? 'AirPlay 2' : 'AirPlay';
}

/**
 * A speaker's line, from what is said of it first: then what it asks for that the box
 * does not hold, and its address when another listed speaker has its name.
 * @param {string} first - What the line starts with.
 * @param {{access?: string, access_granted?: boolean, host?: string}} speaker
 * @param {boolean} namesake - Another speaker listed has the same name.
 * @returns {string}
 */
export function speakerLine(first, speaker, namesake) {
    const parts = [first];
    if (speaker.access === 'unsupported' || needsAccess(speaker)) parts.push(ASKS_FOR[speaker.access]);
    if (namesake && speaker.host) parts.push(speaker.host);
    return parts.join(' · ');
}

class AgAirPlayRendererCard extends NetworkSpeakerCard {

    static outputType      = 'airplay_renderer';
    static routePrefix     = '/airplay-renderer';
    static idField         = 'id';
    static removeTitle     = 'Remove speaker';
    static discoverTimeout = 4;
    /** Read when the card connects, not when the module loads (a page's tests stub the store). */
    static get subscribeStatus() { return subscribeAirPlayRendererStatus; }

    static properties = {
        // The speaker the access dialog is open for, and whether it is selected once
        // the box holds what it asks for: { speaker, select } | null.
        _asking: { state: true },
    };

    constructor() {
        super();
        this._asking = null;
        this._dialogs = new BodyPortalController(this, () => this._renderDialog());
    }

    /** @returns {object[]} The speakers the last search found that are not known yet. */
    get _found() {
        return this._discovered?.filter(d => !this._known.some(k => k.id === d.id)) ?? [];
    }

    /**
     * The names listed more than once, known and found together: those speakers are
     * told apart by their address.
     * @returns {Set<string>}
     */
    get _namesakes() {
        const seen = new Set();
        const twice = new Set();
        for (const s of [...this._known, ...this._found]) {
            const name = s.friendly_name || s.id;
            if (seen.has(name)) twice.add(name);
            seen.add(name);
        }
        return twice;
    }

    // ── Selection ─────────────────────────────────────────────────────────────

    /**
     * Make a speaker the output: a known one, or one the search just found. One that
     * asks for a code or a password the box does not hold has it asked for first.
     * @param {{id:string, friendly_name?:string, access?:string, access_granted?:boolean}} speaker
     */
    async _select(speaker) {
        if (speaker.id === this._activeId) return;
        if (needsAccess(speaker)) {
            this._asking = { speaker, select: true };
            return;
        }
        await this._connect(speaker);
    }

    /**
     * PUT /airplay-renderer/{id}/connection: the id alone. A refusal is shown as the
     * core words it.
     * @param {{id:string, friendly_name?:string}} speaker
     */
    async _connect(speaker) {
        this._switching  = speaker.id;
        this._discovered = null;
        try {
            await apiPut(`/airplay-renderer/${speaker.id}/connection`, { id: speaker.id });
            await this._load();
            this._announceChange();
        } catch (e) {
            console.warn('[airplay] Switch failed:', e.message);
            showToast('error', 'Not selected', e?.detail || e?.message
                || `${speaker.friendly_name || speaker.id} could not be selected.`);
        } finally {
            this._switching = null;
        }
    }

    /**
     * The box now holds what the speaker asks for: the list says so, and the speaker
     * is selected when that is what the tap was for.
     */
    async _onAccessGranted() {
        const asking = this._asking;
        this._asking = null;
        if (!asking) return;
        if (asking.select) await this._connect(asking.speaker);
        else await this._load();
    }

    // ── Render ────────────────────────────────────────────────────────────────

    render() {
        // Before the first load the card above says "Loading…" for the section; a
        // second line would only repeat it. Later reloads keep the rows and the button.
        if (!this._loaded) return nothing;
        const namesakes = this._namesakes;
        return html`
            ${this._known.map(s => this._renderSpeakerRow(s, namesakes))}
            ${this._manages ? this._renderScanSection(namesakes) : nothing}
        `;
    }

    /** The access dialog, on <body> (BodyPortalController). */
    _renderDialog() {
        return html`
            <ag-airplay-access-dialog
                .speaker=${this._asking?.speaker ?? null}
                ?show=${!!this._asking}
                @access-granted=${() => this._onAccessGranted()}
                @access-close=${() => { this._asking = null; }}>
            </ag-airplay-access-dialog>
        `;
    }

    /**
     * The button the selected speaker shows when it asks for something: Pair, while the
     * box holds no pairing with one that asks for its code; Password, always, for one
     * that asks for its password — the box keeps one a receiver turned away when it
     * cannot tell a wrong password from a receiver busy with another device.
     * @param {object} speaker - The selected speaker.
     */
    _renderAccessAction(speaker) {
        const label = speaker.access === 'password' ? 'Password'
            : speaker.access === 'pin' && !speaker.access_granted ? 'Pair' : null;
        if (!label) return nothing;
        return html`
            <button class="action-btn compact secondary"
                    @click=${e => { e.stopPropagation(); this._asking = { speaker, select: false }; }}>
                ${label}
            </button>
        `;
    }

    /**
     * Row for a known AirPlay speaker: each says its AirPlay under its name, and the
     * selected one whether it plays (speakerRowState) — whether the others are on, the
     * box does not know.
     * @param {{id:string, friendly_name:string, reachable:boolean, active:boolean,
     *          airplay2?:boolean, access?:string, access_granted?:boolean, host?:string}} speaker
     * @param {Set<string>} namesakes - Names listed more than once.
     */
    _renderSpeakerRow(speaker, namesakes) {
        const { id, friendly_name, reachable, active } = speaker;
        const name = friendly_name || id;
        const switching = this._switching === id;
        const row = speakerRowState({
            active, reachable, transportState: active ? (this._status?.transport_state ?? null) : null,
        });
        const header = speakerHeader({
            icon: iconAirplay, name,
            desc: speakerLine(airplayVersion(speaker), speaker, namesakes.has(name)),
            switching, state: row.state, label: row.label,
        });
        return this._speakerRow({
            id, header, active, reachable,
            onSelect: () => this._select(speaker),
            actions: active ? this._renderAccessAction(speaker) : nothing,
        });
    }

    /**
     * The search button, and the speakers it found that are not known yet.
     * @param {Set<string>} namesakes - Names listed more than once.
     */
    _renderScanSection(namesakes) {
        const found = this._found;
        return html`
            <div class="lib-hqp-discover">
                ${scanButton({ scanning: this._scanning, label: 'Scan AirPlay speakers', onScan: () => this._scan() })}
                ${found.map(d => discoveredSpeakerCard({
                    icon: iconAirplay, name: d.friendly_name || d.id,
                    desc: speakerLine(airplayVersion(d), d, namesakes.has(d.friendly_name || d.id)),
                    onSelect: () => this._select(d),
                }))}
                ${this._discovered !== null && found.length === 0 && !this._scanning
                    ? noneFound(this._known.length > 0 ? 'No new AirPlay speaker found' : 'No AirPlay speaker found on the network')
                    : nothing}
            </div>
        `;
    }
}

customElements.define('ag-airplay-renderer-card', AgAirPlayRendererCard);

export { AgAirPlayRendererCard };
