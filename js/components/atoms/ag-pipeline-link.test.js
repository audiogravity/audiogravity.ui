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
 * 4. the colour of a playing link: its service's, its connector's, or none of its own for an
 *    analog cable — which a protocol or an app is not, whatever letters its name holds
 * 5. the diagram's legend gives each connector the colour it is drawn in
 */
import { describe, it, expect } from 'vitest';
import { render } from 'lit';
import { readStylesheet } from '../../test-utils.js';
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

/** The colour a playing link is drawn in. */
function strokeOf(link) {
    const host = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    render(renderPipelineLink({ sourceX: 0, sourceY: 0, targetX: 300, targetY: 0, active: true, ...link }), host);
    return host.querySelector('.link-path').getAttribute('style').match(/stroke: ([^;]+);/)[1];
}

describe('the colour of a playing link', () => {
    it('to a network speaker is its service\'s, AirPlay as UPnP and Cast', () => {
        // "airplay" contains "air", a connector of the analog list: its link was drawn grey.
        for (const connector of ['upnp', 'cast', 'airplay']) {
            expect(strokeOf({ link_type: 'network', connector, flow_color: '#06b6d4' }), connector).toBe('#06b6d4');
        }
    });

    it('from a controller is amber, whatever the app is called', () => {
        for (const connector of ['Roon Remote', 'AirPlay', 'Jackson Remote']) {
            expect(strokeOf({ link_type: 'control', connector }), connector).toBe('var(--color-warning)');
        }
    });

    it('over an analog cable is neutral, whatever plays', () => {
        for (const connector of ['rca', 'XLR', 'din 5 pin', 'banana', 'jack', 'spk', 'air']) {
            expect(strokeOf({ link_type: 'physical', connector, flow_color: '#06b6d4' }), connector).toBe('var(--text-secondary)');
        }
    });

    it('over a digital cable is its service\'s, or its connector\'s when none is named', () => {
        expect(strokeOf({ link_type: 'physical', connector: 'usb-a', flow_color: '#06b6d4' })).toBe('#06b6d4');
        expect(strokeOf({ link_type: 'physical', connector: 'usb-a' })).toBe('var(--color-info)');
    });

    it('is the one the legend gives its connector', () => {
        // The legend had XLR in purple, which no cable was ever drawn in.
        const NAMED = { Optical: 'optical', Toslink: 'toslink', USB: 'usb-b', RJ45: 'rj45',
            RCA: 'rca', XLR: 'xlr', DIN: 'din', Banana: 'banana', Speaker: 'spk' };
        const source = readStylesheet('js', 'components', 'organisms', 'ag-audio-pipeline.js');
        const section = source.split('Links — Physical Connector')[1].split('Device Nodes')[0];
        const items = [...section.matchAll(/style="background: ([^;]+);"><\/div>\s*<span>([^<]+)<\/span>/g)];
        const colourOf = (name) => items.find(([, , words]) => new RegExp(`\\b${name}\\b`, 'i').test(words))?.[1];
        const shown = Object.keys(NAMED).map((name) => [name, colourOf(name)]);
        expect(shown).toEqual(Object.entries(NAMED).map(([name, connector]) => [name, strokeOf({ link_type: 'physical', connector })]));
    });
});
