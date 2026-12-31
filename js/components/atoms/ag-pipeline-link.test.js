/**
 * Unit tests for ag-pipeline-link.js — what a link of the diagram writes.
 *
 * It could also write the sound card's latency and buffer fill, which the core only ever put
 * on links the diagram does not draw: nobody saw them, and they are gone. A core from before
 * still sends them.
 *
 * Covers:
 * 1. an active link writes the format it carries, and FULL RES when the core says so
 * 2. an inactive link, or one whose source has no format, writes nothing
 * 3. an older core's latency and buffer fill are not written
 */
import { describe, it, expect } from 'vitest';
import { render } from 'lit';
import { renderPipelineLink } from './ag-pipeline-link.js';

/** The words a USB link writes, drawn into an <svg> by Lit. */
function written(link = {}, format = { sample_rate: 96000, sample_bits: 24 }) {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    render(renderPipelineLink({
        sourceX: 0, sourceY: 0, targetX: 300, targetY: 0,
        active: true, link_type: 'physical', connector: 'usb-a', ...link,
    }, { format }), host);
    return [...host.querySelectorAll('text')].map((text) => text.textContent.trim());
}

describe('what a link writes', () => {
    it('is the format it carries', () => {
        expect(written()).toEqual(['24bit / 96kHz']);
    });

    it('is FULL RES above it when the cable carries it whole', () => {
        expect(written({ bitPerfect: true })).toEqual(['FULL RES', '24bit / 96kHz']);
    });

    it('is nothing when no sound flows, or its format is not known', () => {
        expect(written({ active: false })).toEqual([]);
        expect(written({}, null)).toEqual([]);
    });

    it('leaves out the latency and the buffer fill an older core sends', () => {
        expect(written({ latency_us: 45442, buffer_fill_percent: 90 })).toEqual(['24bit / 96kHz']);
    });
});
