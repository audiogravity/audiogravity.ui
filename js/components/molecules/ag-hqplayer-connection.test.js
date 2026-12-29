/**
 * Unit tests for ag-hqplayer-connection.js — which HQPlayer the box uses, in Manage.
 *
 * Covers:
 * - _scan(): what the network answered, why it failed, one scan at a time
 * - _connect() / _connectManual(): the address sent, the change announced, the field kept
 *   for a correction when the core refuses
 * - _forget(): what forgetting leaves — this box's own HQPlayer while it runs — and what
 *   the core kept when the call fails
 * - render: none chosen (the search), one on the network, this box's own (its settings
 *   page, the instance it hides and its Forget)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));
vi.mock('../utils-lit.js', () => ({
    loadConnection: vi.fn(),
    searchErrorMessage: vi.fn(() => 'The search failed, please try again'),
}));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn() }));
vi.mock('../../ag-icons.js', () => ({ iconWifi: '', iconExternalLink: '' }));

import { apiGet, apiPut, apiDelete } from '../../api.js';
import { showToast } from '../../ui-helpers.js';
import { searchErrorMessage } from '../utils-lit.js';
import { AgHqplayerConnection } from './ag-hqplayer-connection.js';
import { HQPLAYER_CONNECTION_CHANGED } from './hqplayer-card.js';

/** This box's own HQPlayer, running, as GET /hqplayer/connection answers it. */
const LOCAL = {
    host: '127.0.0.1', port: 4321, local: true,
    configured_host: null, configured_port: 4321,
    available: true, naa_available: false, use_as_output: true,
    product: 'Signalyst HQPlayer Embedded', engine_version: '5.16.2',
};

/** An HQPlayer on the network, chosen. */
const MAC = {
    host: '10.0.4.200', port: 4321, local: false,
    available: true, naa_available: true, use_as_output: false,
    product: 'Signalyst HQPlayer Desktop', engine_version: '5.28.1',
};

/** A bare card, no constructor, with what it renders from. */
function makeEl(overrides = {}) {
    const el = Object.create(AgHqplayerConnection.prototype);
    Object.assign(el, {
        _connection: null, _loading: false, _scanning: false, _discovered: null,
        _manualHost: '', _busy: false,
        dispatchEvent: vi.fn(),
    }, overrides);
    return el;
}

/** Recursively stringify a Lit template tree. */
function str(tpl) {
    if (tpl == null) return '';
    if (Array.isArray(tpl)) return tpl.map(str).join('');
    if (typeof tpl !== 'object') return String(tpl);
    const parts = tpl.strings ?? [];
    const vals  = tpl.values ?? [];
    let out = '';
    parts.forEach((s, i) => { out += s; if (i < vals.length) out += str(vals[i]); });
    return out;
}

/** Collect what the card announced on window. */
function listen() {
    const heard = vi.fn();
    window.addEventListener(HQPLAYER_CONNECTION_CHANGED, heard);
    return { heard, stop: () => window.removeEventListener(HQPLAYER_CONNECTION_CHANGED, heard) };
}

beforeEach(() => vi.clearAllMocks());

describe('AgHqplayerConnection._scan', () => {
    it('lists what the network answered', async () => {
        apiGet.mockResolvedValueOnce([{ host: '10.0.4.200', port: 4321 }]);
        const el = makeEl();
        await el._scan();
        expect(apiGet).toHaveBeenCalledWith('/hqplayer/discover');
        expect(el._discovered).toEqual([{ host: '10.0.4.200', port: 4321 }]);
        expect(el._scanning).toBe(false);
    });

    it('says that no HQPlayer was found when none answers', async () => {
        apiGet.mockResolvedValueOnce([]);
        const el = makeEl();
        await el._scan();
        expect(str(el.render())).toContain('No HQPlayer found on the network');
    });

    it('says that the scan failed, not that no HQPlayer was found, until the next one', async () => {
        const err = new Error('boom');
        apiGet.mockRejectedValueOnce(err).mockResolvedValueOnce([]);
        const el = makeEl();
        await el._scan();
        expect(searchErrorMessage).toHaveBeenCalledWith(err);
        expect(str(el.render())).toContain('The search failed, please try again');
        expect(str(el.render())).not.toContain('No HQPlayer found');
        expect(el._scanning).toBe(false);
        await el._scan();
        expect(str(el.render())).not.toContain('The search failed');
        expect(str(el.render())).toContain('No HQPlayer found on the network');
    });

    it('runs one scan at a time', async () => {
        const el = makeEl({ _scanning: true });
        await el._scan();
        expect(apiGet).not.toHaveBeenCalled();
    });
});

describe('AgHqplayerConnection._connect', () => {
    it('sends the address, shows what the core took, and tells the other card and the page', async () => {
        apiPut.mockResolvedValueOnce(MAC);
        const el = makeEl({ _discovered: [MAC] });
        const { heard, stop } = listen();
        try {
            expect(await el._connect({ host: '10.0.4.200', port: 4321 })).toBe(true);
            expect(apiPut).toHaveBeenCalledWith('/hqplayer/connection', { host: '10.0.4.200', port: 4321 });
            expect(el._connection).toEqual(MAC);
            expect(el._discovered).toBeNull();
            expect(heard).toHaveBeenCalledTimes(1);
            expect(heard.mock.calls[0][0].detail.sender).toBe(el);
            expect(el.dispatchEvent.mock.calls[0][0].type).toBe('sources-changed');
            expect(el._busy).toBe(false);
        } finally {
            stop();
        }
    });

    it('says why when the core refuses, and changes nothing', async () => {
        apiPut.mockRejectedValueOnce(new Error('HQPlayer did not answer'));
        const el = makeEl();
        expect(await el._connect({ host: '10.0.9.9', port: 4321 })).toBe(false);
        expect(showToast).toHaveBeenCalledWith('error', 'HQPlayer not chosen', 'HQPlayer did not answer');
        expect(el._connection).toBeNull();
        expect(el.dispatchEvent).not.toHaveBeenCalled();
        expect(el._busy).toBe(false);
    });

    it('sends nothing while a choice or a Forget is under way', async () => {
        const el = makeEl({ _busy: true });
        expect(await el._connect({ host: '10.0.4.200', port: 4321 })).toBe(false);
        expect(apiPut).not.toHaveBeenCalled();
    });
});

describe('AgHqplayerConnection._connectManual — an address the scan cannot reach', () => {
    it("sends the address typed, on HQPlayer's port, and empties the field once taken", async () => {
        apiPut.mockResolvedValueOnce(MAC);
        const el = makeEl({ _manualHost: ' 10.0.5.7 ' });
        await el._connectManual();
        expect(apiPut).toHaveBeenCalledWith('/hqplayer/connection', { host: '10.0.5.7', port: 4321 });
        expect(el._manualHost).toBe('');
    });

    it('keeps the address for a correction when the core refuses it', async () => {
        apiPut.mockRejectedValueOnce(new Error('unreachable'));
        const el = makeEl({ _manualHost: '10.0.5.70' });
        await el._connectManual();
        expect(el._manualHost).toBe('10.0.5.70');
    });

    it('sends nothing for an empty field', async () => {
        const el = makeEl({ _manualHost: '   ' });
        await el._connectManual();
        expect(apiPut).not.toHaveBeenCalled();
    });
});

describe('AgHqplayerConnection._forget — what forgetting leaves', () => {
    it("keeps showing this box's HQPlayer, which the core still plays through", async () => {
        apiDelete.mockResolvedValueOnce(LOCAL);
        const el = makeEl({ _connection: { ...LOCAL, configured_host: '10.0.4.200' } });
        const { heard, stop } = listen();
        try {
            await el._forget();
            expect(apiDelete).toHaveBeenCalledWith('/hqplayer/connection');
            expect(el._connection).toEqual(LOCAL);
            expect(heard).toHaveBeenCalledTimes(1);
            expect(el.dispatchEvent).toHaveBeenCalled();
        } finally {
            stop();
        }
    });

    it('clears the card when nothing remains, back to the search', async () => {
        apiDelete.mockResolvedValueOnce({ host: null, port: 4321, local: false, use_as_output: false });
        const el = makeEl({ _connection: MAC });
        await el._forget();
        expect(el._connection).toBeNull();
        expect(str(el.render())).toContain('Scan network');
    });

    it('shows what the core kept when the call fails, rather than a card cleared on a guess', async () => {
        apiDelete.mockRejectedValueOnce(new Error('boom'));
        const el = makeEl({ _connection: MAC, _loadConnection: vi.fn(async () => {}) });
        await el._forget();
        expect(showToast).toHaveBeenCalledWith('error', 'HQPlayer not forgotten', 'boom');
        expect(el._loadConnection).toHaveBeenCalledTimes(1);
        expect(el._connection).toEqual(MAC);
        expect(el.dispatchEvent).not.toHaveBeenCalled();
        expect(el._busy).toBe(false);
    });

    it('sends nothing while a choice or a Forget is under way', async () => {
        const el = makeEl({ _connection: MAC, _busy: true });
        await el._forget();
        expect(apiDelete).not.toHaveBeenCalled();
    });
});

describe('AgHqplayerConnection render', () => {
    it('says it is loading until the connection is read', () => {
        expect(str(makeEl({ _loading: true }).render())).toContain('Loading…');
    });

    it('with none chosen: the search, an address field, and why one would type it', () => {
        const out = str(makeEl().render());
        expect(out).toContain('Scan network');
        expect(out).toContain('HQPlayer IP (e.g. 10.0.4.200)');
        expect(out).toContain('Discovery only scans the local subnet.');
        expect(out).toContain('form-control');
    });

    it('lists what the search found, with what each instance is', () => {
        const out = str(makeEl({ _discovered: [MAC] }).render());
        expect(out).toContain('10.0.4.200:4321');
        expect(out).toContain('Desktop 5.28.1');
        // No word: the list is the search's result — it said "Available" of each.
        expect(out).not.toContain('Available');
        expect(out).not.toContain('ag-status-indicator');
    });

    it('keeps Connect pressable only with an address, and not while busy', () => {
        expect(str(makeEl().render())).toMatch(/aria-disabled=true\s*@click=[^>]*>\s*Connect/);
        expect(str(makeEl({ _manualHost: '10.0.5.7' }).render())).toMatch(/aria-disabled=false\s*@click=[^>]*>\s*Connect/);
        expect(str(makeEl({ _manualHost: '10.0.5.7', _busy: true }).render()))
            .toMatch(/aria-disabled=true\s*@click=[^>]*>\s*Connect/);
    });

    it('an HQPlayer on the network: its name, its address, and Forget', () => {
        const out = str(makeEl({ _connection: MAC }).render());
        expect(out).toContain('HQPlayer Desktop 5.28.1');
        expect(out).toContain('10.0.4.200:4321');
        expect(out).toMatch(/>\s*Forget\s*<\/button>/);
        expect(out).not.toContain('This box');
        expect(out).not.toContain('Scan network');
    });

    it("this box's own: shown as this box, and not forgotten — it is the one while it runs", () => {
        const out = str(makeEl({ _connection: LOCAL }).render());
        expect(out).toContain('HQPlayer Embedded 5.16.2');
        expect(out).toContain('This box');
        expect(out).not.toContain('127.0.0.1');
        expect(out).not.toContain('Forget');
        expect(out).not.toContain('comes back');
    });

    it("this box's own hiding another: names it, and offers to forget that one", () => {
        const out = str(makeEl({ _connection: { ...LOCAL, configured_host: '10.0.4.200' } }).render());
        // True whether this box's own is the output or was switched off in Outputs.
        expect(out).toContain('While it runs, it takes the place of HQPlayer at 10.0.4.200:4321, '
            + 'which comes back when it stops.');
        // With the address in the label, the button left the card on a phone
        // (measured 2026-09-27: a 420 px row in a 270-380 px card, 320-430 px wide).
        expect(out).toMatch(/>\s*Forget\s*<\/button>/);
        // No tooltip in the app: a screen reader reads the accessible name.
        expect(out).not.toContain('title=');
        expect(out).toContain('aria-label=Forget 10.0.4.200:4321');
    });
});

describe("AgHqplayerConnection — this box's own settings page", () => {
    afterEach(() => vi.restoreAllMocks());

    it('is built on the host the browser reached this box with', () => {
        // Not an address the core composed: it cannot know whether the browser
        // came by a name, a LAN address or a tunnel.
        const el = makeEl({ _connection: { ...LOCAL, web_port: 8088 } });
        expect(el._webInterfaceUrl()).toBe(`http://${window.location.hostname}:8088`);
    });

    it('is offered on the card, in a new tab', () => {
        const out = str(makeEl({ _connection: { ...LOCAL, web_port: 8088 } }).render());
        expect(out).toContain(`href="http://${window.location.hostname}:8088"`);
        expect(out).toContain('Web UI');
        expect(out).toContain('target="_blank"');
        expect(out).toContain('rel="noopener noreferrer"');
    });

    it('is still offered while HQPlayer does not answer', () => {
        // Its web port keeps answering while its control port refuses — measured
        // on an expired trial — and that page is where a licence key is entered.
        const out = str(makeEl({ _connection: { ...LOCAL, available: false, web_port: 8088 } }).render());
        expect(out).toContain('Web UI');
    });

    it('is not offered for an HQPlayer on the network', () => {
        // HQPlayer Desktop serves no web interface, and nothing of ours listens
        // on that port there — the core sends no port for it either.
        const el = makeEl({ _connection: { ...MAC, web_port: null } });
        expect(el._webInterfaceUrl()).toBeNull();
        expect(str(el.render())).not.toContain('Web UI');
    });

    it('is not offered when the instance declares none', () => {
        const el = makeEl({ _connection: { ...LOCAL, web_port: null } });
        expect(el._webInterfaceUrl()).toBeNull();
        expect(str(el.render())).not.toContain('Web UI');
    });
});
