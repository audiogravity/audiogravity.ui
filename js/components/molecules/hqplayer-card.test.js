/**
 * Unit tests for hqplayer-card.js — what the Outputs tab's HQPlayer card and Manage's
 * share: reading the connection, and each reading it again when the other changed it.
 *
 * Following this box's own HQPlayer as it starts and stops, and naming an instance, are
 * covered through the Outputs card (ag-hqplayer-output.test.js), which inherits them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn() }));
vi.mock('../utils-lit.js', () => ({ loadConnection: vi.fn() }));

import { apiGet } from '../../api.js';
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
