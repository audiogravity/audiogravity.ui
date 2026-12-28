/**
 * @module AgFormatStrip
 * @description Audio format strip molecule.
 * Renders four cells: FORMAT, SAMPLE, BITRATE, CODEC from a FormatInfo object.
 * Hi-res cells (DSD, MQA, sample rate ≥ 88.2 kHz, never a lossy stream) are
 * highlighted with the accent colour.
 * The cells describe the track; under FORMAT, a DSD track says how it reaches the
 * DAC when that is not as DSD (ag-dsd-delivery: DoP, or converted to PCM).
 *
 * Renders nothing when all fields are absent — but for a source that named a format since
 * it is shown: its cells then read "—". Roon's comes a few seconds into each track, and the
 * buttons under the strip moved up and down at every one of them.
 *
 * @element ag-format-strip
 *
 * @prop {Object|null} format - FormatInfo: { format, sample_rate, bitrate, codec, dsd_delivery }
 * @prop {string|null} source - What the format is of (playKey in player-utils.js); null when
 *   nothing plays or is paused: an unknown format is then not drawn.
 *
 * @dependency css/components/format-strip.css
 * @dependency js/components/atoms/ag-dsd-delivery.js
 */
import { LitElement, html, nothing } from 'lit';
import { hiResLabel } from '../../player-utils.js';
import '../atoms/ag-dsd-delivery.js';

export class AgFormatStrip extends LitElement {
    static properties = {
        format: { type: Object },
        source: { type: String },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.format = null;
        this.source = null;
        /** The last source that named a format here. */
        this._namedBy = null;
    }

    /** Whether the format says anything. */
    get _known() {
        const { format, sample_rate, bitrate, codec } = this.format ?? {};
        return Boolean(format || sample_rate || bitrate || codec);
    }

    willUpdate() {
        if (this._known) this._namedBy = this.source;
    }

    render() {
        if (!this._known && !(this.source && this.source === this._namedBy)) return nothing;
        const fmt = this.format ?? {};
        const hi = hiResLabel(fmt) !== null;
        return html`
            <div class="ag-fms-strip">
                <div class="ag-fms-cell ${hi ? 'hi' : ''}">
                    <span class="ag-fms-label">Format</span>
                    <span class="ag-fms-value">${fmt.format ?? '—'}</span>
                    <ag-dsd-delivery .delivery=${fmt.dsd_delivery ?? null}></ag-dsd-delivery>
                </div>
                <div class="ag-fms-cell ${hi ? 'hi' : ''}">
                    <span class="ag-fms-label">Sample</span>
                    <span class="ag-fms-value">${fmt.sample_rate ?? '—'}</span>
                </div>
                <div class="ag-fms-cell">
                    <span class="ag-fms-label">Bitrate</span>
                    <span class="ag-fms-value">${fmt.bitrate ?? '—'}</span>
                </div>
                <div class="ag-fms-cell">
                    <span class="ag-fms-label">Codec</span>
                    <span class="ag-fms-value">${fmt.codec ?? '—'}</span>
                </div>
            </div>
        `;
    }
}

customElements.define('ag-format-strip', AgFormatStrip);
