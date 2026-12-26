/**
 * @module box-notice
 * @description Something the box has to say on its own, shown as a toast on whatever
 * page is open: a USB drive plugged in or pulled out (`usb_drive`), the tracks missing
 * from a queue once HQPlayer has been sent all of it (`hqplayer_queue`).
 *
 * No request is left to answer when these happen, so the core says them in an SSE event
 * (API.md, "SSE events"), as words ready to show; the app only shows them. A failure
 * stays on screen until it is dismissed, like every error and warning toast.
 *
 * @dependency js/ui-helpers.js (showToast)
 */
import { showToast } from '../ui-helpers.js';

/** The toast kinds the core may ask for; anything else shows as `info`. */
const LEVELS = new Set(['success', 'info', 'warning', 'error']);

/** Where the browser keeps the last notice shown of those the core sends again. */
const SHOWN_KEY = 'ag_box_notice_shown';

/** The same for this page, in a browser that stores nothing. */
let shownHere = null;

/**
 * Take note of a notice about to be shown.
 *
 * @param {string} id - The notice's `id`.
 * @returns {boolean} False when it was shown already, by this page or another tab.
 */
function firstTime(id) {
    let shown = null;
    try { shown = localStorage.getItem(SHOWN_KEY); } catch { /* shownHere tells */ }
    if (id === shown || id === shownHere) return false;
    shownHere = id;
    try { localStorage.setItem(SHOWN_KEY, id); } catch { /* shownHere tells */ }
    return true;
}

/**
 * Show one of the box's notices as a toast.
 *
 * @param {object} notice - The event's data.
 * @param {string} notice.level - `success`, `info`, `warning` or `error`.
 * @param {string} notice.title - What happened ("USB drive mounted").
 * @param {string} notice.message - The details, and what to do about it.
 * @param {string} [notice.id] - Its name, when the core keeps it for the apps that were
 *        away: sent again each time the stream opens — a phone waking, a tab shown again —,
 *        it is shown once.
 * @param {string} title - The toast's title when the core sent none.
 * @returns {boolean} Whether a toast was shown — not for an event with nothing to say, nor
 *          for one shown before.
 */
export function showBoxNotice(notice, title) {
    if (!notice) return false;
    const said = typeof notice.title === 'string' ? notice.title.trim() : '';
    const message = typeof notice.message === 'string' ? notice.message.trim() : '';
    if (!said && !message) return false;
    if (notice.id && !firstTime(notice.id)) return false;
    const level = LEVELS.has(notice.level) ? notice.level : 'info';
    showToast(level, said || title, message);
    return true;
}
