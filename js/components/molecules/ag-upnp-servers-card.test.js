/**
 * Unit tests for ag-upnp-servers-card.js — the media servers the box knows, in Manage.
 *
 * Covers:
 * - _load(): the servers the box knows; a failed read keeps what is shown
 * - _scan(): the address typed sent with the search, what the core kept read back, and
 *   a search that found nothing (new) or failed said so; the page told only when the list moved
 * - a swiped server is removed only once confirmed (moved here from the Sources tab,
 *   which only chooses now)
 * - render: rows that are swiped, not opened, and the search
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// api.js demands authentication at import time and throws in this environment.
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiDelete: vi.fn() }));
// The dialog itself is covered in ui-helpers.test.js; here only the answer matters.
vi.mock('../../ui-helpers.js', () => ({ confirmRemoval: vi.fn(async () => false) }));

const { apiGet, apiDelete } = await import('../../api.js');
const { confirmRemoval } = await import('../../ui-helpers.js');
const { AgUpnpServersCard } = await import('./ag-upnp-servers-card.js');
const { flat } = await import('../../test-utils.js');

const MINIM = { id: 'upnp:uuid:minim', friendly_name: 'MinimServer[pi]', manufacturer: 'MinimServer',
                location: 'http://10.0.0.42:9791/minim/Upnp/device.xml' };
const OTHER = { id: 'upnp:uuid:other', friendly_name: 'Other', location: 'http://10.0.0.7:8200/desc.xml' };

/**
 * A real card, never connected: it reads nothing on its own, and renders only when asked.
 * @param {object} [fields] - State to start from.
 * @returns {AgUpnpServersCard}
 */
function card(fields = {}) {
    const el = document.createElement('ag-upnp-servers-card');
    Object.assign(el, { _servers: [MINIM, OTHER], _loaded: true }, fields);
    el.dispatchEvent = vi.fn();
    return el;
}

/** The query a search sent, as key → value. */
const searched = () => Object.fromEntries(new URLSearchParams(apiGet.mock.calls[0][0].split('?')[1]));

// clearAllMocks keeps an answer set by mockResolvedValue: put the defaults back, or a
// test that sets none inherits the previous test's.
beforeEach(() => {
    vi.clearAllMocks();
    apiGet.mockReset();
    apiDelete.mockReset();
    confirmRemoval.mockResolvedValue(false);
});

describe('AgUpnpServersCard._load', () => {
    it('lists the servers the box knows', async () => {
        apiGet.mockResolvedValueOnce([MINIM]);
        const el = card({ _servers: [], _loaded: false });
        await el._load();
        expect(apiGet).toHaveBeenCalledWith('/library/upnp-known-servers');
        expect(el._servers).toEqual([MINIM]);
        expect(el._loaded).toBe(true);
    });

    it('keeps what is shown when the read fails', async () => {
        apiGet.mockRejectedValueOnce(new Error('boom'));
        const el = card();
        await el._load();
        expect(el._servers).toEqual([MINIM, OTHER]);
        expect(el._loaded).toBe(true);
    });
});

// Manage stays mounted once opened, and asks its cards to read again when shown again.
describe('AgUpnpServersCard.reload — Manage shown again', () => {
    it('reads the servers again, and keeps what the last search said', async () => {
        apiGet.mockResolvedValueOnce([MINIM]);
        const el = card({ _result: 'no-new' });
        await el.reload();
        expect(apiGet).toHaveBeenCalledWith('/library/upnp-known-servers');
        expect(el._servers).toEqual([MINIM]);
        expect(el._result).toBe('no-new');
    });

    it('tells the page when the list changed meanwhile: Sources lists the servers', async () => {
        apiGet.mockResolvedValueOnce([MINIM]);   // OTHER forgotten from another device
        const el = card();
        await el.reload();
        expect(el.dispatchEvent).toHaveBeenCalledTimes(1);
        expect(el.dispatchEvent.mock.calls[0][0].type).toBe('sources-changed');
    });

    it.each([
        ['answers at another address', { location: 'http://10.0.0.77:9791/minim/Upnp/device.xml' }],
        ['has another name', { friendly_name: 'Music Library' }],
    ])('tells it when a server %s: Sources would keep the old one', async (_, now) => {
        apiGet.mockResolvedValueOnce([{ ...MINIM, ...now }, OTHER]);
        const el = card();
        await el.reload();
        expect(el.dispatchEvent).toHaveBeenCalledOnce();
        expect(el.dispatchEvent.mock.calls[0][0].type).toBe('sources-changed');
    });

    it('tells it nothing when the list is the same, in another order too', async () => {
        apiGet.mockResolvedValueOnce([OTHER, MINIM]);
        const el = card();
        await el.reload();
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });
});

describe('AgUpnpServersCard._scan', () => {
    it('sends the address typed with the search, as the core reads it', async () => {
        apiGet.mockResolvedValueOnce([MINIM]).mockResolvedValueOnce([MINIM, OTHER]);
        const el = card({ _extraHost: ' 10.0.0.42:9791 ' });
        await el._scan();
        expect(searched()).toEqual({ timeout: '6', hosts: '10.0.0.42:9791' });
    });

    it('sends no address when none is typed', async () => {
        apiGet.mockResolvedValueOnce([]).mockResolvedValueOnce([MINIM, OTHER]);
        await card()._scan();
        expect(searched()).toEqual({ timeout: '6' });
    });

    it('reads back what the core kept, and tells the page when that moved', async () => {
        const NEW = { id: 'upnp:uuid:new', friendly_name: 'New' };
        apiGet.mockResolvedValueOnce([MINIM, NEW]).mockResolvedValueOnce([MINIM, NEW]);
        const el = card();
        await el._scan();
        expect(apiGet).toHaveBeenLastCalledWith('/library/upnp-known-servers');
        expect(el._servers).toEqual([MINIM, NEW]);
        expect(el._result).toBeNull();
        expect(el.dispatchEvent).toHaveBeenCalledOnce();
        expect(el.dispatchEvent.mock.calls[0][0].type).toBe('sources-changed');
        expect(el._scanning).toBe(false);
    });

    it('says when it found nothing new, and tells the page nothing when nothing moved', async () => {
        apiGet.mockResolvedValueOnce([OTHER]).mockResolvedValueOnce([MINIM, OTHER]);
        const el = card();
        await el._scan();
        expect(el._result).toBe('no-new');
        expect(el.dispatchEvent).not.toHaveBeenCalled();
        expect(flat(el.render())).toContain('No new UPnP server found');
    });

    it('tells the page when a server it knew has moved, though none is new', async () => {
        const moved = { ...MINIM, location: 'http://10.0.0.77:9791/minim/Upnp/device.xml' };
        apiGet.mockResolvedValueOnce([moved]).mockResolvedValueOnce([moved, OTHER]);
        const el = card();
        await el._scan();
        expect(el._result).toBe('no-new');
        expect(el.dispatchEvent).toHaveBeenCalledOnce();
        expect(el.dispatchEvent.mock.calls[0][0].type).toBe('sources-changed');
    });

    it('says when it found nothing at all', async () => {
        apiGet.mockResolvedValueOnce([]).mockResolvedValueOnce([MINIM, OTHER]);
        const el = card();
        await el._scan();
        expect(el._result).toBe('none');
        expect(flat(el.render())).toContain('No UPnP server found');
    });

    it('says that the search failed, not that nothing was found, and lets the button go', async () => {
        apiGet.mockRejectedValueOnce(new Error('boom'));
        const el = card();
        await el._scan();
        expect(flat(el.render())).toContain('The search failed, please try again');
        expect(flat(el.render())).not.toContain('UPnP server found');
        expect(el._scanning).toBe(false);
        expect(el._servers).toEqual([MINIM, OTHER]);
    });

    it('forgets the failure at the next search', async () => {
        apiGet.mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValueOnce([MINIM]).mockResolvedValueOnce([MINIM, OTHER]);
        const el = card();
        await el._scan();
        await el._scan();
        expect(flat(el.render())).not.toContain('The search failed');
        expect(flat(el.render())).toContain('No new UPnP server found');
    });

    it('runs one search at a time', async () => {
        const el = card({ _scanning: true });
        await el._scan();
        expect(apiGet).not.toHaveBeenCalled();
    });
});

/**
 * A swipe on a server asks before removing it: carried a little too far, meaning to
 * scroll, it used to be enough to drop a server from the list.
 */
describe('a swiped UPnP server is removed only once confirmed', () => {
    it('asks by the name the row shows, under the list the screen names', async () => {
        await card()._onSwipeRemove(MINIM.id);
        expect(confirmRemoval).toHaveBeenCalledWith('Remove server', 'MinimServer[pi]', 'UPnP servers');
    });

    it('keeps the server when the user cancels', async () => {
        const el = card();
        await el._onSwipeRemove(MINIM.id);
        expect(apiDelete).not.toHaveBeenCalled();
        expect(el._servers).toEqual([MINIM, OTHER]);
    });

    it('removes it once confirmed, and only it', async () => {
        confirmRemoval.mockResolvedValue(true);
        apiDelete.mockResolvedValue({});
        const el = card();
        await el._onSwipeRemove(MINIM.id);
        expect(apiDelete).toHaveBeenCalledWith(`/library/upnp-known-servers/${encodeURIComponent(MINIM.id)}`);
        expect(el._servers).toEqual([OTHER]);
    });

    it('finishes only once the removal has, then tells the page', async () => {
        confirmRemoval.mockResolvedValue(true);
        let release;
        apiDelete.mockReturnValue(new Promise((r) => { release = r; }));
        const el = card();

        let done = false;
        const handled = el._onSwipeRemove(MINIM.id).then(() => { done = true; });
        await new Promise((r) => setTimeout(r, 0));
        expect(done).toBe(false);

        release();
        await handled;
        expect(el.dispatchEvent).toHaveBeenCalledOnce();
        expect(el.dispatchEvent.mock.calls[0][0].type).toBe('sources-changed');
    });

    it('reads the list back when the core refused, and tells the page nothing', async () => {
        confirmRemoval.mockResolvedValue(true);
        apiDelete.mockRejectedValueOnce(new Error('boom'));
        apiGet.mockResolvedValueOnce([MINIM, OTHER]);
        const el = card();
        await el._onSwipeRemove(MINIM.id);
        expect(el._servers).toEqual([MINIM, OTHER]);
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });

    it('names a server that announced no name by its id, so the question still says which', async () => {
        const el = card({ _servers: [{ id: 'upnp:uuid:blank', friendly_name: '' }] });
        await el._onSwipeRemove('upnp:uuid:blank');
        expect(confirmRemoval).toHaveBeenCalledWith('Remove server', 'upnp:uuid:blank', 'UPnP servers');
    });

    it('asks nothing for a server no longer listed', async () => {
        await card()._onSwipeRemove('upnp:uuid:gone');
        expect(confirmRemoval).not.toHaveBeenCalled();
    });

    it('wires the swipe to the question, not straight to the removal', async () => {
        // The wiring lives in the constructor, which card() runs.
        const el = card({ _servers: [MINIM] });
        await el._swipe._onCommit(MINIM.id);
        expect(confirmRemoval).toHaveBeenCalledOnce();
        expect(apiDelete).not.toHaveBeenCalled();
    });
});

describe('AgUpnpServersCard render', () => {
    it('says it is loading until the first read ends', () => {
        expect(flat(card({ _loaded: false }).render())).toContain('Loading…');
    });

    it('lists each server by its name and the host it answers on, to be swiped away', () => {
        const drawn = flat(card().render());
        expect(drawn).toContain('MinimServer[pi]');
        expect(drawn).toContain('10.0.0.42:9791');
        expect(drawn).toContain('Other');
        expect(drawn.match(/ag-swipe-wrap lib-upnp-wrap/g)).toHaveLength(2);
        // Browsing one is the Sources tab's: no state, nothing that opens it.
        expect(drawn).not.toContain('ag-status-indicator');
    });

    it('offers the search, with a field for an address the network search does not reach', () => {
        const drawn = flat(card({ _servers: [] }).render());
        expect(drawn).toContain('IP, host:port or http://host:port/uuid/Upnp/device.xml');
        expect(drawn).toContain('form-control');
        expect(drawn).toContain('<span>Scan</span>');
        expect(drawn).toContain('Cross-subnet');
        expect(drawn).not.toContain('No UPnP server found');
    });

    it('keeps the button from a second search while one runs', () => {
        const drawn = flat(card({ _scanning: true }).render());
        expect(drawn).toContain('Scanning…');
        expect(drawn).toMatch(/aria-disabled=true/);
    });
});
