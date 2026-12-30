/**
 * @module copyright-year
 * @description The year of the copyright line, under the app and under the sign-in page: the
 * current one, by the clock of the device showing it, so that nobody has to change it on
 * 1 January. A module of its own, with no import: the sign-in page loads none of the app's
 * formatters.
 */

/** The earliest year the line shows: a device whose clock went back to 1970 shows this one. */
const EARLIEST_YEAR = 2026;

/**
 * The year of the copyright line.
 *
 * @param {Date} [now] - The present.
 * @returns {number} The current year, never one before EARLIEST_YEAR.
 */
export function copyrightYear(now = new Date()) {
    return Math.max(EARLIEST_YEAR, now.getFullYear());
}
