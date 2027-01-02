/**
 * Unit tests for ag-rt-monitor — when it asks the box, with the real Lit and the real
 * timer manager.
 *
 * The Performance page stays mounted once opened, whatever tab is shown. Its monitor read
 * the box every 10 s from then on, until the app was closed: behind the library, and with
 * the app in the background (measured in Chromium, 2027-01-02: 3 reads in 31 s in each
 * case, 15 ms of the core's processor apiece on an x86 box).
 *
 * Covers:
 * 1. behind another tab, it asks nothing
 * 2. shown, it reads once at once, then every 10 s
 * 3. the tab left, it stops; back, it reads at once, the table staying in place meanwhile
 * 4. the app in the background, it stops; back on screen, it reads at once — behind
 *    another tab, still nothing
 * 5. taken out of the page, it stops, even told it is shown; put back, it reads again
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const apiGet = vi.fn();
vi.mock('../../api.js', () => ({ apiGet: (...args) => apiGet(...args) }));

import './ag-rt-monitor.js';

const MPD = { name: 'mpd', pid: 838, running: true, policy: 'SCHED_FIFO', priority: 40,
    is_rt: true, audio_threads: true, outranked: false };

/** What the app's event emitter holds for the monitor: name → listeners. */
let listeners;

/**
 * Put a monitor in the page, as the Performance page holds it.
 * @param {boolean} visible - Whether the Performance tab is the one shown.
 * @returns {Promise<HTMLElement>}
 */
async function mount(visible) {
    const el = document.createElement('ag-rt-monitor');
    el.visible = visible;
    document.body.append(el);
    await settle(el);
    return el;
}

/** Let the monitor draw, its read answer, and draw again. */
async function settle(el) {
    await el.updateComplete;
    await vi.advanceTimersByTimeAsync(0);
    await el.updateComplete;
}

/**
 * Show another tab, or come back to this one.
 * @param {HTMLElement} el
 * @param {boolean} visible
 */
async function show(el, visible) {
    el.visible = visible;
    await settle(el);
}

/** How many times the box was asked since the last call. */
function asked() {
    const calls = apiGet.mock.calls.splice(0);
    expect(calls.every(([path]) => path === '/performance/rt-processes')).toBe(true);
    return calls.length;
}

/**
 * Send the app to the background, or bring it back, as sse.js and timer.js see it.
 * @param {boolean} hidden
 */
function background(hidden) {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
    if (!hidden) listeners.get('app-visible')?.forEach((fn) => fn('performance'));
}

beforeEach(() => {
    vi.useFakeTimers();
    apiGet.mockReset().mockResolvedValue([MPD]);
    listeners = new Map();
    vi.stubGlobal('EventEmitter', {
        on: (name, fn) => listeners.set(name, new Set(listeners.get(name)).add(fn)),
        off: (name, fn) => listeners.get(name)?.delete(fn),
    });
});

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    document.dispatchEvent(new Event('visibilitychange'));  // the timers back to a shown app
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('ag-rt-monitor — when it asks the box', () => {
    it('asks nothing while another tab is shown', async () => {
        await mount(false);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(0);
    });

    it('reads once at once when shown, then every 10 s', async () => {
        const el = await mount(true);
        expect(asked()).toBe(1);
        expect(el.querySelector('.rt-monitor-name').textContent).toContain('mpd');
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(3);
    });

    it('stops with the tab left, and reads at once on the way back', async () => {
        const el = await mount(true);
        await show(el, false);
        asked();
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(0);

        await show(el, true);
        expect(asked()).toBe(1);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(3);
    });

    it('keeps its table in place while it reads on the way back', async () => {
        const el = await mount(true);
        await show(el, false);
        let answer;
        apiGet.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        await show(el, true);
        expect(el.querySelector('.rt-monitor-table')).not.toBeNull();

        answer([{ name: 'RoonBridge', running: false }]);
        await settle(el);
        expect(el.querySelector('.rt-monitor-name').textContent).toBe('RoonBridge');
    });

    it('stops with the app in the background, and reads at once when it comes back', async () => {
        await mount(true);
        background(true);
        asked();
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(0);

        background(false);
        expect(asked()).toBe(1);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(3);
    });

    it('asks nothing when the app comes back on another tab', async () => {
        await mount(false);
        background(true);
        background(false);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(0);
    });

    it('stops once taken out of the page, and reads again once put back', async () => {
        const el = await mount(true);
        el.remove();
        asked();
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(0);

        await show(el, false);
        await show(el, true);
        background(true);
        background(false);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(0);

        document.body.append(el);
        await settle(el);
        expect(asked()).toBe(1);
        await vi.advanceTimersByTimeAsync(31_000);
        expect(asked()).toBe(3);
    });
});
