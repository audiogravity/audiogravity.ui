/**
 * Unit tests for hqplayer-card.js — what the Outputs tab's HQPlayer card and Manage's
 * share: reading the connection, and each reading it again when the other changed it; and
 * what the cards that switch HQPlayer as the output share: waiting for the core to be done
 * with this box's own, whether its answer was lost or another device asked for it.
 *
 * Following this box's own HQPlayer as it starts and stops, and naming an instance, are
 * covered through the Outputs card (ag-hqplayer-output.test.js), which inherits them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPut: vi.fn() }));
vi.mock('../utils-lit.js', () => ({ loadConnection: vi.fn() }));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn() }));

import { apiGet, apiPut } from '../../api.js';
import { asNetworkError } from '../../net-errors.js';
import { showToast } from '../../ui-helpers.js';
import { loadConnection } from '../utils-lit.js';
import { HqplayerCard, HQPLAYER_CONNECTION_CHANGED } from './hqplayer-card.js';

/** A bare card whose loads are counted. */
function makeCard() {
    const card = Object.create(HqplayerCard.prototype);
    card._loadConnection = vi.fn();
    card.dispatchEvent = vi.fn();
    return card;
}

/** Announce a change on window, as a card does. */
const announce = (sender) =>
    window.dispatchEvent(new CustomEvent(HQPLAYER_CONNECTION_CHANGED, { detail: { sender } }));

beforeEach(() => vi.clearAllMocks());

describe('HqplayerCard — each card follows the other', () => {
    it('reads the connection on mount, and again when the other card changed it', () => {
        const card = makeCard();
        card.connectedCallback();
        try {
            expect(card._loadConnection).toHaveBeenCalledTimes(1);
            announce({});
            expect(card._loadConnection).toHaveBeenCalledTimes(2);
        } finally {
            card.disconnectedCallback();
        }
    });

    it('does not read it again for its own change: it already shows it', () => {
        const card = makeCard();
        card.connectedCallback();
        try {
            announce(card);
            expect(card._loadConnection).toHaveBeenCalledTimes(1);
        } finally {
            card.disconnectedCallback();
        }
    });

    it('stops listening when it goes', () => {
        const card = makeCard();
        card.connectedCallback();
        card.disconnectedCallback();
        announce({});
        expect(card._loadConnection).toHaveBeenCalledTimes(1);
    });

    it('announces a change to the other card, naming itself, and to the page', () => {
        const card = makeCard();
        const heard = vi.fn();
        window.addEventListener(HQPLAYER_CONNECTION_CHANGED, heard);
        try {
            card._announceConnectionChange();
        } finally {
            window.removeEventListener(HQPLAYER_CONNECTION_CHANGED, heard);
        }
        expect(heard).toHaveBeenCalledTimes(1);
        expect(heard.mock.calls[0][0].detail.sender).toBe(card);
        const [event] = card.dispatchEvent.mock.calls[0];
        expect(event.type).toBe('sources-changed');
        expect(event.bubbles).toBe(true);
    });
});

describe('HqplayerCard._loadConnection — what the card did show', () => {
    it('hands the card the instance it showed before the read', async () => {
        loadConnection.mockImplementationOnce(async (host) => {
            host._connection = { host: '127.0.0.1', port: 4321, local: true };
        });
        const card = Object.create(HqplayerCard.prototype);
        card._connection = { host: '10.0.4.200', port: 4321, local: false };
        card._connectionLoaded = vi.fn();
        await card._loadConnection();
        expect(card._connectionLoaded).toHaveBeenCalledWith('network|10.0.4.200|4321');
        expect(card._instanceKey()).toBe('local|127.0.0.1|4321');
    });

    it('names no instance before any was read', () => {
        const card = Object.create(HqplayerCard.prototype);
        card._connection = null;
        expect(card._instanceKey()).toBeNull();
    });

    it('does nothing more by default once it is read', () => {
        expect(HqplayerCard.prototype._connectionLoaded('x')).toBeUndefined();
    });
});

// Manage and the Outputs tab ask their cards to read again when shown again: an HQPlayer
// chosen or forgotten from another device reaches the card by no event.
describe('HqplayerCard.reload — a view shown again', () => {
    const MAC = { host: '10.0.4.200', port: 4321, local: false };

    /** A card showing the Mac's HQPlayer, whose read answers `next`. */
    function showingMac(next) {
        loadConnection.mockImplementationOnce(async (host) => { host._connection = next; });
        const card = Object.create(HqplayerCard.prototype);
        card._connection = MAC;
        card._connectionLoaded = vi.fn();
        card._announceConnectionChange = vi.fn();
        return card;
    }

    it('reads the connection again, without the Loading… placeholder, and the card adopts it', async () => {
        const card = showingMac(MAC);
        await card.reload();
        expect(loadConnection).toHaveBeenCalledTimes(1);
        const [host, fetchConnection, , options] = loadConnection.mock.calls[0];
        expect(host).toBe(card);
        expect(options).toEqual({ quiet: true });
        await fetchConnection();
        expect(apiGet).toHaveBeenCalledWith('/hqplayer/connection');
        expect(card._connectionLoaded).toHaveBeenCalledWith('network|10.0.4.200|4321');
    });

    it('tells of another HQPlayer as of one chosen here: the other card, and the page', async () => {
        const forgotten = showingMac(null);
        await forgotten.reload();
        expect(forgotten._announceConnectionChange).toHaveBeenCalledTimes(1);
        const other = showingMac({ host: '127.0.0.1', port: 4321, local: true });
        await other.reload();
        expect(other._announceConnectionChange).toHaveBeenCalledTimes(1);
    });

    it('tells nothing when it is the same one', async () => {
        const card = showingMac({ ...MAC, use_as_output: true });
        await card.reload();
        expect(card._announceConnectionChange).not.toHaveBeenCalled();
    });
});

// This box's own HQPlayer is switched by the core in 3 to 7 s, by itself: a phone out of its
// Wi-Fi meanwhile lost the answer, and its card said "unchanged" and showed the switch
// half-way for as long as the tab stayed open (code review, 2026-12-28).
describe("HqplayerCard — the core switching this box's own HQPlayer", () => {
    const OWN = { host: '127.0.0.1', port: 4321, local: true, use_as_output: true, switching: false };
    const cut = () => asNetworkError(new TypeError('Failed to fetch'));
    const SWITCHING = '/hqplayer/use-as-output';
    let asked;

    beforeEach(() => {
        vi.useFakeTimers();
        for (const mock of [apiGet, apiPut, loadConnection]) mock.mockReset();
        asked = [];
    });
    afterEach(() => vi.useRealTimers());

    /**
     * What the core says of its HQPlayer from now on, one answer per read, the last one
     * for good; an Error when it is out of reach.
     */
    function coreSays(...answers) {
        apiGet.mockImplementation(async (path, retry) => {
            asked.push([path, retry]);
            const answer = answers.length > 1 ? answers.shift() : answers[0];
            if (answer instanceof Error) throw answer;
            return { ...OWN, ...answer };
        });
        // As the real one, quietly: a read that fails leaves the card as it is.
        loadConnection.mockImplementation(async (host, read) => {
            try { host._connection = await read(); } catch { /* kept */ }
        });
    }

    /** A card showing this box's own HQPlayer, which switches it as the output. */
    function card(connection = {}) {
        const c = Object.create(HqplayerCard.prototype);
        Object.assign(c, { _connection: { ...OWN, ...connection }, _switching: false, isConnected: true });
        c._connectionLoaded = vi.fn();
        return c;
    }
    const probes = () => asked.filter(([path]) => path === SWITCHING);

    it('is waited for once a second, by requests that are not sent twice', async () => {
        coreSays({ switching: true }, { switching: true }, { switching: false });
        const over = vi.fn();
        card()._switchOver().then(over);
        await vi.advanceTimersByTimeAsync(1900);
        expect(over).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(200);
        expect(over).toHaveBeenCalledWith(true);
        expect(asked).toEqual(Array(3).fill([SWITCHING, false]));
        await vi.advanceTimersByTimeAsync(5000);
        expect(asked).toHaveLength(3);
    });

    it('is waited for through a network that is not back yet', async () => {
        coreSays(cut(), cut(), { switching: false });
        const over = vi.fn();
        card()._switchOver().then(over);
        await vi.advanceTimersByTimeAsync(2100);
        expect(over).toHaveBeenCalledWith(true);
    });

    it.each([
        ['a core that does not answer any more', cut()],
        ['one that never ends', { switching: true }],
    ])('is not waited for more than a minute: %s', async (_what, answer) => {
        coreSays(answer);
        const over = vi.fn();
        card()._switchOver().then(over);
        await vi.advanceTimersByTimeAsync(59_000);
        expect(over).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2000);
        expect(over).toHaveBeenCalledWith(false);
        const before = asked.length;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(asked).toHaveLength(before);
    });

    it('is waited for no longer once the card is gone', async () => {
        coreSays({ switching: true });
        const c = card();
        const over = vi.fn();
        c._switchOver().then(over);
        await vi.advanceTimersByTimeAsync(1500);
        c.isConnected = false;
        await vi.advanceTimersByTimeAsync(1000);
        expect(over).toHaveBeenCalledWith(false);
        expect(asked).toHaveLength(2);
    });

    it('is followed when another device asked for it: the card reads how it ended', async () => {
        coreSays({ switching: true }, { switching: false }, { switching: false, use_as_output: false });
        const c = card({ switching: true });
        c._followSwitch();
        expect(c._switching).toBe(true);
        await vi.advanceTimersByTimeAsync(1100);
        expect(asked.at(-1)[0]).toBe('/hqplayer/connection');
        expect(c._connection.use_as_output).toBe(false);
        expect(c._switching).toBe(false);
        // Adopted once it is over: while it is switched, a card takes nothing it reads.
        expect(c._connectionLoaded).toHaveBeenLastCalledWith('local|127.0.0.1|4321');
        expect(showToast).not.toHaveBeenCalled();
    });

    it('is followed again when a second one began as the first ended', async () => {
        coreSays({ switching: false }, { switching: true }, { switching: true }, { switching: false });
        const c = card({ switching: true });
        c._followSwitch();
        await vi.advanceTimersByTimeAsync(500);
        expect(c._switching).toBe(true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(c._switching).toBe(false);
        expect(probes()).toHaveLength(3);
    });

    it('is not asked about for ever once the box is off', async () => {
        coreSays(cut());
        const c = card({ switching: true });
        c._followSwitch();
        await vi.advanceTimersByTimeAsync(62_000);
        expect(c._switching).toBe(false);
        const before = asked.length;
        await vi.advanceTimersByTimeAsync(120_000);
        expect(asked).toHaveLength(before);
    });

    it('is left alone by a card gone from the page, and followed again when it is back', async () => {
        coreSays({ switching: true });
        const c = card({ switching: true });
        // As the cards that follow it do: it called itself without end, once gone.
        c._connectionLoaded = vi.fn(() => c._followSwitch());
        c._followSwitch();
        await vi.advanceTimersByTimeAsync(500);
        c.isConnected = false;
        await vi.advanceTimersByTimeAsync(1000);
        expect(c._connectionLoaded).toHaveBeenCalledTimes(2);
        expect(c._switching).toBe(false);
        const before = asked.length;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(asked).toHaveLength(before);

        c.isConnected = true;
        await c._loadConnection();
        expect(c._switching).toBe(true);
        coreSays({ switching: false });
        await vi.advanceTimersByTimeAsync(1100);
        expect(c._switching).toBe(false);
    });

    it('asks nothing when there is none to follow, and follows it once', async () => {
        coreSays({ switching: true });
        const still = card();
        still._followSwitch();
        expect(still._switching).toBe(false);
        expect(still._connectionLoaded).not.toHaveBeenCalled();     // which follows it again, on a card
        const c = card({ switching: true });
        c._followSwitch();
        c._followSwitch();
        await vi.advanceTimersByTimeAsync(0);
        expect(asked).toHaveLength(1);
        c.isConnected = false;
        await vi.advanceTimersByTimeAsync(1000);
    });

    /** Have it switched, its answer cut, and wait for the card to know. */
    async function cutWhileSwitching(c, enabled, ms) {
        apiPut.mockRejectedValue(cut());
        const well = vi.fn();
        c._switchOutput(enabled).then(well);
        await vi.advanceTimersByTimeAsync(ms);
        return well;
    }

    it('done though its answer was lost: shown so, and nothing said', async () => {
        coreSays({ switching: true }, { switching: true, use_as_output: false }, { use_as_output: false });
        const c = card();
        const well = await cutWhileSwitching(c, false, 1500);
        expect(c._switching).toBe(true);          // half-way: not read as its end
        expect(asked.every(([path]) => path === SWITCHING)).toBe(true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(well).toHaveBeenCalledWith(true);
        expect(c._connection.use_as_output).toBe(false);
        expect(c._switching).toBe(false);
        expect(showToast).not.toHaveBeenCalled();
    });

    it('never got, the box answering again: says it is unchanged, and to try again', async () => {
        coreSays(cut(), { use_as_output: true });
        const c = card();
        const well = await cutWhileSwitching(c, false, 1500);
        expect(well).toHaveBeenCalledWith(false);
        expect(c._connection.use_as_output).toBe(true);
        expect(showToast.mock.calls).toEqual([['error', 'HQPlayer output unchanged',
            'The connection to the box was lost. Try again.']]);
    });

    it('with no word of the box since: does not say it is unchanged', async () => {
        coreSays(cut());
        const c = card();
        const well = await cutWhileSwitching(c, false, 62_000);
        expect(well).toHaveBeenCalledWith(false);
        expect(c._switching).toBe(false);
        const [[type, title, words]] = showToast.mock.calls;
        expect([type, title]).toEqual(['error', 'No answer from the box']);
        expect(words).toContain('Cannot reach Audiogravity');
    });

    it('answered for by the relay, the core gone on: waited for as well', async () => {
        // The interface's own server gives up before the core does: 504, and no words.
        coreSays({ switching: true }, { use_as_output: false });
        apiPut.mockRejectedValue(Object.assign(new Error('HTTP 504'), { status: 504, detail: null }));
        const well = vi.fn();
        card()._switchOutput(false).then(well);
        await vi.advanceTimersByTimeAsync(1100);
        expect(well).toHaveBeenCalledWith(true);
        expect(showToast).not.toHaveBeenCalled();
    });

    it.each([
        ['in the core\'s words: they are shown', 503, 'Roon Bridge is using the DAC.', 'Roon Bridge is using the DAC.'],
        ['by a core that broke on it: no number is shown', 500, null, 'The core refused the change.'],
    ])('refused %s at once', async (_what, status, detail, shown) => {
        coreSays({ use_as_output: false });
        apiPut.mockRejectedValue(Object.assign(new Error(detail ?? `HTTP ${status}`), { status, detail }));
        const well = vi.fn();
        card({ use_as_output: false })._switchOutput(true).then(well);
        await vi.advanceTimersByTimeAsync(0);
        expect(well).toHaveBeenCalledWith(false);
        expect(probes()).toHaveLength(0);         // it said how it ended
        expect(showToast.mock.calls).toEqual([['error', 'HQPlayer output unchanged', shown]]);
    });

    it('is not waited for when the HQPlayer is one on the network', async () => {
        const c = card({ host: '10.0.4.200', local: false });
        const well = await cutWhileSwitching(c, false, 0);
        expect(well).toHaveBeenCalledWith(false);
        expect(asked).toEqual([]);
        expect(showToast.mock.calls[0][1]).toBe('No answer from the box');
        expect(c._connection.use_as_output).toBe(true);
    });
});
