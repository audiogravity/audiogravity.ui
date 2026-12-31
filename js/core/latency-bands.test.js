/**
 * Unit tests for js/core/latency-bands.js — the bands a latency falls in.
 *
 * The thresholds were written in three places, and in the legends as text as well: a
 * threshold moved in one place would have left the others, and their legends, behind.
 *
 * Covers:
 * 1. each threshold opens its band; what is not a figure falls in the first one
 * 2. the latency test reads the bands, and writes no threshold of its own
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { LATENCY_BANDS, latencyBand } from './latency-bands.js';

describe('latencyBand', () => {
    it('puts each threshold in the band it opens', () => {
        expect([0, 49, 50, 199, 200, 499, 500, 5000].map(latencyBand))
            .toEqual(['excellent', 'excellent', 'good', 'good', 'average', 'average', 'critical', 'critical']);
    });

    it('puts what is not a latency in the first band', () => {
        // In 'critical' it would have been drawn in red.
        expect([undefined, null, NaN, 'x'].map(latencyBand)).toEqual(['excellent', 'excellent', 'excellent', 'excellent']);
    });

    it('starts the bands where the legend says', () => {
        expect(LATENCY_BANDS).toEqual({ good: 50, average: 200, critical: 500 });
    });
});

describe('the reader of the bands', () => {
    it('writes no threshold of its own', () => {
        const source = readFileSync('js/components/organisms/ag-latency-test.js', 'utf8');
        expect(source).toContain('latencyBand(');
        // No comparison against a threshold…
        expect(source).not.toMatch(/latency(_us|Us)\s*(>=|<=|>|<)\s*\d/);
        // …and none written out in the legend.
        expect(source).not.toMatch(/\b(50|200|500)\s*[–-]\s*(200|500)\b|[<≥]\s*(50|500)\s*µs/);
    });
});
