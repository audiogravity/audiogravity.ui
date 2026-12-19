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
 * What a known speaker's row says of it.
 *
 * Nothing of a speaker that is not selected: the box follows the selected one alone,
 * so the core reports every other one unreachable, whether it is on or not — the rows
 * said "offline" under speakers playing in the next room. A card may say what else it
 * knows there (an AirPlay speaker's version).
 * @param {{active: boolean, reachable: boolean, transportState: ?string}} speaker
 * @returns {{desc: string, state: string, label: string}} The line under its name
 *   (empty for a speaker not selected), and its status indicator's state and label.
 */
export function speakerRowState({ active, reachable, transportState }) {
    const state = active && reachable ? 'up' : active && !reachable ? 'pending' : 'down';
    const label = active && reachable ? 'Active' : active ? 'Reconnecting' : 'Idle';
    const desc  = !active ? ''
        : !reachable ? 'reconnecting…'
        : transportState ? transportState.replace(/_/g, ' ').toLowerCase() : 'idle';
    return { desc, state, label };
}

/**
 * The header every speaker row shares: icon, name, line under it, status.
 * @param {{icon: object, name: string, desc: string, switching: boolean, state: string, label: string}} row
 *   An empty ``desc`` leaves the name alone, centred beside the icon.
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
                : html`<ag-status-indicator
                        .state=${state}
                        .label=${label}>
                   </ag-status-indicator>`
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
 * A speaker the search found and that is not known yet: a tap selects it.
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
                <ag-status-indicator state="down" label="Available"></ag-status-indicator>
            </div>
        </div>
    `;
}

/**
 * The line a search that found nothing new leaves.
 * @param {string} text
 * @returns {import('lit').TemplateResult}
 */
export function noneFound(text) {
    return html`<div class="lib-empty" style="padding:var(--spacing-sm) 0">${text}</div>`;
}
