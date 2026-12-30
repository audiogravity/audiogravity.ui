/**
 * Unit tests for SectionInViewController — the section a library screen is opened on, brought
 * under the library's bar and kept there while the cards above it fill in, until the reader
 * takes the page, or SETTLE_MS.
 *
 * jsdom lays nothing out: the places, what scrolls and the observer are set by hand. Where a
 * section lands on a real page was measured in Chromium.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./keep-in-view.js', () => ({ scrollParent: vi.fn() }));

import { scrollParent } from './keep-in-view.js';
import { SectionInViewController } from './SectionInViewController.js';

/** What scrolls: the page, scrolled by 50 px, its top 20 px down the window. */
let scroller;
/** The observers made, each with the element it watches and what it calls. */
let observers;

/** A library screen on the page, under a bar ending at 100. */
function makeHost({ bar = true } = {}) {
    const barEl = { getBoundingClientRect: () => ({ bottom: 100 }) };
    return {
        controllers: [],
        drawn: true,
        addController(c) { this.controllers.push(c); },
        getClientRects() { return this.drawn ? [{}] : []; },
        closest: () => (bar ? { querySelector: () => barEl } : null),
    };
}

/** A section that stands `top` px down the window. */
function section(top = 400) {
    const el = document.createElement('div');
    el.getBoundingClientRect = () => ({ top });
    return el;
}

beforeEach(() => {
    vi.useFakeTimers();
    scroller = { scrollTop: 50, getBoundingClientRect: () => ({ top: 20 }) };
    scrollParent.mockReturnValue(scroller);
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ scrollMarginTop: '12px' });
    observers = [];
    globalThis.ResizeObserver = class {
        constructor(cb) { this.cb = cb; this.disconnect = vi.fn(); observers.push(this); }
        observe(target) { this.target = target; }
    };
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete globalThis.ResizeObserver;
});

describe('SectionInViewController — the section asked for, under the bar', () => {
    it("scrolls the section to the bar's bottom, less its own margin", () => {
        new SectionInViewController(makeHost(), () => section()).place();
        expect(scroller.scrollTop).toBe(50 + 400 - 100 - 12);
    });

    it('goes by the scroller\'s top when there is no bar', () => {
        new SectionInViewController(makeHost({ bar: false }), () => section()).place();
        expect(scroller.scrollTop).toBe(50 + 400 - 20 - 12);
    });

    it('scrolls back to the top when none is asked for, or it is not drawn yet', () => {
        new SectionInViewController(makeHost(), () => null).place();
        expect(scroller.scrollTop).toBe(0);
    });

    it('does nothing when nothing scrolls', () => {
        scrollParent.mockReturnValue(null);
        expect(() => new SectionInViewController(makeHost(), () => section()).place()).not.toThrow();
    });

    it('leaves the page of the tab being left alone, and places the section once its own shows', () => {
        // Asked for from another tab, the screen is not laid out until the tabs have slid.
        const host = makeHost();
        host.drawn = false;
        new SectionInViewController(host, () => section()).place();
        expect(scroller.scrollTop).toBe(50);
        host.drawn = true;
        observers[0].cb();
        expect(scroller.scrollTop).toBe(50 + 400 - 100 - 12);
    });
});

describe('SectionInViewController — kept there while the cards above fill in', () => {
    /** A controller whose alignments are counted. */
    function counting(host = makeHost()) {
        const ctl = new SectionInViewController(host, () => section());
        ctl._align = vi.fn();
        return ctl;
    }

    it('aligns at once, and again each time the screen grows', () => {
        const ctl = counting();
        ctl.place();
        expect(ctl._align).toHaveBeenCalledTimes(1);
        expect(observers[0].target).toBe(ctl.host);
        observers[0].cb();
        observers[0].cb();
        expect(ctl._align).toHaveBeenCalledTimes(3);
    });

    it('lets go once the reader takes the page', () => {
        for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
            counting().place();
            window.dispatchEvent(new Event(type));
            expect(observers.at(-1).disconnect, type).toHaveBeenCalledTimes(1);
        }
    });

    it('lets go after SETTLE_MS, by itself', () => {
        counting().place();
        vi.advanceTimersByTime(SectionInViewController.SETTLE_MS - 1);
        expect(observers[0].disconnect).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
    });

    it('drops the previous placing when a section is asked for again', () => {
        const ctl = counting();
        ctl.place();
        ctl.place();
        expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
        expect(observers[1].disconnect).not.toHaveBeenCalled();
    });

    it('lets go when the screen is hidden, or leaves the page', () => {
        for (const leave of [(ctl) => ctl.stop(), (ctl) => ctl.host.controllers[0].hostDisconnected()]) {
            const ctl = counting();
            ctl.place();
            leave(ctl);
            expect(observers.at(-1).disconnect).toHaveBeenCalledTimes(1);
        }
    });

    it('still aligns once where there is no ResizeObserver', () => {
        delete globalThis.ResizeObserver;
        const ctl = counting();
        ctl.place();
        expect(ctl._align).toHaveBeenCalledTimes(1);
    });
});
