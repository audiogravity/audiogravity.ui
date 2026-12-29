/**
 * @module NetworkSpeakerRows
 * @description The rows of the network speaker cards, shared by the UPnP renderers'
 * card, the Google Cast speakers' and the AirPlay speakers': one card per protocol,
 * one look — in the Outputs tab, where a speaker is chosen, and in Manage, where one is
 * found or forgotten (the cards' `mode`, network-speaker-card.js).
 *
 * Template functions rather than a component: each card keeps its own state, its
 * own API and its own swipe controller, and hands these functions what to show and
 * what to call. Taken out of ag-upnp-renderer-card.js as they were when the Cast
 * card arrived, so that the second card would not copy them.
 *
 * @dependency css/components/library-sources.css (lib-hqp-* and lib-rdr-* classes)
 */

import { html, nothing } from 'lit';
import { iconWifi } from '../../ag-icons.js';
import { swipeRow } from '../../core/SwipeToDismissController.js';
import '../atoms/ag-status-indicator.js';
import './ag-volume-popover.js';

/**
 * The window event a network speaker card dispatches after changing the output.
 * All reload the output list on it: selecting a Cast speaker deselects a UPnP
 * renderer, an AirPlay speaker and the box's own output, and so on for each.
 */
export const AUDIO_OUTPUT_CHANGED = 'audio-output-changed';

/**
 * Tell every network speaker card the output changed.
 * @param {object} [sender] - The card announcing it, which skips its own announcement
 *   (it has just reloaded) — and only its own: the other card's must never be lost.
 */
export function announceOutputChange(sender = null) {
    window.dispatchEvent(new CustomEvent(AUDIO_OUTPUT_CHANGED, { detail: { sender } }));
}

/**
 * What a known speaker's row says of it: a word only while something happens through it,
 * or when something stands in the way — the library's rule.
 *
 * - The selected speaker, joined: "Playing" or "Paused", from its transport; nothing at
 *   rest — its frame says it is the one chosen. A change of track (TRANSITIONING) keeps
 *   "Playing": without a word there, it blinked off at every new track.
 * - The selected speaker the box no longer joins: "Unreachable", the full-screen
 *   player's word, in steady orange ('warning') as everywhere the library says it — not
 *   the blinking orange of work under way, which "Reconnecting" had.
 * - Any other: nothing. The box follows the selected one alone, so the core reports
 *   every other one unreachable, whether it is on or not — the rows said "offline" under
 *   speakers playing in the next room.
 *
 * The line under the name is speakerLine's: what the speaker is, and its address. The
 * transport no longer goes there in lowercase — "playing", "stopped", "idle": it said
 * again what the word says, or what needs no word at rest.
 *
 * @param {{active: boolean, reachable: boolean, transportState: ?string}} speaker
 *   `transportState` in the speakers' common vocabulary, UPnP's: PLAYING,
 *   PAUSED_PLAYBACK, TRANSITIONING, STOPPED, NO_MEDIA_PRESENT.
 * @returns {{state: string, label: string}} Its status indicator's state and word; both
 *   '' when there is nothing to say.
 */
export function speakerRowState({ active, reachable, transportState }) {
    if (!active) return { state: '', label: '' };
    if (!reachable) return { state: 'warning', label: 'Unreachable' };
    if (transportState === 'PLAYING' || transportState === 'TRANSITIONING') {
        return { state: 'up', label: 'Playing' };
    }
    if (transportState === 'PAUSED_PLAYBACK') return { state: 'down', label: 'Paused' };
    return { state: '', label: '' };
}

/**
 * What joins the parts of a speaker's line: the dot held to the part before it by a
 * no-break space (U+00A0), an ordinary one after it. A line too long for its row —
 * a narrow phone, a long address — wraps after the dot, never before it: at 320 px,
 * "UPnP · this device" then "· 192.168.100.200" started its second line on the dot.
 */
const SEPARATOR = '\u00A0· ';

/**
 * The line under a speaker's name, one rule for every card, for a speaker known or
 * found, in the Outputs tab and in Manage: its protocol, what its card adds — what an
 * AirPlay speaker asks for, "this device" for the box's own UPnP renderer —, then its
 * address, joined by " · ". The UPnP and Cast
 * rows said nothing there, and the AirPlay card gave an address only to tell two
 * speakers of one name apart: the list read three ways.
 *
 * @param {...string} parts - The protocol first ("UPnP", "Google Cast", "AirPlay 2",
 *   "AirPlay"), the address last. An empty part — an address the core does not hold —
 *   is left out, with its separator.
 * @returns {string}
 */
export function speakerLine(...parts) {
    return parts.filter(Boolean).join(SEPARATOR);
}

/**
 * The header every speaker row shares: icon, name, line under it, status.
 * @param {{icon: object, name: string, desc: string, switching: boolean, state: string, label: string}} row
 *   An empty ``desc`` leaves the name alone, centred beside the icon; an empty ``label``
 *   leaves out the status (speakerRowState).
 * @returns {import('lit').TemplateResult}
 */
export function speakerHeader({ icon, name, desc, switching, state, label }) {
    return html`
        <div class="lib-hqp-card-hd">
            <div class="lib-hqp-ic lib-rdr-ic">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none"
                     stroke="currentColor" stroke-width="1.5">${icon}</svg>
            </div>
            <div class="lib-hqp-col">
                <div class="lib-hqp-name">${name}</div>
                ${desc ? html`<div class="lib-hqp-desc">${desc}</div>` : nothing}
            </div>
            ${switching
                ? html`<span class="lib-hqp-desc">Switching…</span>`
                : label
                    ? html`<ag-status-indicator
                            .state=${state}
                            .label=${label}>
                       </ag-status-indicator>`
                    : nothing
            }
        </div>
    `;
}

/**
 * The selected speaker's card: no swipe, Disconnect and the volume.
 * @param {{header: object, onDisconnect: Function, reachable: boolean, volume: ?number,
 *          onVolumeChange: Function, actions?: object}} card
 *   ``actions`` is what the card's kind adds after Disconnect (an AirPlay speaker's
 *   pairing or password); none by default.
 * @returns {import('lit').TemplateResult}
 */
export function activeSpeakerCard({ header, onDisconnect, reachable, volume, onVolumeChange,
                                    actions = nothing }) {
    return html`
        <div class="lib-hqp-card connected">
            ${header}
            <div class="lib-hqp-actions">
                <button class="action-btn compact secondary"
                        @click=${e => { e.stopPropagation(); onDisconnect(); }}>
                    Disconnect
                </button>
                ${actions}
                ${reachable && volume !== null ? html`
                    <ag-volume-popover
                        style="margin-left:auto"
                        .volume=${volume}
                        @volume-change=${onVolumeChange}>
                    </ag-volume-popover>
                ` : nothing}
            </div>
        </div>
    `;
}

/**
 * The selected speaker in Manage: shown, and nothing more. It is neither forgotten
 * while it plays nor sent anything there — Disconnect and its volume are the Outputs
 * tab's (activeSpeakerCard).
 * @param {object} header - Its speakerHeader.
 * @returns {import('lit').TemplateResult}
 */
export function inUseSpeakerCard(header) {
    return html`<div class="lib-hqp-card connected">${header}</div>`;
}

/**
 * A known speaker that is not selected. In the Outputs tab a tap selects it; in Manage
 * a swipe offers to remove it, and a tap does nothing.
 * @param {{header: object, swipe?: object|null, id: string, switching: boolean,
 *          onSelect?: Function|null}} card
 *   ``swipe`` is the card's SwipeToDismissController, ``id`` what it commits — none in
 *   the Outputs tab; ``onSelect`` what a tap does — none in Manage.
 * @returns {import('lit').TemplateResult}
 */
export function idleSpeakerCard({ header, swipe = null, id, switching, onSelect = null }) {
    const tap = onSelect && !switching ? () => {
        if (!swipe?.swiping) onSelect();
    } : undefined;
    if (!swipe) {
        return html`
            <div class="lib-hqp-card lib-rdr-row" @click=${tap}>
                ${header}
            </div>
        `;
    }
    return html`
        <div class="ag-swipe-wrap lib-rdr-swipe-wrap">
            <div class="ag-swipe-reveal" aria-hidden="true">Remove</div>
            <div class="lib-hqp-card"
                 ${swipeRow(swipe, id)}
                 @click=${tap}>
                ${header}
            </div>
        </div>
    `;
}

/**
 * The button that searches the network.
 * @param {{scanning: boolean, label: string, onScan: Function}} button
 * @returns {import('lit').TemplateResult}
 */
export function scanButton({ scanning, label, onScan }) {
    return html`
        <button class="action-btn compact"
                @click=${onScan}
                ?disabled=${scanning}>
            ${scanning
                ? 'Scanning…'
                : html`<svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                            stroke="currentColor" stroke-width="2">${iconWifi}</svg>
                       ${label}`
            }
        </button>
    `;
}

/**
 * A speaker the search found and that is not known yet: a tap selects it. No word: the
 * list is the search's result — it said "Available" of each one it found.
 * @param {{icon: object, name: string, desc: string, onSelect: Function}} card
 * @returns {import('lit').TemplateResult}
 */
export function discoveredSpeakerCard({ icon, name, desc, onSelect }) {
    return html`
        <div class="lib-hqp-card"
             style="cursor:pointer; margin-top:var(--spacing-xs)"
             @click=${onSelect}>
            <div class="lib-hqp-card-hd">
                <div class="lib-hqp-ic lib-rdr-ic">
                    <svg viewBox="0 0 24 24" width="20" height="20" fill="none"
                         stroke="currentColor" stroke-width="1.5">${icon}</svg>
                </div>
                <div class="lib-hqp-col">
                    <div class="lib-hqp-name">${name}</div>
                    <div class="lib-hqp-desc">${desc}</div>
                </div>
            </div>
        </div>
    `;
}

/**
 * The line a search leaves when it lists no speaker: nothing new was found, or it failed.
 * @param {string} text
 * @returns {import('lit').TemplateResult}
 */
export function searchOutcome(text) {
    return html`<div class="lib-empty" style="padding:var(--spacing-sm) 0">${text}</div>`;
}
