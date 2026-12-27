/**
 * Unit tests for ag-chain-line.js — the line at the top of the library's Sources and
 * Outputs: what is in the player, from where to where.
 *
 * Mounted for real (Lit in jsdom); the player stream is the shared one, replaced here by
 * a hand that sends states. What the line says of a state is chainLine's, tested in
 * player-utils.test.js: this pins what the component does with it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

/** The callback the line subscribed with, to send it states by hand. */
let send = null;
const unsubscribe = vi.fn();
vi.mock('../../library-store.js', () => ({
    subscribePlayerState: vi.fn((cb) => { send = cb; return unsubscribe; }),
}));

const { AgChainLine, CHAIN_STATUS_WORDS } = await import('./ag-chain-line.js');

const BOX = {
    outputs: [{ id: 'local', type: 'local', name: 'Heed Abacus', reachable: true, active: true }],
    active_output_id: 'local',
};
const path = (...labels) => labels.map(label => ({ label, active: true, link: null }));
const QOBUZ_PLAYING = {
    ...BOX,
    playback_status: 'Playing',
    signal_path: path('Qobuz', 'MPD', 'USB', 'Heed Abacus'),
    // MPD's bitrate at that instant, as the core sends it with a lossless track too.
    format: { format: '24bit', sample_rate: '96kHz', codec: 'FLAC', bitrate: '2304kbps' },
    elapsed: 12,
};

/** Mount a line, with the attributes the page gives it. */
async function mount(attrs = {}) {
    const el = document.createElement('ag-chain-line');
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    document.body.appendChild(el);
    await el.updateComplete;
    return el;
}

/** Send a state and wait for the line to draw it. */
async function receive(el, state) {
    send(state);
    await el.updateComplete;
    return el.querySelector('button');
}

const text = (node) => node?.textContent.replace(/\s+/g, ' ').trim() ?? '';

describe('ag-chain-line', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        unsubscribe.mockClear();
        send = null;
    });

    it('draws nothing before the first state: the chosen source, then the chain, would read as a change', async () => {
        const el = await mount({ 'source-name': 'Qobuz' });
        expect(el.querySelector('button')).toBeNull();
    });

    it('is a real button, naming both ends, the state and the format', async () => {
        const el = await mount();
        const line = await receive(el, QOBUZ_PLAYING);
        expect(line.getAttribute('type')).toBe('button');
        expect(line.classList.contains('plain-btn')).toBe(true);
        expect([...line.querySelectorAll('.ag-cl-step')].map(text)).toEqual(['Qobuz', 'Heed Abacus']);
        expect(line.querySelectorAll('.ag-cl-arrow')).toHaveLength(1);
        expect(text(line.querySelector('.ag-cl-state'))).toBe('Playing · FLAC 24bit / 96kHz');
        expect(line.getAttribute('aria-label'))
            .toBe('Qobuz to Heed Abacus, Playing, FLAC 24bit / 96kHz. Open the player');
        expect(line.classList.contains('rest')).toBe(false);
    });

    it('says Playing in green, the colour of the sound coming out', async () => {
        const el = await mount();
        const word = (await receive(el, QOBUZ_PLAYING)).querySelector('.ag-cl-word');
        expect(word.className).toBe('ag-cl-word playing');
    });

    it('says Paused while the player is paused, in grey', async () => {
        const el = await mount();
        const line = await receive(el, { ...QOBUZ_PLAYING, playback_status: 'Paused' });
        const word = line.querySelector('.ag-cl-word');
        expect(text(word)).toBe('Paused');
        expect(word.className).toBe('ag-cl-word paused');
        expect(line.classList.contains('rest')).toBe(false);
    });

    it('with nothing in the player, names the source chosen and the queue\'s output, greyed', async () => {
        const el = await mount({ 'source-name': 'Radio' });
        const line = await receive(el, BOX);
        expect([...line.querySelectorAll('.ag-cl-step')].map(text)).toEqual(['Radio', 'Heed Abacus']);
        expect(text(line.querySelector('.ag-cl-state'))).toBe('Stopped');
        expect(line.classList.contains('rest')).toBe(true);
        expect(line.querySelector('.ag-cl-word').className).toBe('ag-cl-word stopped');
    });

    it('names the Roon zone the page knows, at rest', async () => {
        const el = await mount({ 'source-name': 'Roon', 'rest-output': 'digital' });
        const line = await receive(el, BOX);
        expect([...line.querySelectorAll('.ag-cl-step')].map(text)).toEqual(['Roon', 'digital']);
    });

    it('follows the source chosen while nothing plays', async () => {
        const el = await mount({ 'source-name': 'Radio' });
        await receive(el, BOX);
        el.setAttribute('source-name', 'Tidal');
        await el.updateComplete;
        expect(text(el.querySelector('.ag-cl-step'))).toBe('Tidal');
    });

    it('says Unreachable in orange when the output chosen does not answer, the line greyed at rest', async () => {
        const el = await mount({ 'source-name': 'Qobuz' });
        const line = await receive(el, {
            outputs: [{ id: 'uuid:s', type: 'cast_renderer', name: 'Salon', reachable: false, active: true }],
            active_output_id: 'uuid:s',
        });
        const word = line.querySelector('.ag-cl-word');
        expect(text(word)).toBe('Unreachable');
        expect(word.className).toBe('ag-cl-word unreachable');
        // Nothing in the player: the rest of the line is greyed, the word keeps its colour.
        expect(line.classList.contains('rest')).toBe(true);
    });

    it('says Unreachable in orange while something plays to an output that stopped answering', async () => {
        const el = await mount();
        const line = await receive(el, {
            ...QOBUZ_PLAYING,
            outputs: [{ id: 'local', type: 'local', name: 'Heed Abacus', reachable: false, active: true }],
        });
        expect(line.querySelector('.ag-cl-word').className).toBe('ag-cl-word unreachable');
        expect(line.classList.contains('rest')).toBe(false);
    });

    it('does not say Unreachable of a Roon zone, at rest, for the queue\'s output', async () => {
        const el = await mount({ 'source-name': 'Roon', 'rest-output': 'Living room' });
        const line = await receive(el, {
            outputs: [{ id: 'uuid:s', type: 'upnp_renderer', name: 'Salon', reachable: false, active: true }],
            active_output_id: 'uuid:s',
        });
        expect([...line.querySelectorAll('.ag-cl-step')].map(text)).toEqual(['Roon', 'Living room']);
        expect(text(line.querySelector('.ag-cl-word'))).toBe('Stopped');
    });

    it('keeps both ends whole and lets HQPlayer, in between, give way', async () => {
        const el = await mount();
        const line = await receive(el, {
            ...QOBUZ_PLAYING, signal_path: path('Qobuz', 'HQPlayer Desktop', 'HQPlayer NAA', 'USB', 'Heed Abacus'),
        });
        expect([...line.querySelectorAll('.ag-cl-step')].map(s => [text(s), s.className.trim()]))
            .toEqual([['Qobuz', 'ag-cl-step keep'], ['HQPlayer', 'ag-cl-step mid'], ['Heed Abacus', 'ag-cl-step keep']]);
        expect(line.querySelectorAll('.ag-cl-arrow')).toHaveLength(2);
    });

    it('re-renders nothing for a tick that changes nothing it says', async () => {
        // The core republishes about every three seconds while something plays: the
        // position moves, and so does the bitrate MPD reads at that instant.
        const el = await mount();
        await receive(el, QOBUZ_PLAYING);
        const kept = el._state;
        await receive(el, {
            ...QOBUZ_PLAYING, elapsed: 15, volume: 40,
            format: { ...QOBUZ_PLAYING.format, bitrate: '2187kbps' },
        });
        expect(el._state).toBe(kept);
        await receive(el, { ...QOBUZ_PLAYING, playback_status: 'Paused' });
        expect(el._state).not.toBe(kept);
    });

    it('takes a lossy stream\'s new bitrate: the line writes it', async () => {
        const lossy = (bitrate) => AgChainLine.stateKey({
            ...QOBUZ_PLAYING, format: { format: 'LOSSY', codec: 'AAC', bitrate },
        });
        expect(lossy('193kbps')).not.toBe(lossy('128kbps'));
    });

    it('takes a change of the source the player names', async () => {
        const before = AgChainLine.stateKey({ playback_status: 'Playing', source_name: 'Roon' });
        expect(AgChainLine.stateKey({ playback_status: 'Playing', source_name: 'AirPlay' })).not.toBe(before);
    });

    it('takes a change of the output the player plays on', () => {
        const box = { playback_status: 'Playing', played_on: 'local' };
        expect(AgChainLine.stateKey({ ...box, played_on: 'spk' })).not.toBe(AgChainLine.stateKey(box));
    });

    it('takes a Roon zone of another room, the output named in the box\'s place', () => {
        const here = { ...QOBUZ_PLAYING, zone_display_name: 'Kitchen', zone_elsewhere: false };
        const there = { ...here, zone_elsewhere: true };
        expect(AgChainLine.stateKey(there)).not.toBe(AgChainLine.stateKey(here));
        expect(AgChainLine.stateKey({ ...there, zone_display_name: 'Office' })).not.toBe(AgChainLine.stateKey(there));
    });

    it('opens the full-screen player on what plays now, on a tap', async () => {
        const el = await mount();
        const line = await receive(el, QOBUZ_PLAYING);
        const sent = vi.spyOn(window, 'dispatchEvent');
        try {
            line.click();
            const [event] = sent.mock.calls.find(([e]) => e.type === 'np-expand');
            expect(event.detail).toBeNull();
        } finally {
            sent.mockRestore();
        }
    });

    it('leaves the shared stream when it leaves the page', async () => {
        const el = await mount();
        el.remove();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('has a word for every state the line can be in', () => {
        expect(Object.keys(CHAIN_STATUS_WORDS).sort()).toEqual(['paused', 'playing', 'stopped', 'unreachable']);
    });
});
