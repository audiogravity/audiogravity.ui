/**
 * @module LatencyBands
 * @description The bands a latency falls in, as the latency test's histogram draws them. The
 * thresholds live here and nowhere else: the bars' colours and the legend that gives them both
 * read them (rule 9 — DRY; they were written in three places until 2026-10-26).
 */

/** Where each latency band starts, in microseconds; under the first is 'excellent'. */
export const LATENCY_BANDS = Object.freeze({ good: 50, average: 200, critical: 500 });

/**
 * The band a latency falls in.
 *
 * @param {number} us - A latency, in microseconds. What is not one — undefined, NaN — falls
 *   in the first band.
 * @returns {'excellent'|'good'|'average'|'critical'} The band, which names its bar's colour
 *   (css/themes.css): --latency-bar-<band> under 200 µs, --histogram-<band> from there.
 */
export function latencyBand(us) {
    if (!(us >= LATENCY_BANDS.good)) return 'excellent';
    if (us < LATENCY_BANDS.average) return 'good';
    if (us < LATENCY_BANDS.critical) return 'average';
    return 'critical';
}
