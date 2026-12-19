/**
 * @module AccountReload
 * @description What the three account cards of Manage share when they read their
 * connection again — Qobuz's, Tidal's and HIGHRESAUDIO's (ag-qobuz-connection,
 * ag-tidal-connection, ag-highresaudio-connection).
 *
 * Manage stays mounted once opened, and has its cards read their state again each time
 * it comes back on screen (ag-library-manage). An account may have changed meanwhile —
 * signed in or out from another device, another account, a plan that ended — and the
 * box publishes nothing then: the page's sources and its browse follow `sources-changed`
 * only. So a card that finds the account changed tells the page, as it does after a
 * sign-in or a sign-out of its own; and nothing when nothing changed, for a browse
 * reloaded for nothing costs requests to the service.
 *
 * Functions, not a base class: the three cards share no other code.
 */

import { hasSubscription } from '../../library-store.js';

/**
 * What tells one state of an account from another, as far as the library goes: signed
 * in or not, which account, and whether it may play the catalogue in full. The plan's
 * name and the quality asked for are left out — they change nothing the library offers —
 * and an unknown subscription reads as one, by the rule of {@link hasSubscription}.
 *
 * @param {{connected?: boolean, user_id?: string|null, username?: string|null,
 *          has_subscription?: boolean|null}|null} connection - As GET /<service>/connection
 *   answers it (Qobuz and Tidal name the account by `user_id`, HRA by `username`).
 * @returns {string} The same string for the same state, '' when not signed in.
 */
export function accountKey(connection) {
    if (!connection?.connected) return '';
    const who = connection.user_id ?? connection.username ?? '';
    return `${who}|${hasSubscription(connection) ? 'full' : 'limited'}`;
}

/**
 * Read an account card's connection again, the card kept on screen meanwhile (its
 * `_loadConnection({ quiet: true })`), and tell the page when the account changed.
 *
 * A failed read keeps what the card shows (see loadConnection): no change, nothing
 * told. A sign-in that completes meanwhile may be told twice — by this read and by the
 * card's own end of sign-in (Qobuz's polling): harmless, both have the page read the
 * same state again.
 *
 * @param {HTMLElement & {_connection: object|null, _loadConnection: Function}} card
 * @param {(connection: object|null) => void} [adopt] - What the card does after a change
 *   of account of its own, done before the page is told: HRA's store of what the account
 *   may do (library-store.js), which the page's browse reads.
 * @returns {Promise<boolean>} Whether the account changed.
 */
export async function reloadAccount(card, adopt) {
    const before = accountKey(card._connection);
    await card._loadConnection({ quiet: true });
    if (accountKey(card._connection) === before) return false;
    adopt?.(card._connection);
    card.dispatchEvent(new CustomEvent('sources-changed', { bubbles: true }));
    return true;
}
