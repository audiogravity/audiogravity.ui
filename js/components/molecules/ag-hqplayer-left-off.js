/**
 * @module AgHqplayerLeftOff
 * @description This box's own HQPlayer left switched off as the output, on a box without
 * Pro: what that means, and the button that turns it back on.
 *
 * Switched off, HQPlayer Embedded keeps running without a sound, for Roon and its own
 * remote as well. Its switch is on the HQPlayer card, which is Pro: once the trial or the
 * licence is over, nothing in the app could give it its DAC back (code review, 2026-12-28).
 * The Outputs tab shows this under the padlock card (ag-pro-lock-card), and it draws
 * nothing unless it is so: an HQPlayer runs on this box, and it is switched off.
 *
 * Turned back on, it holds the DAC, and the core sends it nothing without Pro: the note
 * says so before the tap, as switching it off again is Pro.
 *
 * Self-contained: reads GET /hqplayer/use-as-output, the one HQPlayer route the core
 * answers without Pro, beside the PUT that turns it back on. Its base class
 * (hqplayer-card.js) follows HQPlayer as it starts and stops, and waits for the switch —
 * some seconds, the button saying "Applying…".
 *
 * @element ag-hqplayer-left-off
 *
 * @dependency css/components/library-sources.css (lib-hqp-* classes)
 */
import { html, nothing } from 'lit';
import { showToast } from '../../ui-helpers.js';
import { HqplayerCard } from './hqplayer-card.js';

class AgHqplayerLeftOff extends HqplayerCard {

    /** @override */
    static CONNECTION = '/hqplayer/use-as-output';

    /** @override */
    _connectionLoaded() { this._followSwitch(); }

    /** Give HQPlayer this box's DAC back. */
    async _turnOn() {
        if (this._switching) return;
        if (await this._switchOutput(true)) {
            showToast('success', 'HQPlayer is back on', "It has this box's DAC again.");
        }
    }

    render() {
        const { local, use_as_output: on } = this._connection ?? {};
        if (!local || (on && !this._switching)) return nothing;
        return html`
            <div class="lib-hqp-card">
                <p class="lib-hqp-note">
                    HQPlayer is still running on this box, but without sound: nothing sent to it
                    is heard, Roon included. If you turn it back on, it takes this box's DAC, and
                    Audiogravity cannot play there without Pro until you stop HQPlayer in Services.
                </p>
                <div class="lib-hqp-actions">
                    <button class="action-btn compact"
                            aria-disabled=${this._switching ? 'true' : 'false'}
                            @click=${this._turnOn}>
                        ${this._switching ? 'Applying…' : 'Turn HQPlayer back on'}
                    </button>
                </div>
            </div>
        `;
    }
}

customElements.define('ag-hqplayer-left-off', AgHqplayerLeftOff);

export { AgHqplayerLeftOff };
