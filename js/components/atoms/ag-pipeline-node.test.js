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

    it("writes Roon's track on the server in the player's own words: the rate alone", async () => {
        const out = await drawn('server', {
            now_playing: { title: 'So What', state: 'playing', source_format: '44.1kHz', volume: 32 },
        });
        expect(out).toContain('44.1kHz  32%');
    });

    it("writes a Roon DSD as the player does", async () => {
        const out = await drawn('server', {
            now_playing: { title: 'So What', state: 'playing', source_format: 'DSD | DSD64' },
        });
        expect(out).toContain('DSD | DSD64');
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
