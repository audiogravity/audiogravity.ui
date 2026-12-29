/**
 * @module LitUtils
 * @description Shared utility functions for Lit components to avoid duplication.
 */
import { html, nothing } from 'lit';
import { API_BASE_URL, DATE_NAMES_LOCALE } from '../core/config.js';
import { isNetworkError } from '../net-errors.js';

/** The latest {@link loadWithState} call of each host: only that one settles its state. */
const latestLoad = new WeakMap();

/**
 * Run an async function while toggling `host._loading` (and resetting
 * `host._error` to null). On failure, the error is logged to the console
 * AND its message is stored in `host._error`. Components that don't render
 * `_error` still get the console trace — failures are never silent.
 *
 * Calls can overlap — a list read again after an action while an earlier read is
 * still out, a reader who changes pill twice. Only the latest call of a host
 * settles `_loading` and `_error`: an earlier one that ends first used to clear
 * `_loading` while the latest was still out, and one that failed late wrote its
 * error over the latest's success. An overtaken failure is still logged.
 *
 * The data is the caller's to drop: `fn` gets `isLatest()`, true while no later
 * call has been made for the same host. Checked where the answer comes back, it
 * keeps an older answer arriving last from writing over a newer one (the queue).
 *
 * Browse and Search keep tokens of their own instead: a wait that comes before the read, a
 * search let go with none after it, are no later call here.
 *
 * `_loading` says a read is out, not that there is nothing to show: a view that
 * already shows a list keeps it on screen while the list is read again, and puts
 * up "Loading…" only while it has nothing to show (the queue, the outputs, the
 * sources). Blanking it at every read made the list flash, and threw away the
 * reader's place in it.
 *
 * @template T
 * @param {object} host - Lit element instance.
 * @param {(isLatest: () => boolean) => Promise<T>} fn - Async work to run.
 * @returns {Promise<T|undefined>} Result of `fn`, or undefined on failure.
 */
export async function loadWithState(host, fn) {
    const call = {};
    latestLoad.set(host, call);
    const isLatest = () => latestLoad.get(host) === call;
    host._loading = true;
    host._error   = null;
    try {
        return await fn(isLatest);
    } catch (e) {
        console.error(`[${host.localName ?? 'host'}]`, e);
        if (isLatest()) host._error = e?.message ?? String(e);
    } finally {
        if (isLatest()) host._loading = false;
    }
}

/**
 * Wrap an ag-icons.js icon (the inner SVG content) in a sized `<svg>` element.
 * Centralises the `<svg viewBox="0 0 24 24">…</svg>` boilerplate otherwise
 * repeated across components, with the Lucide stroke convention of the icon set.
 * @param {import('lit').SVGTemplateResult} icon - An icon export from ag-icons.js.
 * @param {object} [opts]
 * @param {string} [opts.size='1em'] - width/height of the SVG.
 * @returns {import('lit').TemplateResult}
 */
export function svgIcon(icon, { size = '1em' } = {}) {
    return html`<svg viewBox="0 0 24 24" width=${size} height=${size} fill="none"
        stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`;
}

/**
 * The one markup of the library's small icon buttons — the ★ Favorites toggle, the
 * "+ queue" and "Add to playlist" — so the three read as one set and change as one.
 * Their look (row, cover overlay, player) is the class; the icon is the only other
 * difference.
 *
 * @param {object} o
 * @param {string} o.cls - Button class: its look and its place.
 * @param {string} o.label - aria-label.
 * @param {*} o.icon - The icon's svg`` paths, from ag-icons.js.
 * @param {(e: Event) => void} [o.onClick] - Click handler. Omitted, the click is left
 *   to a listener on the host element (the "+ queue" is used that way).
 * @param {string} [o.fill='none'] - Fill of the drawing: the ★ fills itself when on.
 * @returns {import('lit').TemplateResult}
 */
export function libIconButton({ cls, label, icon, onClick, fill = 'none' }) {
    return html`
        <button class=${cls} aria-label=${label} @click=${onClick ?? nothing}>
            <svg viewBox="0 0 24 24" fill=${fill} stroke="currentColor" stroke-width="2"
                stroke-linecap="round" stroke-linejoin="round">${icon}</svg>
        </button>
    `;
}

/**
 * Dispatch a bubbling CustomEvent from an element.
 * @param {Element} el - Dispatch target
 * @param {string} type - Event type
 * @param {object} [detail] - Optional event detail payload
 */
export const emit = (el, type, detail) => {
    el.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }));
};

/**
 * Build a cover-art URL from a cover token.
 * All tokens are resolved server-side via the cover proxy endpoint, regardless
 * of source (MPD, Roon, UPnP, AirPlay…). The backend handles fetch, caching
 * and MusicBrainz/iTunes fallback. No credential: an `<img>` sends no header, and the
 * endpoint is one of the core's public paths (core/auth.py).
 * @param {string|null|undefined} token - Opaque cover token (e.g. "mb:artist:album", "url:http://…")
 * @returns {string} Absolute proxy URL or empty string when no token
 */
export const coverUrl = (token) => {
    if (!token) return '';
    // encodeURIComponent leaves ' unencoded; encode it to %27 so it doesn't
    // break CSS url('...') strings when the token contains apostrophes.
    const encoded = encodeURIComponent(token).replace(/'/g, '%27');
    return `${API_BASE_URL}/audio_pipeline/cover?token=${encoded}`;
};

/**
 * Pick which cover token a player should display as primary for an item.
 *
 * Default canonical layout: **track cover wins** when both a track cover
 * and a station logo are present. The station logo is the fallback when
 * no track cover exists (typical for a freshly-started radio stream
 * before ICY metadata has been parsed and resolved).
 *
 * The fullscreen player uses ``swapped=true`` to flip primary and
 * secondary (its dual-cover swap affordance). The mini player wants the
 * station logo as primary in radio mode, so it passes ``preferStation``.
 *
 * @param {object}  item                       NowPlayingItem or PlayerState.
 * @param {object}  [opts]
 * @param {boolean} [opts.swapped=false]       Flip the canonical primary / secondary when both tokens exist.
 * @param {boolean} [opts.preferStation=false] Treat the station logo as canonical (mini-player behaviour).
 * @returns {string|null}
 */
export const pickPrimaryCoverToken = (item, { swapped = false, preferStation = false } = {}) => {
    if (!item) return null;
    const station = item.station_logo_token;
    const track   = item.cover_token;
    if (station && track) {
        const stationIsPrimary = preferStation !== swapped;
        return stationIsPrimary ? station : track;
    }
    return track || station || null;
};

/**
 * A bare ISO date (`YYYY-MM-DD`) as a Date at its local midnight, so that the day never
 * moves.
 *
 * `new Date('2026-12-31')` is parsed as **UTC midnight**, and `toLocaleDateString()` then
 * renders it in the viewer's timezone — so it reads 30/12/2026 anywhere west of Greenwich.
 * Constructed in local time from the parts instead. The one reading of such a date: the
 * licence's end (fmtIsoDate) and the listening history's days (stats-format.js) use it.
 *
 * @param {string|null|undefined} iso - A date-only string, `YYYY-MM-DD`.
 * @returns {Date|null} The day, or null when the string is not a bare date.
 */
export const localDay = (iso) => {
    const [y, m, d] = String(iso || '').split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
};

/**
 * Format a bare ISO date (`YYYY-MM-DD`) for display, without shifting the day.
 *
 * The core compares licence expiry against the UTC date: parsed as UTC midnight, the
 * interface would have announced the end a day before the core enforced it (localDay).
 *
 * @param {string|null|undefined} iso - A date-only string, `YYYY-MM-DD`.
 * @returns {string} The same calendar day, formatted for the viewer, or '' when absent.
 */
export const fmtIsoDate = (iso) => {
    if (!iso) return '';
    const day = localDay(iso);
    return day ? day.toLocaleDateString() : String(iso);   // not a bare date — show it as authored
};

/**
 * Human label for a licence plan.
 *
 * Written out inline in three components, which is why a fix to one of them left the other
 * two saying "Trial" to a paying customer. The licence server stamps `"trial"` on every
 * document carrying an end date, including one sold for a year, so the raw value is not a
 * plan name — the core translates it to `"term"`, and older responses still carry `"trial"`.
 * Both are handled here so no call site has to know.
 *
 * @param {string|null|undefined} plan - `plan` from the core, or the licence server's raw type.
 * @param {string|null|undefined} expiresAt - The end date, when there is one.
 * @param {string} [versionScope='1'] - Major version the licence covers.
 * @returns {string} A label fit to show a customer.
 */
export const planLabel = (plan, expiresAt, versionScope = '1') => {
    if (plan === 'lifetime') return `Perpetual · v${versionScope}.x`;
    if (plan === 'term' || (plan === 'trial' && expiresAt)) {
        return expiresAt ? `Time-limited · until ${fmtIsoDate(expiresAt)}` : 'Time-limited';
    }
    return plan || '—';
};

/**
 * What the two key windows (activation, verification) answer when the license server knows no
 * such key for this box. The server never says which it is — a wrong key, or one tied to
 * another box — so the sentence covers both, and names the way out of the second: only
 * support moves a license. The manual quotes its first sentence.
 * @type {string}
 */
export const KEY_NOT_FOUND = 'No license found for this key on this device. '
    + 'If you activated it on another machine, write to support to move it here.';

/**
 * Whether a bare ISO date (`YYYY-MM-DD`) is already past, compared in UTC.
 *
 * UTC because that is what the core compares against; a local comparison would disagree with
 * it for part of every day.
 *
 * @param {string|null|undefined} iso - A date-only string, `YYYY-MM-DD`.
 * @returns {boolean} True when the day has passed.
 */
export const isPast = (iso) => {
    if (!iso) return false;
    const today = new Date().toISOString().slice(0, 10);
    return String(iso) < today;
};

/**
 * Format seconds as M:SS string.
 * Returns '--:--' for null / undefined / NaN inputs.
 * @param {number|null|undefined} secs
 * @returns {string}
 */
export const fmtDuration = (secs) => {
    if (secs == null || isNaN(secs)) return '--:--';
    const s = Math.max(0, Math.floor(secs));
    return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
};

/**
 * A track's title for display — what a row shows when the source declared none
 * (an empty or missing title), so the line never stands blank.
 * @param {{title?: string|null}|null|undefined} track - A queue item, a listen…
 * @returns {string}
 */
export const trackTitle = (track) => track?.title || 'Unknown track';

/**
 * Format network or disk transfer rates
 * @param {number} rate - Rate in MB/s
 * @returns {string} Formatted string with unit
 */
export const formatRate = (rate) => {
    if (typeof rate !== 'number') return '0.0 MB/s';
    if (rate >= 1000) return `${(rate / 1000).toFixed(1)} GB/s`;
    if (rate >= 1) return `${rate.toFixed(1)} MB/s`;
    if (rate >= 0.001) return `${(rate * 1024).toFixed(0)} KB/s`;
    return `${(rate * 1024).toFixed(1)} KB/s`;
};

/**
 * Determine activity level for CPU usage of a single service (%)
 * Adapted for individual audio service context
 * @param {number} cpu - CPU usage percentage
 * @returns {string} 'high', 'medium', or 'low'
 */
export const getActivityLevelForCPU = (cpu) => {
    if (typeof cpu !== 'number') return 'low';
    // High: > 20% (DSP processing, upsampling, multiple streams)
    if (cpu > 20) return 'high';
    // Medium: > 5% (active streaming, normal playback)
    if (cpu > 5) return 'medium';
    // Low: ≤ 5% (idle or minimal activity)
    return 'low';
};

/**
 * Determine activity level for memory usage of a single service (MB)
 * Adapted for individual audio service context
 * @param {number} mem - Memory usage in MB
 * @returns {string} 'high', 'medium', or 'low'
 */
export const getActivityLevelForMemory = (mem) => {
    if (typeof mem !== 'number') return 'low';
    // High: > 100 MB (large buffers, cache, or multiple streams)
    if (mem > 100) return 'high';
    // Medium: > 30 MB (active streaming with normal buffers)
    if (mem > 30) return 'medium';
    // Low: ≤ 30 MB (idle or minimal footprint)
    return 'low';
};

/**
 * Determine activity level for network/disk rates (MB/s)
 * Adapted for audio streaming context
 * @param {number} rate - Rate in MB/s
 * @returns {string} 'high', 'medium', or 'low'
 */
export const getActivityLevelForRate = (rate) => {
    if (typeof rate !== 'number') return 'low';
    // High: > 5 MB/s (multiple Hi-Res streams or heavy I/O)
    if (rate > 5) return 'high';
    // Medium: > 1 MB/s (active streaming, FLAC or Hi-Res)
    if (rate > 1) return 'medium';
    // Low: ≤ 1 MB/s (idle, compressed audio, or single stream)
    return 'low';
};
/**
 * Safely format a number to fixed decimal places
 * @param {number|null|undefined} value - Value to format
 * @param {number} decimals - Number of decimal places (default: 1)
 * @param {string} fallback - Fallback value if input is invalid (default: '--')
 * @returns {string} Formatted number or fallback
 */
export const safeToFixed = (value, decimals = 1, fallback = '--') => {
    if (value === null || value === undefined || isNaN(value)) {
        return fallback;
    }
    try {
        return Number(value).toFixed(decimals);
    } catch (e) {
        return fallback;
    }
};

/**
 * Format memory size in MB to human-readable format
 * @param {number} memoryMb - Memory in megabytes
 * @returns {string} Formatted memory string (e.g., "512 MB", "1.5 GB")
 */
export const formatMemory = (memoryMb) => {
    if (memoryMb === null || memoryMb === undefined || isNaN(memoryMb)) {
        return '--';
    }
    if (memoryMb < 1024) {
        return `${memoryMb.toFixed(0)} MB`;
    }
    return `${(memoryMb / 1024).toFixed(1)} GB`;
};

/**
 * Format uptime in seconds to human-readable format
 * @param {number} seconds - Uptime in seconds
 * @returns {string} Formatted uptime (e.g., "2d 5h", "3h 45m", "30m")
 */
export const formatUptime = (seconds) => {
    if (seconds === null || seconds === undefined || isNaN(seconds)) {
        return '--';
    }

    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const mins = Math.floor((seconds % 3600) / 60);

    if (days > 0) {
        return `${days}d ${hours}h`;
    } else if (hours > 0) {
        return `${hours}h ${mins}m`;
    } else {
        return `${mins}m`;
    }
};

/**
 * The time a chart's window covers, as written beside it.
 * @param {number} ms - Milliseconds from its oldest to its newest measurement.
 * @returns {string} e.g. "10m", "1h 5m", "<1m", or '' when nothing is covered yet.
 */
export const formatWindowSpan = (ms) => {
    if (!(ms > 0)) return '';
    const seconds = ms / 1000;
    return seconds < 60 ? '<1m' : formatUptime(seconds);
};

/**
 * Whether a throttled core's frequency is a figure to hide: the speed Linux asked for,
 * not the one the processor runs at.
 *
 * The core marks a core throttled from one of two sources (core/cpu_throttle.py). A
 * processor that counts its slowdowns — Intel's — reports a measured speed, which a
 * throttle lowers: 2.18 to 2.40 GHz read under a 2.7 GHz request on an i5 (2026-10-26),
 * a figure worth keeping. A processor with no counter (`throttle_count` null) is marked
 * only by a Raspberry Pi's power-supply alarm, and its figure is then the speed asked
 * for: 1800 MHz read while a Pi 4 short of power ran at 600 (2026-10-26).
 *
 * @param {boolean} throttled - The core was throttled since the previous monitoring tick.
 * @param {number|null|undefined} throttleCount - The core's throttle count; null where the
 *     processor exposes none.
 * @returns {boolean}
 */
export const slowedBySupply = (throttled, throttleCount) =>
    throttled === true && (throttleCount === null || throttleCount === undefined);

/**
 * A processor's speed, as the Performance tab writes it.
 *
 * @param {number|null|undefined} mhz - The frequency the box reported, in MHz.
 * @param {boolean} [slowed=false] - The figure is not the processor's speed right now
 *     (slowedBySupply): the tab says "Slowed down" instead of a figure that is wrong.
 * @returns {string} "Slowed down", the speed ("1800 MHz"), or "N/A" when none is known.
 */
export const formatCpuFrequency = (mhz, slowed = false) => {
    if (slowed) return 'Slowed down';
    return typeof mhz === 'number' && Number.isFinite(mhz) ? `${mhz.toFixed(0)} MHz` : 'N/A';
};

/**
 * A date with its day or month named, in the interface's English (DATE_NAMES_LOCALE) whatever
 * the browser's language: the one place the interface names a day or a month, every other
 * date of it written in digits alone (js/date-names.test.js). Date fields only: a time beside
 * them is fmtTime's, in the browser's conventions — British English would have put an
 * American browser on a 24-hour clock, and its hourCycle wrote `pm` where the browser
 * writes `PM` (code review, 2026-10-27; measured in Chromium).
 *
 * @param {Date} date - A valid date.
 * @param {Intl.DateTimeFormatOptions} options - The date fields to write.
 * @returns {string} e.g. `Mon 12 Oct`, `October 2026`.
 */
export function fmtDateNames(date, options) {
    return date.toLocaleDateString(DATE_NAMES_LOCALE, options);
}

/**
 * A time of day in the browser's own conventions: `17:45`, `05:45 PM`.
 *
 * @param {Date} date - A valid date.
 * @returns {string}
 */
export function fmtTime(date) {
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/**
 * How many calendar days lie between a date and now: 0 the same day, 1 the day before — from
 * midnight to midnight, not in spans of 24 hours, which made a configuration file saved at
 * 23:50 read "today" at 00:10 (code review, 2026-10-27).
 *
 * @param {Date} date - A valid date.
 * @param {Date} [now] - The present.
 * @returns {number} Negative for a day to come.
 */
export function calendarDaysAgo(date, now = new Date()) {
    const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return Math.round((startOf(now) - startOf(date)) / 86_400_000);
}

/**
 * A moment as the interface writes it: `27 Oct, 17:45`, the year added when it is not this
 * one's (`27 Oct 2025, 17:45`), the time in the browser's clock. The test histories wrote it
 * in the browser's language, each with a copy of its own, and formatTimestamp in American
 * English (`Oct 27, 05:45 PM`), neither with a year.
 *
 * @param {string|number|Date|null|undefined} value - An ISO 8601 string, a timestamp or a date.
 * @param {Date} [now] - The present, for the year.
 * @returns {string} The date and time; `--` for no date or one that is not a date.
 */
export const fmtDateTime = (value, now = new Date()) => {
    const date = value instanceof Date ? value : new Date(value ?? NaN);
    if (Number.isNaN(date.getTime())) return '--';   // null and undefined too: `?? NaN`
    const day = fmtDateNames(date, {
        day: 'numeric', month: 'short',
        year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    });
    return `${day}, ${fmtTime(date)}`;
};

/**
 * When a file was last changed, as a configuration card writes it: `today at 17:45`,
 * `yesterday`, `9d ago` within a month, else `23 Aug 2026` — in calendar days.
 *
 * @param {string|null|undefined} iso - The file's modification time, ISO 8601.
 * @param {Date} [now] - The present.
 * @returns {string} `--` for no date or one that is not a date.
 */
export function fmtModified(iso, now = new Date()) {
    const date = new Date(iso ?? NaN);
    if (Number.isNaN(date.getTime())) return '--';
    const days = calendarDaysAgo(date, now);
    if (days <= 0) return `today at ${fmtTime(date)}`;
    if (days === 1) return 'yesterday';
    if (days < 30) return `${days}d ago`;
    return fmtDateNames(date, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Format ISO timestamp to relative time or absolute time
 * @param {string} isoString - ISO 8601 timestamp
 * @returns {string} Formatted time (e.g., "Just now", "5m ago", "2h ago", else `27 Oct, 17:45`)
 */
export const formatTimestamp = (isoString) => {
    if (!isoString) return '--';
    const date = new Date(isoString);
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h ago`;

    return fmtDateTime(date);
};

/**
 * Map a topology output port ID to a short display label.
 * @param {string|null|undefined} id - Port identifier (e.g. "usb", "toslink")
 * @returns {string|null} Short label or null when id is falsy
 */
export const connectorLabel = (id) => {
    const MAP = { usb: 'USB', toslink: 'TOSLINK', coaxial: 'S/PDIF', xlr: 'XLR', rca: 'RCA', 'usb-a': 'USB', 'usb-c': 'USB-C' };
    return id ? (MAP[id.toLowerCase()] ?? id.toUpperCase()) : null;
};

/**
 * The host of a UPnP device, read from the address of its description — the
 * `location` the core carries for a media server as for a renderer. A server's row
 * gives the port it answers on; a renderer's line gives the address alone, as the
 * other network speakers' lines do.
 *
 * @param {string} [location] - e.g. `http://192.0.2.42:9791/<udn>/Upnp/device.xml`.
 * @param {{port?: boolean}} [options] - `port`: keep the port, `192.0.2.42:9791`.
 *   Without it `192.0.2.42`, and an IPv6 address without the brackets a URL puts
 *   around it.
 * @returns {string} '' when there is no address or it cannot be read — a device
 *   announcing a malformed one must not take the whole list down with it.
 */
export function locationHost(location, { port = false } = {}) {
    if (!location) return '';
    try {
        const url = new URL(location);
        return port ? url.host : url.hostname.replace(/^\[(.*)\]$/, '$1');
    } catch {
        return '';
    }
}

/**
 * Automatically adjusts the height of a textarea based on its content
 * @param {HTMLTextAreaElement} element - The textarea element to resize
 */
export const autoExpandTextarea = (element) => {
    if (!element || element.tagName !== 'TEXTAREA') return;

    // Reset height to get correct scrollHeight
    element.style.height = 'auto';

    // Set new height based on scrollHeight
    const newHeight = element.scrollHeight;
    element.style.height = `${newHeight}px`;
};

/**
 * Load a connection state into `host._connection`, toggling `host._loading`.
 * Shared by the account cards (Qobuz, Tidal, HRA) and the HQPlayer cards, to avoid
 * identical boilerplate.
 *
 * A quiet load rereads a card already shown: `_loading` is left alone, so the card
 * keeps what it shows until the answer comes instead of flashing its placeholder,
 * and a failed read keeps it too — a request that failed says nothing about the
 * account.
 *
 * @param {LitElement} host     - The component instance.
 * @param {Function}   fetchFn  - Async function that fetches the connection (e.g. `() => apiGet('/qobuz/connection')`).
 * @param {string}     tag      - Log prefix for warnings (e.g. 'qobuz').
 * @param {{quiet?: boolean}} [options] - `quiet`: reread without the placeholder.
 */
export async function loadConnection(host, fetchFn, tag = 'connection', { quiet = false } = {}) {
    if (!quiet) host._loading = true;
    try {
        host._connection = await fetchFn();
    } catch (e) {
        console.warn(`[${tag}] Load connection failed:`, e.message);
        if (!quiet) host._connection = null;
    }
    if (!quiet) host._loading = false;
}

/**
 * Have every card of a view that `selector` names read its state again (`reload()`).
 *
 * For a view the library keeps mounted off screen, shown again — Manage, the Outputs
 * tab: what its cards show may have changed meanwhile, from another device, and no
 * event says so. Each card keeps what it shows until its answer comes.
 *
 * @param {ParentNode} root - The view.
 * @param {string} selector - Its cards' tags.
 */
export function reloadCards(root, selector) {
    for (const card of root.querySelectorAll(selector)) card.reload();
}

/**
 * Turn a failed catalogue request into a sentence a listener can act on.
 *
 * The core answers 503 whenever an EXTERNAL catalogue refused it, and puts the
 * reason — provider outage, or that provider rate-limiting this box — in the
 * response detail, already worded for a listener. Showing a bare "failed" for
 * that case made an outage at the provider look like a fault on the box, and
 * sent people looking for the problem in the wrong place.
 *
 * The 503 detail is shown VERBATIM, so this may only be used on endpoints whose
 * 503 the core words for a listener. Point it at one that answers 503 with an
 * internal message and that message lands on screen.
 *
 * ⚠️ **503 only, deliberately.** Its two call sites are the radio, and the radio
 * routes answer no 504 of their own — the only 504 reaching here is a proxy
 * timeout, which is not the catalogue's fault. The streaming shelves that DO
 * answer 504 never reach this helper: they go through `loadWithState`, which
 * shows `error.message`, and `throwForStatus` already builds that message from
 * the core's own detail. Nothing to widen.
 *
 * ⚠️ **This picks a sentence; it does not decide whether the box is reachable.**
 * On a 503 carrying no detail — a proxy — it answers "the catalogue is
 * unavailable" while `isGatewayError` calls the same object an unreachable box.
 * Deliberate, and left alone: narrowing it to match would trade a useful
 * sentence for a generic fallback on a screen that asks neither question. Do not
 * read the two as one classification.
 *
 * @param {Error & {status?: number, detail?: string}} err - Error thrown by the API client.
 * @param {string} fallback - Message for anything that is not a 503.
 * @returns {string} The message to display.
 */
export function catalogueErrorMessage(err, fallback) {
    if (err?.status !== 503) return fallback;
    return err.detail || 'The catalogue is unavailable — please try again shortly.';
}

/**
 * What a search of the network that failed says, under its button: the speakers', the
 * media servers' and HQPlayer's. It used to read as one that found nothing — "No Cast
 * speaker found on the network" — which sent people to the speaker or the router.
 *
 * The core words its 503 for the listener (core/mdns.py, SEARCH_UNAVAILABLE), shown as it
 * comes. Anything else is unexpected and its detail says no more than "failed".
 *
 * @param {Error & {status?: number, detail?: string|null}} err - Error thrown by the API client.
 * @returns {string} The message to display.
 */
export function searchErrorMessage(err) {
    if (err?.status === 503 && err.detail) return err.detail;
    if (isNetworkError(err)) return 'The search failed: the box does not answer';
    return 'The search failed, please try again';
}

/** The answers `POST /radio/play` gives on purpose, each in words for the listener. */
const RADIO_PLAY_REFUSALS = new Set([403, 404, 409, 501, 503]);

/**
 * The message to show when a station did not start.
 *
 * Every refusal `POST /radio/play` answers on purpose is worded by the core for
 * the listener, with what to do: for want of Pro (403), an unknown station (404),
 * two outputs selected (409), a format the output cannot take (501), the output or
 * the catalogue unable to serve now (503) — HQPlayer Embedded with no output chosen
 * among them. The output's 503 used to carry HQPlayer's bare words ("Device or
 * resource busy"), so every 503 was shown as one neutral sentence; the core now
 * says first what failed (2026-11-30), and the words are shown as they come. Not
 * `catalogueErrorMessage`, which would call a missing detail the catalogue's fault.
 *
 * @param {Error & {status?: number, detail?: string}} err - Error thrown by the API client.
 * @returns {string} The core's words, or a neutral sentence for anything else — a
 *   proxy's 502, an unexpected 500, a refusal that came without words.
 */
export function radioPlayErrorMessage(err) {
    if (RADIO_PLAY_REFUSALS.has(err?.status) && err.detail) return err.detail;
    return 'Could not start this station — the catalogue or the selected output did not answer';
}
