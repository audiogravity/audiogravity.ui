/**
 * Unit tests for ag-hqplayer-marker.js — HQPlayer's logo in the top bar, while HQPlayer is
 * the output, and where a tap on it leads.
 *
 * Mounted for real (Lit in jsdom); the player stream is the shared one, replaced here by a
 * hand that sends states.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

/** The callback the marker subscribed with, to send it states by hand. */
let send = null;
const unsubscribe = vi.fn();
vi.mock('../../library-store.js', () => ({
    subscribePlayerState: vi.fn((cb) => { send = cb; return unsubscribe; }),
}));

const { subscribePlayerState } = await import('../../library-store.js');
await import('./ag-hqplayer-marker.js');

/** Mount a marker in the document, as the top bar does. */
async function mount() {
    const el = document.createElement('ag-hqplayer-marker');
    document.body.appendChild(el);
    await el.updateComplete;
    return el;
}

/** Send a state, and give the logo the marker then shows, a button; null for none. */
async function receive(el, state) {
    send(state);
    await el.updateComplete;
    return el.querySelector('button');
}

afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
    send = null;
});

describe('ag-hqplayer-marker', () => {
    it('shows HQPlayer\'s logo while it is the output, and says so to who cannot see it', async () => {
        const logo = await receive(await mount(), { hqplayer_output: true });
        const picture = logo.querySelector('img');
        expect(picture.getAttribute('src')).toBe('./pics/hqplayer.webp');
        // The button has the name: the picture would say it twice.
        expect(logo.getAttribute('aria-label')).toBe('HQPlayer is the output, open Outputs');
        expect(picture.alt).toBe('');
    });

    it('opens the library\'s Outputs on HQPlayer\'s card at a tap', async () => {
        const logo = await receive(await mount(), { hqplayer_output: true });
        const asked = vi.fn();
        window.addEventListener('lib-goto', asked);
        try { logo.click(); } finally { window.removeEventListener('lib-goto', asked); }
        // For AG's queue: Roon's zones and an input's connectors have no such card.
        expect(asked.mock.calls.map(([e]) => e.detail))
            .toEqual([{ view: 'outputs', source_id: 'src_mpd', section: 'hqplayer' }]);
    });

    it('goes and comes with the switch', async () => {
        const el = await mount();
        for (const on of [true, false, true]) {
            expect(await receive(el, { hqplayer_output: on }) !== null).toBe(on);
        }
    });

    it.each([
        ['before the first state', undefined],
        ['for a core that does not know the field', { playback_status: 'Playing' }],
        ['when there is no state', null],
    ])('draws nothing %s', async (_when, state) => {
        const el = await mount();
        if (state !== undefined) await receive(el, state);
        expect(el.querySelector('button, img')).toBeNull();
    });

    it('joins the shared player stream once, and leaves it once removed', async () => {
        const el = await mount();
        expect(subscribePlayerState).toHaveBeenCalledTimes(1);
        expect(unsubscribe).not.toHaveBeenCalled();
        el.remove();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
});
