/**
 * Unit tests for ag-highresaudio-connection.js.
 *
 * Covers the render-state logic (connected vs. login form) and the _connect
 * credential validation / API dispatch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Minimal stubs for Lit and dependencies.
// `svg` is part of the mock because the card now takes its name and icon from
// library-constants.js, which tags its origin glyphs with it. A mock narrower than the
// module graph fails at import time, before a single assertion runs.
vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
const { apiGet, apiPost, apiDelete } = vi.hoisted(() => ({
    apiGet: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn(),
}));
vi.mock('../../api.js', () => ({ apiGet, apiPost, apiDelete }));
const { loadConnection } = vi.hoisted(() => ({ loadConnection: vi.fn() }));
vi.mock('../utils-lit.js', () => ({ loadConnection }));
const { rememberHraConnection, forgetHraAccount } = vi.hoisted(() => ({
    rememberHraConnection: vi.fn(), forgetHraAccount: vi.fn(),
}));
vi.mock('../../library-store.js', () => ({
    rememberHraConnection,
    forgetHraAccount,
    hasSubscription: (conn) => conn?.has_subscription !== false,
}));
vi.mock('../atoms/ag-status-indicator.js', () => ({}));

import { AgHighresaudioConnection } from './ag-highresaudio-connection.js';

/** Build a bare instance without mounting. */
function makeEl(connection = null) {
    const el = Object.create(AgHighresaudioConnection.prototype);
    el._connection = connection;
    el._loading = false;
    el._connecting = false;
    el._error = '';
    el._disconnect = vi.fn();
    el._connect = AgHighresaudioConnection.prototype._connect.bind(el);
    return el;
}

/** Flatten a Lit template tree to a string for inspection. */
function renderToString(tpl) {
    if (!tpl || typeof tpl !== 'object') return String(tpl ?? '');
    const parts = tpl.strings ?? [];
    const vals = tpl.values ?? [];
    let out = '';
    parts.forEach((s, i) => {
        out += s;
        if (i < vals.length) out += renderToString(vals[i]);
    });
    return out;
}

describe('AgHighresaudioConnection render', () => {
    beforeEach(() => { apiPost.mockReset(); apiDelete.mockReset(); });

    it('shows the login form when disconnected', () => {
        const el = makeEl({ connected: false });
        const html = renderToString(el.render());
        expect(html).toContain('hra-login-form');
        expect(html).toContain('HIGHRESAUDIO');
        expect(html).toContain('single active device');
    });

    it('shows connected card with name and username when connected', () => {
        const el = makeEl({ connected: true, username: 'a@b.co', subscription: 'SUBSCRIPTION' });
        const html = renderToString(el.render());
        expect(html).toContain('connected');
        expect(html).toContain('HIGHRESAUDIO');
        expect(html).toContain('a@b.co');
        expect(html).toContain('Disconnect');
        expect(html).not.toContain('purchases only');
    });

    it('says next to the account that it can play its purchases only', () => {
        // An account without a subscription is signed in all the same; the browse
        // will offer it the Vault alone, and this line is where that is explained.
        const el = makeEl({ connected: true, username: 'a@b.co',
                            subscription: 'NO SUBSCRIPTION', has_subscription: false });
        const html = renderToString(el.render());
        expect(html).toContain('a@b.co · purchases only, no subscription');
    });

    it('reads an absent flag as a subscription — a core that predates the field', () => {
        const el = makeEl({ connected: true, username: 'a@b.co' });
        expect(renderToString(el.render())).not.toContain('purchases only');
    });

    // The words of the Sources card, which says "Sign in" of a service not signed in
    // yet: the account card said "Connected" and offered "Connect".
    it('says "Signed in" of the account signed in', () => {
        const html = renderToString(makeEl({ connected: true, username: 'a@b.co' }).render());
        expect(html).toContain('label="Signed in"');
        expect(html).not.toContain('Connected');
    });

    it('offers "Sign in", and says it is signing in once pressed', () => {
        const el = makeEl({ connected: false });
        expect(renderToString(el.render())).toMatch(/>\s*Sign in\s*</);
        el._connecting = true;
        expect(renderToString(el.render())).toContain('Signing in…');
    });
});

describe('AgHighresaudioConnection keeps the store honest about the account', () => {
    beforeEach(() => {
        apiPost.mockReset(); apiDelete.mockReset();
        rememberHraConnection.mockReset(); forgetHraAccount.mockReset();
    });

    it('a sign-in seeds the store with the POST body — the GET the browse would pay is already answered', async () => {
        const el = makeEl(null);
        el.querySelector = () => ({ username: { value: 'a@b.co' }, password: { value: 'pw' } });
        el.dispatchEvent = vi.fn();
        const conn = { connected: true, has_subscription: false };
        apiPost.mockResolvedValue(conn);
        await el._connect();
        expect(rememberHraConnection).toHaveBeenCalledTimes(1);
        expect(rememberHraConnection).toHaveBeenCalledWith(conn);
    });

    it('not after a sign-in that failed — nothing changed', async () => {
        const el = makeEl(null);
        el.querySelector = () => ({ username: { value: 'a@b.co' }, password: { value: 'pw' } });
        el.dispatchEvent = vi.fn();
        apiPost.mockRejectedValue(new Error('401'));
        await el._connect();
        expect(rememberHraConnection).not.toHaveBeenCalled();
        expect(forgetHraAccount).not.toHaveBeenCalled();
    });

    it('a sign-out forgets the whole account, not just the connection', async () => {
        const el = makeEl({ connected: true, username: 'a@b.co' });
        el._disconnect = AgHighresaudioConnection.prototype._disconnect.bind(el);
        el._loadConnection = async () => {};
        el.dispatchEvent = vi.fn();
        apiDelete.mockResolvedValue({ ok: true });
        await el._disconnect();
        expect(forgetHraAccount).toHaveBeenCalledTimes(1);
    });
});

describe('AgHighresaudioConnection._connect', () => {
    beforeEach(() => { apiPost.mockReset(); });

    it('sets an error when fields are empty (no API call)', async () => {
        const el = makeEl({ connected: false });
        el.querySelector = () => ({ username: { value: '  ' }, password: { value: '' } });
        await el._connect({ preventDefault() {} });
        expect(el._error).toMatch(/email and password/i);
        expect(apiPost).not.toHaveBeenCalled();
    });

    it('posts credentials and fires event on success', async () => {
        const el = makeEl({ connected: false });
        el.querySelector = () => ({ username: { value: 'a@b.co' }, password: { value: 'pw' } });
        apiPost.mockResolvedValue({ connected: true, username: 'a@b.co' });
        const events = [];
        el.dispatchEvent = (e) => events.push(e.type);
        await el._connect({ preventDefault() {} });
        expect(apiPost).toHaveBeenCalledWith('/highresaudio/connection', { username: 'a@b.co', password: 'pw' });
        expect(el._connection.connected).toBe(true);
        // One event for every source-list change, whatever the provider —
        // the per-provider events had no listener at all.
        expect(events).toContain('sources-changed');
    });

    it('surfaces the error message on failed login', async () => {
        const el = makeEl({ connected: false });
        el.querySelector = () => ({ username: { value: 'a@b.co' }, password: { value: 'bad' } });
        apiPost.mockRejectedValue(new Error('HRA login failed: INVALID_LOGIN'));
        await el._connect({ preventDefault() {} });
        expect(el._error).toContain('INVALID_LOGIN');
        expect(el._connecting).toBe(false);
    });
});

// Manage stays mounted once opened, and asks its cards to read again when shown again:
// the account may have been signed out from another device meanwhile.
describe('AgHighresaudioConnection.reload — Manage shown again', () => {
    beforeEach(() => {
        loadConnection.mockReset(); apiGet.mockReset();
        rememberHraConnection.mockReset(); forgetHraAccount.mockReset();
    });

    /** A signed-in card whose read answers `next`, its steps recorded in `order`. */
    function signedIn(next, order = []) {
        loadConnection.mockImplementationOnce(async (host) => { host._connection = next; });
        rememberHraConnection.mockImplementation(() => order.push('store'));
        forgetHraAccount.mockImplementation(() => order.push('store'));
        const el = makeEl({ connected: true, username: 'a@b.co' });
        el.dispatchEvent = vi.fn(() => order.push('page'));
        return el;
    }

    it('reads the connection again, without the Loading… placeholder', async () => {
        const el = makeEl({ connected: true, username: 'a@b.co' });
        el.dispatchEvent = vi.fn();
        await el.reload();
        expect(loadConnection).toHaveBeenCalledTimes(1);
        const [host, fetchConnection, , options] = loadConnection.mock.calls[0];
        expect(host).toBe(el);
        expect(options).toEqual({ quiet: true });
        await fetchConnection();
        expect(apiGet).toHaveBeenCalledWith('/highresaudio/connection');
    });

    it('signed out from another device: the store forgets the account, then the page is told', async () => {
        // The browse reads the store, which keeps an answer for an hour.
        const order = [];
        await signedIn({ connected: false }, order).reload();
        expect(forgetHraAccount).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['store', 'page']);
    });

    it('another account signed in: the store takes it, as after a sign-in here', async () => {
        const other = { connected: true, username: 'b@b.co', has_subscription: false };
        const order = [];
        await signedIn(other, order).reload();
        expect(rememberHraConnection).toHaveBeenCalledWith(other);
        expect(order).toEqual(['store', 'page']);
    });

    it('nothing changed: neither the store nor the page is touched', async () => {
        const el = signedIn({ connected: true, username: 'a@b.co' });
        await el.reload();
        expect(rememberHraConnection).not.toHaveBeenCalled();
        expect(forgetHraAccount).not.toHaveBeenCalled();
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });
});
