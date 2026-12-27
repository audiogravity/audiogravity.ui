/**
 * @module AgChainLine
 * @description The chain line, at the top of the library's Sources and Outputs: what is
 * in the player, from where to where — "Qobuz → Heed Abacus", HQPlayer named in between
 * when the sound goes through it — and under it the player's state and the track's
 * format. A tap opens the full-screen player, which shows the whole chain and the button
 * that changes the output.
 *
 * It follows the state the full-screen player follows: the shared player stream
 * (subscribePlayerState), joined rather than opened a second time. With nothing in the
 * player that state names no source, so the line names the source chosen in Sources and
 * the output where the queue would play, greyed, "Stopped". What it says is worked out by
 * chainLine (player-utils.js).
 *
 * A word only when something happens or stands in the way: "Playing", "Paused",
 * "Stopped", and "Unreachable" when the output chosen does not answer — the words of the
 * full-screen player's output bar —, in the library's colours: green while the sound
 * comes out, grey while it does not, orange when the output does not answer, at rest too.
 *
 * @element ag-chain-line
 *
 * @attr {string} source-name - The source chosen in Sources, named when nothing is in
 *   the player.
 * @attr {string} rest-output - Where that source would play, when the page knows it
 *   better than the box's outputs do (a Roon zone); '' for the queue's output.
 *
 * @fires np-expand - On window, on a tap, without a detail: the full-screen player opens
 *   on what plays now — the state this line shows.
 */
import { LitElement, html, nothing } from 'lit';
import { subscribePlayerState } from '../../library-store.js';
import { chainLine, formatLabel } from '../../player-utils.js';
import { iconArrowRight, iconChevronRight } from '../../ag-icons.js';

/** The word the line writes for each state chainLine returns. */
export const CHAIN_STATUS_WORDS = Object.freeze({
    playing:     'Playing',
    paused:      'Paused',
    stopped:     'Stopped',
    unreachable: 'Unreachable',
});

export class AgChainLine extends LitElement {
    static properties = {
        sourceName: { type: String, attribute: 'source-name' },
        restOutput: { type: String, attribute: 'rest-output' },
        _state:     { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.sourceName  = '';
        this.restOutput  = '';
        /** The last player state that changed what the line says; null until one arrives. */
        this._state      = null;
        this._key        = '';
        this._unsubscribe = null;
    }

    connectedCallback() {
        super.connectedCallback();
        this._unsubscribe = subscribePlayerState((state) => this._onState(state));
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._unsubscribe?.();
        this._unsubscribe = null;
    }

    /**
     * Keep a state, when it changes what the line says. The core republishes about every
     * three seconds while something plays, and its position moves at each — so does the
     * bitrate MPD reads at that instant, kept in the format: those ticks re-render
     * nothing, the format being compared as the line writes it.
     *
     * @param {object} state - PlayerState from the stream.
     * @returns {void}
     */
    _onState(state) {
        const key = AgChainLine.stateKey(state);
        if (key === this._key) return;
        this._key = key;
        this._state = state;
    }

    /**
     * What chainLine reads of a state, as one string.
     *
     * @param {object|null} state - PlayerState.
     * @returns {string} Equal for two states the line says the same of.
     */
    static stateKey(state) {
        return JSON.stringify([
            state?.playback_status ?? null,
            state?.source_name ?? null,
            (state?.signal_path ?? []).map(step => step?.label ?? null),
            // As written: the raw format carries MPD's instantaneous bitrate, which
            // the line does not show for a lossless track.
            formatLabel(state?.format),
            state?.active_output_id ?? null,
            (state?.outputs ?? []).map(o => [o.id, o.name, !!o.active, o.reachable]),
            state?.output_label ?? null,
            // What names the output of the thing shown, beside `outputs` (shownOutput): the
            // one it plays on, and a Roon zone of another room.
            state?.played_on ?? null,
            state?.zone_elsewhere ? state.zone_display_name ?? '' : null,
        ]);
    }

    /** @returns {void} Open the full-screen player on what plays now. */
    _open() {
        window.dispatchEvent(new CustomEvent('np-expand'));
    }

    render() {
        // Nothing before the first state: naming the chosen source alone, then the whole
        // chain a moment later, would read as a change.
        if (!this._state) return nothing;
        const line = chainLine(this._state, { source: this.sourceName, output: this.restOutput });
        if (!line) return nothing;
        const word = CHAIN_STATUS_WORDS[line.status];
        const last = line.steps.length - 1;
        return html`
            <button type="button"
                class="plain-btn ag-cl-line ${line.rest ? 'rest' : ''}"
                aria-label="${line.steps.join(' to ')}, ${word}${line.format ? `, ${line.format}` : ''}. Open the player"
                @click=${() => this._open()}>
                <span class="ag-cl-col">
                    <span class="ag-cl-path">
                        ${line.steps.map((step, i) => html`
                            ${i > 0 ? html`<svg class="ag-cl-arrow" viewBox="0 0 24 24" aria-hidden="true">${iconArrowRight}</svg>` : nothing}
                            <span class="ag-cl-step ${i > 0 && i < last ? 'mid' : last > 1 ? 'keep' : ''}">${step}</span>
                        `)}
                    </span>
                    <span class="ag-cl-state">
                        <span class="ag-cl-word ${line.status}">${word}</span>${line.format ? ` · ${line.format}` : ''}
                    </span>
                </span>
                <svg class="ag-cl-chevron" viewBox="0 0 24 24" aria-hidden="true">${iconChevronRight}</svg>
            </button>
        `;
    }
}

customElements.define('ag-chain-line', AgChainLine);
