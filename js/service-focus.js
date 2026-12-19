/**
 * @module ServiceFocus
 * @description Open the Services tab on one service's tile — where an input of the
 * library that is switched off leads: its software is started there.
 *
 * The Services tab is built the first time it opens (common.js, lazyLoadTabContent),
 * and its list arrives after that. So the request is KEPT until the page has its list
 * and takes it, rather than only announced by an event the page may not be there to
 * hear. The event is for a page already built: it shows the tile without waiting for a
 * list it already has.
 *
 * It is kept for a while only (SERVICE_FOCUS_TTL_MS): a list that never came, the core
 * not answering, would otherwise show the tile whenever it next arrived, long after the
 * tap and to someone doing something else.
 */

/** The window event that tells a Services page already built that a tile is asked for. */
export const SERVICE_FOCUS_EVENT = 'service-focus';

/**
 * How long a request waits for the Services page to take it, in milliseconds.
 *
 * Measured on 2026-12-19 in Chromium against the x86 dev box: 270 to 341 ms from the
 * tap to the tile shown, the tab built for it (three runs, 7 services). The page reads
 * its services one after another, so a slower box, more services or a phone far from
 * the box stretch that time; 30 s leaves them a wide margin.
 * @type {number}
 */
export const SERVICE_FOCUS_TTL_MS = 30_000;

/** The unit asked for and when (performance.now(), monotonic), until the page takes it. */
let pending = null;

/**
 * The unit still asked for: a request older than SERVICE_FOCUS_TTL_MS is dropped here.
 *
 * @returns {?string} The unit, or null when none is asked for.
 */
function current() {
    if (pending && performance.now() - pending.at > SERVICE_FOCUS_TTL_MS) pending = null;
    return pending?.unit ?? null;
}

/**
 * Open the Services tab on the tile of a systemd unit.
 *
 * @param {string} unit - The service's systemd unit, as the Services page lists it:
 *   `shairport-sync.service`.
 * @returns {void}
 */
export function openServiceTile(unit) {
    if (!unit) return;
    pending = { unit, at: performance.now() };
    window.dispatchEvent(new CustomEvent(SERVICE_FOCUS_EVENT));
    document.querySelector('ag-tabs')?.selectTab('services');
}

/**
 * The unit asked for, left where it is.
 *
 * @returns {?string} The unit, or null when none is asked for or the request has expired.
 */
export function peekServiceFocus() {
    return current();
}

/**
 * Take the unit asked for: the next call answers null, so a tile is shown once.
 *
 * @returns {?string} The unit, or null when none is asked for or the request has expired.
 */
export function takeServiceFocus() {
    const unit = current();
    pending = null;
    return unit;
}
