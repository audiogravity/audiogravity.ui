/**
 * Unit tests for ag-format-strip.js — which cells it highlights as hi-res, how a DSD track
 * reaches the DAC, and when it is there at all.
 */
import { describe, it, expect, afterEach } from 'vitest';
import './ag-format-strip.js';

/** Mount the strip with a FormatInfo and return its highlighted cells' labels. */
async function highlighted(format) {
    const el = document.createElement('ag-format-strip');
    el.format = format;
    document.body.appendChild(el);
    await el.updateComplete;
    return [...el.querySelectorAll('.ag-fms-cell.hi .ag-fms-label')].map((l) => l.textContent.trim());
}

describe('ag-format-strip — the hi-res highlight', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    it('highlights the format and the rate of a hi-res file', async () => {
        expect(await highlighted({ format: '24bit', sample_rate: '96kHz', bitrate: '4608kbps', codec: 'FLAC' }))
            .toEqual(['Format', 'Sample']);
    });

    it('highlights nothing for a lossy stream, whatever its rate', async () => {
        expect(await highlighted({ format: 'Lossy', sample_rate: '96kHz', bitrate: '256kbps', codec: 'AAC' }))
            .toEqual([]);
    });
});

describe('ag-format-strip — how a DSD track reaches the DAC', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    /** Mount the strip and return the FORMAT cell's text, tag included. */
    async function formatCell(format) {
        const el = document.createElement('ag-format-strip');
        el.format = format;
        document.body.appendChild(el);
        await el.updateComplete;
        const tag = el.querySelector('ag-dsd-delivery');
        await tag?.updateComplete;
        return el.querySelector('.ag-fms-cell').textContent.replace(/\s+/g, ' ').trim();
    }

    const DSD128 = { format: 'DSD128', sample_rate: '5.6MHz', bitrate: '11.3Mbps', codec: 'DSD' };

    it('says nothing more when the DAC receives DSD', async () => {
        expect(await formatCell({ ...DSD128, dsd_delivery: 'native' })).toBe('Format DSD128');
    });

    it('warns under the format when the DSD was converted to PCM', async () => {
        expect(await formatCell({ ...DSD128, dsd_delivery: 'pcm' })).toBe('Format DSD128 Converted to PCM');
    });

    it('tags DoP under the format', async () => {
        expect(await formatCell({ ...DSD128, dsd_delivery: 'dop' })).toBe('Format DSD128 DoP');
    });
});

describe('ag-format-strip — from one track to the next', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    const CD = { format: '16bit', sample_rate: '44.1kHz', bitrate: '1411kbps', codec: 'ALAC' };
    const SHOWN = ['16bit', '44.1kHz', '1411kbps', 'ALAC'];
    const DASHES = ['—', '—', '—', '—'];
    const SALON = 'src_mono-sgen z-salon';

    /** A strip on the page, and what its cells read after each new format: null when it is not drawn. */
    function strip() {
        const el = document.createElement('ag-format-strip');
        document.body.appendChild(el);
        return async (format, source) => {
            Object.assign(el, { format, source });
            await el.updateComplete;
            const values = [...el.querySelectorAll('.ag-fms-value')].map((v) => v.textContent);
            return values.length ? values : null;
        };
    }

    // What Roon plays on the box's own output has a rate, and nothing more until Roon names
    // the track; a source may know any of them alone.
    it.each(['format', 'sample_rate', 'bitrate', 'codec'])('is drawn for a %s alone', async (cell) => {
        expect(await strip()({ [cell]: CD[cell] }, SALON))
            .toEqual(Object.keys(CD).map((name) => (name === cell ? CD[name] : '—')));
    });

    it('keeps its place while the format of the next track is not known yet', async () => {
        const reads = strip();
        expect(await reads(CD, SALON)).toEqual(SHOWN);
        expect(await reads(null, SALON)).toEqual(DASHES);
        expect(await reads({ format: null, sample_rate: null, bitrate: null, codec: null }, SALON)).toEqual(DASHES);
        expect(await reads({ ...CD, codec: 'FLAC' }, SALON)).toEqual(['16bit', '44.1kHz', '1411kbps', 'FLAC']);
    });

    it('is not drawn for a source that has named no format', async () => {
        const reads = strip();
        expect(await reads(null, SALON)).toBeNull();
        expect(await reads(CD, SALON)).toEqual(SHOWN);
        // Another room, whose format nothing may ever name.
        expect(await reads(null, 'src_mono-sgen z-bureau')).toBeNull();
        expect(await reads(null, SALON)).toEqual(DASHES);
    });

    it('is not drawn once nothing plays', async () => {
        const reads = strip();
        expect(await reads(CD, SALON)).toEqual(SHOWN);
        expect(await reads(null, null)).toBeNull();
    });

    it('goes by the format alone when it is told no source', async () => {
        const reads = strip();
        expect(await reads(CD, undefined)).toEqual(SHOWN);
        expect(await reads(null, undefined)).toBeNull();
    });
});
