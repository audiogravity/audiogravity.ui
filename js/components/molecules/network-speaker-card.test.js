/**
 * Unit tests for network-speaker-card.js — how the speaker cards read the box's outputs.
 *
 * Each card asked for the same list on its own: nine requests as the app opened (three
 * cards, each reading as it is created and twice as the stream connects), and one per card
 * each time the output changed. What a card does with the list is tested with each card
 * (ag-upnp-renderer-card, ag-cast-renderer-card, ag-airplay-renderer-card).
 *
 * Covers:
 * 1. cards that ask at the same moment share one request, and each keeps its own speakers
 * 2. a card that asks while an answer is on its way gets one of its own, sent after it asked
 * 3. a request that fails is told to every card that shared it, and the next one is sent
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { requestUpdate() {} connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: '',
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn() }));
vi.mock('../../core/SwipeToDismissController.js', () => ({ SwipeToDismissController: class {} }));
vi.mock('../../ui-helpers.js', () => ({ confirmRemoval: vi.fn(), showToast: vi.fn() }));
vi.mock('../../library-api.js', () => ({ tellTracksLeftBehind: vi.fn() }));
vi.mock('../utils-lit.js', () => ({ searchErrorMessage: vi.fn() }));
vi.mock('./network-speaker-rows.js', () => ({ AUDIO_OUTPUT_CHANGED: 'audio-output-changed' }));

import { apiGet } from '../../api.js';
import { NetworkSpeakerCard } from './network-speaker-card.js';

/** A card of one kind of speaker, as each card declares itself. */
const cardOf = (outputType) => {
    const Card = class extends NetworkSpeakerCard {};
    Object.assign(Card, { outputType, routePrefix: '/x', idField: 'id', subscribeStatus: () => () => {} });
    return new Card();
};
const SALON = { id: 'cast-1', type: 'cast_renderer' };
const HIFI = { id: 'udn-1', type: 'upnp_renderer' };
const KITCHEN = { id: 'cast-2', type: 'cast_renderer' };

beforeEach(() => vi.resetAllMocks());

describe('the cards read the outputs', () => {
    it('in one request when they ask together, each keeping its own speakers', async () => {
        apiGet.mockResolvedValue([SALON, HIFI]);
        const [chosen, managed, upnp] = [cardOf('cast_renderer'), cardOf('cast_renderer'), cardOf('upnp_renderer')];
        await Promise.all([chosen._load(), managed._load(), upnp._load()]);
        expect(apiGet.mock.calls).toEqual([['/player/outputs']]);
        expect([chosen, managed, upnp].map((card) => card._known)).toEqual([[SALON], [SALON], [HIFI]]);
    });

    it('in another one while an answer is on its way: it may be from before the change', async () => {
        const answers = [];
        apiGet.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
        const [first, second] = [cardOf('cast_renderer'), cardOf('cast_renderer')];
        const loaded = [first._load()];
        await vi.waitFor(() => expect(answers).toHaveLength(1));
        loaded.push(second._load());
        await vi.waitFor(() => expect(answers).toHaveLength(2));
        answers[1]([KITCHEN]);
        answers[0]([SALON]);
        await Promise.all(loaded);
        expect(second._known).toEqual([KITCHEN]);
    });

    it('again after one that failed, which every card that shared it was told of', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        apiGet.mockRejectedValueOnce(new Error('down')).mockResolvedValue([SALON]);
        const cards = [cardOf('cast_renderer'), cardOf('cast_renderer')];
        for (const card of cards) card._known = [KITCHEN];
        await Promise.all(cards.map((card) => card._load()));
        expect(cards.map((card) => card._known)).toEqual([[], []]);
        await cards[0]._load();
        expect(cards[0]._known).toEqual([SALON]);
        expect(apiGet).toHaveBeenCalledTimes(2);
    });
});
