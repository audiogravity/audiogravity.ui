/**
 * Unit tests for ag-pipeline-node.js — the format a service row of the diagram writes.
 */
import { describe, it, expect } from 'vitest';
import { serviceFormatLabel } from './ag-pipeline-node.js';

describe('serviceFormatLabel', () => {
    it('writes the bit depth of a lossless file', () => {
        expect(serviceFormatLabel({ format: 'FLAC', sample_bits: 24, sample_rate: 96000, bitrate: 2304 }))
            .toBe('FLAC 24/96k');
    });

    it('writes the bitrate of a lossy stream, which has no bit depth', () => {
        // The core sends no sample_bits for MP3, AAC, Ogg or Opus.
        expect(serviceFormatLabel({ format: 'MP3', sample_bits: null, sample_rate: 44100, bitrate: 128 }))
            .toBe('MP3 128k/44.1k');
    });

    it('keeps what it has when part of it is missing', () => {
        expect(serviceFormatLabel({ format: 'AAC', sample_rate: 48000 })).toBe('AAC 48k');
        expect(serviceFormatLabel({ format: 'MP3', bitrate: 128 })).toBe('MP3 128k');
        expect(serviceFormatLabel({ format: 'ALAC' })).toBe('ALAC');
    });

    it('writes nothing when nothing is known', () => {
        expect(serviceFormatLabel(null)).toBeNull();
        expect(serviceFormatLabel({})).toBeNull();
        expect(serviceFormatLabel({ title: 'Seul', source_format: null })).toBeNull();
    });

    it.each([
        ['ALAC | 16bit | 44.1kHz', 'ALAC 16/44.1k'],
        ['FLAC | 24bit | 96kHz', 'FLAC 24/96k'],
        ['MP3 | 44.1kHz', 'MP3 44.1k'],
        ['AAC | 256kbps | 48kHz', 'AAC 256k/48k'],
        ['16bit | 44.1kHz', '16/44.1k'],
        ['44.1kHz', '44.1k'],
        ['ALAC', 'ALAC'],
        ['DSD | DSD64', 'DSD64'],
        ['DSD', 'DSD'],
    ])('writes the player\'s "%s" as the other rows are written', (composed, row) => {
        expect(serviceFormatLabel({ title: 'Seul', source_format: composed })).toBe(row);
    });
});

describe('renderPipelineNode — the format a device node writes', () => {
    /** The flattened markup of a device node of the given type and metadata. */
    async function drawn(deviceType, metadata, internalServices = []) {
        const { renderPipelineNode } = await import('./ag-pipeline-node.js');
        const { flat } = await import('../../test-utils.js');
        return flat(renderPipelineNode({
            id: 'dev', type: 'device', device_type: deviceType, name: 'Box', status: 'active',
            inputs: [], outputs: [], internal_services: internalServices, metadata,
        }));
    }

    it.each([
        ['44.1kHz', '44.1k'], ['16bit | 44.1kHz', '16/44.1k'], ['ALAC | 16bit | 44.1kHz', 'ALAC 16/44.1k'],
        ['DSD | DSD64', 'DSD64'],
    ])("writes Roon's track on the server with the player's format: %s", async (player, box) => {
        const out = await drawn('server', {
            now_playing: { title: 'So What', state: 'playing', source_format: player, volume: 32 },
        });
        expect(out).toContain(`${box}  32%`);
    });

    it("writes the format of what the box's Roon Server plays in another room on its row", async () => {
        const out = await drawn('streamer', {
            service_now_playing: { roonserver: { title: 'Seul', state: 'playing', volume: 45,
                                                 source_format: 'ALAC | 16bit | 44.1kHz' } },
        }, [{ id: 'roonserver', label: 'Roon Server', status: 'active' }]);
        expect(out).toContain('ALAC 16/44.1k');
    });

    it('composes no format of its own for the server: a codec there was a guess', async () => {
        // The fields a service row composes from wrote "FLAC 16/44.1k" here, where the
        // player read 32 bits for the same play.
        const out = await drawn('server', {
            now_playing: { title: 'So What', state: 'playing', format: 'FLAC', sample_bits: 16,
                           sample_rate: 44100, volume: 32 },
        });
        expect(out).not.toContain('FLAC');
        expect(out).toContain('32%');
    });

    it("writes a lossy stream's bitrate on the service row that plays it", async () => {
        const out = await drawn('streamer', {
            service_now_playing: { mpd: { title: 'Nawwâr', state: 'playing', format: 'MP3',
                                          sample_bits: null, sample_rate: 44100, bitrate: 128 } },
        }, [{ id: 'mpd', label: 'MPD', active: true }]);
        expect(out).toContain('MP3 128k/44.1k');
    });
});

describe('renderPipelineNode — a track stops before the format of its line', () => {
    const LONG = { title: 'The Dark Side of the Moon', artist: 'Pink Floyd, London 1973', state: 'playing' };

    /** The texts of a box, each with where it starts or ends, and the size of its letters. */
    async function texts(deviceType, metadata, internal_services = []) {
        const { renderPipelineNode } = await import('./ag-pipeline-node.js');
        const { render, html } = await import('lit');
        const host = document.createElement('div');
        render(html`<svg>${renderPipelineNode({ id: 'dev', type: 'device', device_type: deviceType, name: 'Box',
            status: 'active', inputs: [], outputs: [], internal_services, metadata })}</svg>`, host);
        return [...host.querySelectorAll('text')].map((t) => ({ x: Number(t.getAttribute('x')),
            fromTheEnd: /text-anchor: end/.test(t.getAttribute('style')), text: t.textContent.trim() }));
    }

    /** Where a line stops and where the text at its right end begins, at the widest letters measured. */
    const edges = (line, end) => [line.x + line.text.length * 4.9, end.x - end.text.length * 5.6];

    it.each([
        ['mpd', { ...LONG, format: 'FLAC', sample_bits: 24, sample_rate: 192000 }],
        ['roonserver', { ...LONG, source_format: 'ALAC | 16bit | 44.1kHz' }],
    ])('on the row of a service: %s', async (id, playing) => {
        const drawn = await texts('streamer', { service_now_playing: { [id]: playing } },
            [{ id, label: id, status: 'active' }]);
        const track = drawn.find((t) => t.text.startsWith('The Dark'));
        const [stops, begins] = edges(track, drawn.find((t) => /k$/.test(t.text) && t.fromTheEnd));
        expect(track.text).toMatch(/…$/);
        expect(stops).toBeLessThan(begins);
    });

    it.each(['16bit | 44.1kHz', 'ALAC | 24bit | 192kHz'])('on the server, both its lines: %s', async (format) => {
        const drawn = await texts('server', { now_playing: { ...LONG, source_format: format, volume: 100 } });
        const end = drawn.find((t) => t.text.endsWith('100%'));
        for (const start of ['The Dark', 'Pink Floyd']) {
            const [stops, begins] = edges(drawn.find((t) => t.text.startsWith(start)), end);
            expect(stops).toBeLessThan(begins);
        }
    });

    it.each([
        ['Miles D.', 'So What — Miles D.'],
        [null, 'So What'],
    ])('is written whole when it fits, its artist known or not: %s', async (artist, line) => {
        const drawn = await texts('streamer', { service_now_playing: { mpd: {
            title: 'So What', artist, state: 'playing', format: 'FLAC', sample_bits: 24, sample_rate: 96000 } } },
            [{ id: 'mpd', label: 'MPD', status: 'active' }]);
        expect(drawn.map((t) => t.text)).toContain(line);
    });
});
