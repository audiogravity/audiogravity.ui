/**
 * Unit tests for account-reload.js — an account card of Manage reading its connection
 * again, and telling the page when the account changed meanwhile.
 *
 * Covers:
 * - accountKey(): what tells one state of an account from another — signed in or not,
 *   which account, a full catalogue or not; an unknown subscription reads as one (the
 *   rule of library-store's hasSubscription, used for real here)
 * - reloadAccount(): a quiet read; the page told of a change only, after the card has
 *   adopted it; nothing told on a failed read
 */
import { describe, it, expect, vi } from 'vitest';

// api.js demands authentication at import time and throws in this environment; the
// store is real otherwise, for its subscription rule.
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), buildAuthedUrl: vi.fn() }));

const { accountKey, reloadAccount } = await import('./account-reload.js');

describe('accountKey — what tells one state of an account from another', () => {
    it('is the same for every answer that is not signed in', () => {
        expect(accountKey(null)).toBe('');
        expect(accountKey(undefined)).toBe('');
        expect(accountKey({ connected: false, user_id: '42', has_subscription: true })).toBe('');
    });

    it('names the account: Qobuz and Tidal by user_id, HRA by username', () => {
        expect(accountKey({ connected: true, user_id: '42' }))
            .not.toBe(accountKey({ connected: true, user_id: '43' }));
        expect(accountKey({ connected: true, username: 'a@example.com' }))
            .not.toBe(accountKey({ connected: true, username: 'b@example.com' }));
        expect(accountKey({ connected: true, user_id: '42' })).not.toBe('');
    });

    it('reads an unknown subscription as one, as the library does', () => {
        const full = accountKey({ connected: true, user_id: '42', has_subscription: true });
        expect(accountKey({ connected: true, user_id: '42', has_subscription: null })).toBe(full);
        expect(accountKey({ connected: true, user_id: '42' })).toBe(full);
    });

    it('tells a plan that ended from a running one', () => {
        expect(accountKey({ connected: true, user_id: '42', has_subscription: false }))
            .not.toBe(accountKey({ connected: true, user_id: '42', has_subscription: true }));
    });

    it('leaves out the plan name and the quality asked for: the library offers the same', () => {
        expect(accountKey({ connected: true, user_id: '42', subscription: 'Studio', format_id: 27 }))
            .toBe(accountKey({ connected: true, user_id: '42', subscription: 'Sublime', format_id: 6 }));
    });
});

describe('reloadAccount — read again, and tell the page of a change', () => {
    const SIGNED_IN = { connected: true, user_id: '42', has_subscription: true };

    /**
     * A card whose read answers `next` — or fails, keeping what it shows, when `next`
     * is undefined (loadConnection's quiet read).
     */
    function card(connection, next) {
        const el = { _connection: connection, dispatchEvent: vi.fn() };
        el._loadConnection = vi.fn(async () => { if (next !== undefined) el._connection = next; });
        return el;
    }

    it('reads quietly: the card keeps what it shows until the answer comes', async () => {
        const el = card(SIGNED_IN, SIGNED_IN);
        await reloadAccount(el);
        expect(el._loadConnection).toHaveBeenCalledWith({ quiet: true });
    });

    it('tells the page nothing when nothing changed', async () => {
        const el = card(SIGNED_IN, { ...SIGNED_IN, subscription: 'Studio' });
        const adopt = vi.fn();
        expect(await reloadAccount(el, adopt)).toBe(false);
        expect(el.dispatchEvent).not.toHaveBeenCalled();
        expect(adopt).not.toHaveBeenCalled();
    });

    it('tells the page when the account was signed out from another device', async () => {
        const el = card(SIGNED_IN, { connected: false });
        expect(await reloadAccount(el)).toBe(true);
        expect(el.dispatchEvent).toHaveBeenCalledTimes(1);
        const event = el.dispatchEvent.mock.calls[0][0];
        expect(event.type).toBe('sources-changed');
        expect(event.bubbles).toBe(true);
    });

    it('and when another account was signed in, or the plan ended', async () => {
        for (const next of [{ ...SIGNED_IN, user_id: '43' }, { ...SIGNED_IN, has_subscription: false }]) {
            const el = card(SIGNED_IN, next);
            expect(await reloadAccount(el)).toBe(true);
            expect(el.dispatchEvent).toHaveBeenCalledTimes(1);
        }
    });

    it('tells nothing on a failed read: the card kept what it showed', async () => {
        const el = card(SIGNED_IN, undefined);
        expect(await reloadAccount(el)).toBe(false);
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });

    it('lets the card adopt the change before the page is told', async () => {
        const order = [];
        const el = card(SIGNED_IN, { connected: false });
        el.dispatchEvent = vi.fn(() => order.push('page'));
        await reloadAccount(el, (conn) => order.push(['adopt', conn]));
        expect(order).toEqual([['adopt', { connected: false }], 'page']);
    });
});
