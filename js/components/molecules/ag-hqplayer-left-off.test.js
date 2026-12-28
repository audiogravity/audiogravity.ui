/**
 * Unit tests for ag-hqplayer-left-off.js — this box's own HQPlayer left switched off as the
 * output, on a box without Pro.
 *
 * Rendered for real. Covers:
 * - nothing shown, unless an HQPlayer runs on this box and is switched off
 * - what is asked of the core: the one route it answers without Pro
 * - turning it back on: said while it goes, taken once, then gone; refused, or done but
 *   wanting something, in the core's words
 * - following a switch another device asked for, and HQPlayer stopping
 *
 * Waiting for the core is the base class's (hqplayer-card.test.js).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// api.js demands authentication at import time and throws in this environment.
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPut: vi.fn() }));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn() }));

import { apiGet, apiPut } from '../../api.js';
import { showToast } from '../../ui-helpers.js';
import './ag-hqplayer-left-off.js';

const ROUTE = '/hqplayer/use-as-output';
/** What the core answers there while its own HQPlayer runs, switched off. */
const LEFT_OFF = { use_as_output: false, local: true, switching: false };
const ON = { ...LEFT_OFF, use_as_output: true };

/** Mount the card, the core answering `state`, and wait for it to be read. */
async function mount(state) {
    apiGet.mockResolvedValue(state);
    const el = document.createElement('ag-hqplayer-left-off');
    document.body.appendChild(el);
    await settle(el);
    return el;
}

/** Let the card read what the core answered, and render it. */
async function settle(el) {
    await vi.advanceTimersByTimeAsync(0);
    await el.updateComplete;
}
const button = (el) => el.querySelector('button');
/** The card's words, on one line. */
const words = (el) => el.textContent.replace(/\s+/g, ' ').trim();

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    window.EventEmitter = { on: vi.fn(), off: vi.fn() };
});
afterEach(() => {
    document.body.innerHTML = '';
    delete window.EventEmitter;
    vi.useRealTimers();
});

describe('ag-hqplayer-left-off — shown only when there is something to turn back on', () => {
    it('says that it runs without a sound, and what turning it back on does', async () => {
        const el = await mount(LEFT_OFF);
        expect(words(el)).toContain('nothing sent to it is heard, Roon included');
        // It holds the DAC then, and the core sends it nothing without Pro: said before.
        expect(words(el)).toContain("it takes this box's DAC");
        expect(words(el)).toContain('Audiogravity cannot play there without Pro');
        expect(button(el).textContent.trim()).toBe('Turn HQPlayer back on');
        expect(button(el).getAttribute('aria-disabled')).toBe('false');
    });

    it.each([
        ['none runs on this box', { use_as_output: false, local: false, switching: false }],
        ['it is the output', ON],
        ['another, on the network, was chosen', { use_as_output: true, local: false, switching: false }],
    ])('shows nothing when %s', async (_why, state) => {
        const el = await mount(state);
        expect(words(el)).toBe('');
        expect(el.querySelector('*')).toBeNull();
    });

    it('shows nothing when the core does not answer, nor before it does', async () => {
        apiGet.mockRejectedValue(new Error('HTTP 404'));
        const el = document.createElement('ag-hqplayer-left-off');
        document.body.appendChild(el);
        await el.updateComplete;
        expect(words(el)).toBe('');
        await settle(el);
        expect(words(el)).toBe('');
    });

    it('asks the core the one route it answers without Pro', async () => {
        const el = await mount(LEFT_OFF);
        await el.reload();
        expect(apiGet.mock.calls.map(([path]) => path)).toEqual([ROUTE, ROUTE]);
    });
});

describe('ag-hqplayer-left-off — turned back on', () => {
    it('says so while it goes, takes one tap, then is gone', async () => {
        const el = await mount(LEFT_OFF);
        let answer;
        apiPut.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
        button(el).click();
        await settle(el);
        expect(button(el).textContent.trim()).toBe('Applying…');
        expect(button(el).getAttribute('aria-disabled')).toBe('true');
        button(el).click();
        expect(apiPut.mock.calls).toEqual([[ROUTE, { enabled: true }]]);

        apiGet.mockResolvedValue(ON);
        answer(ON);
        await settle(el);
        expect(words(el)).toBe('');
        expect(showToast.mock.calls).toEqual([
            ['success', 'HQPlayer is back on', "It has this box's DAC again."]]);
    });

    it('refused, stays and says why', async () => {
        const el = await mount(LEFT_OFF);
        const why = 'Roon Bridge is using the DAC. Stop it, then try again.';
        apiPut.mockRejectedValueOnce(Object.assign(new Error(why), { status: 503, detail: why }));
        button(el).click();
        await settle(el);
        expect(button(el).textContent.trim()).toBe('Turn HQPlayer back on');
        expect(showToast.mock.calls).toEqual([['error', 'HQPlayer output unchanged', why]]);
    });

    it('done but wanting something, is gone and says what', async () => {
        const el = await mount(LEFT_OFF);
        const what = 'HQPlayer Embedded has the DAC but does not answer. Restart it from Services.';
        apiPut.mockRejectedValueOnce(Object.assign(new Error(what), { status: 503, detail: what }));
        apiGet.mockResolvedValue(ON);
        button(el).click();
        await settle(el);
        expect(words(el)).toBe('');
        expect(showToast.mock.calls).toEqual([['error', 'Check HQPlayer', what]]);
    });

    it('from another device, or before the app was opened again: says so until it is', async () => {
        // The setting is on some seconds before the switch is over.
        const el = await mount({ ...ON, switching: true });
        expect(button(el).textContent.trim()).toBe('Applying…');
        apiGet.mockResolvedValue(ON);
        await vi.advanceTimersByTimeAsync(1100);
        await settle(el);
        expect(words(el)).toBe('');
        expect(showToast).not.toHaveBeenCalled();
    });
});

describe('ag-hqplayer-left-off — HQPlayer stopping, and starting', () => {
    it('is read again then', async () => {
        const el = await mount(LEFT_OFF);
        const heard = window.EventEmitter.on.mock.calls.find(([name]) => name === 'service-metrics-sse')[1];
        apiGet.mockResolvedValue({ use_as_output: false, local: false, switching: false });
        heard({ serviceId: 'hqplayerd', metrics: { state: 'inactive' } });
        await settle(el);
        expect(words(el)).toBe('');
        apiGet.mockResolvedValue(LEFT_OFF);
        heard({ serviceId: 'hqplayerd', metrics: { state: 'active' } });
        await settle(el);
        expect(button(el)).not.toBeNull();
    });
});
