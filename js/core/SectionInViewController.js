/**
 * @module SectionInViewController
 * @description Lit Reactive Controller that brings the section a library screen is opened on
 * under the library's top bar, and keeps it there while the cards above it fill in.
 *
 * Two screens are opened on one of their sections from elsewhere: Manage, from a card or a
 * line of Sources and Outputs, and Outputs, from HQPlayer's logo in the app's top bar. Both
 * are longer than most screens, their cards read their own state as they come up, and all the
 * library's views scroll in one element: without this, the section asked for could be left
 * under the mini-player, or wherever the last view had been scrolled to.
 *
 *   this._inView = new SectionInViewController(this, () => this.querySelector('[data-manage="upnp"]'));
 *   this._inView.place();   // each time the screen is opened on a section
 *   this._inView.stop();    // once the screen is hidden: the page now shows another view
 *
 * The host is a block: an inline box, which a custom element is by default, reports no size
 * to a ResizeObserver.
 */
import { scrollParent } from './keep-in-view.js';

export class SectionInViewController {
    /**
     * How long, at most, the section asked for is kept under the top bar while the cards
     * above it are still filling in. Each reads its own state on opening, and a section
     * placed before they answer was pushed down by them.
     * @type {number}
     */
    static SETTLE_MS = 2000;

    /**
     * @param {import('lit').ReactiveControllerHost & HTMLElement} host - The screen, inside
     *   a `.lib-view` of the library page.
     * @param {() => (Element|null)} find - The section asked for; null for none, or for one
     *   not drawn (yet): the screen is then shown from its top.
     */
    constructor(host, find) {
        this.host = host;
        this._find = find;
        /** Ends the placing under way, if any. */
        this._settle = null;
        host.addController?.(this);
    }

    /** Let go of the page when the screen leaves it. */
    hostDisconnected() {
        this.stop();
    }

    /** End the placing under way, if any. */
    stop() {
        this._settle?.abort();
        this._settle = null;
    }

    /**
     * Bring the section asked for under the top bar, and keep it there while the cards
     * above it fill in — until the reader scrolls or touches the page, or SETTLE_MS has
     * passed: from then on the page is theirs. Followed by the size of the screen, not by
     * polling: a ResizeObserver tells when a card above has grown, and when a screen asked
     * for from another tab of the app comes up.
     * @returns {void}
     */
    place() {
        this.stop();
        const settle = new AbortController();
        this._settle = settle;
        const stop = () => settle.abort();
        for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
            window.addEventListener(type, stop, { signal: settle.signal, capture: true, passive: true });
        }
        const timer = setTimeout(stop, SectionInViewController.SETTLE_MS);
        const observer = typeof ResizeObserver === 'function'
            ? new ResizeObserver(() => this._align())
            : null;
        observer?.observe(this.host);
        settle.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            observer?.disconnect();
        });
        this._align();
    }

    /**
     * Scroll the page so the section asked for starts under the library's top bar,
     * by its own `scroll-margin-top`; to the top of the screen when none is.
     *
     * By hand rather than `scrollIntoView`, for keep-in-view.js's reason: that one
     * scrolls every ancestor it can, `.main-content` included, sideways too. The bar is
     * sticky, so its bottom is where the page shows through: measured, not assumed — on
     * a wide screen it stands under the app's own top bar.
     *
     * Not while the screen has no box, its tab still coming up: what would scroll is the
     * page of the tab being left.
     */
    _align() {
        if (!this.host.getClientRects().length) return;
        const scroller = scrollParent(this.host, 'y');
        if (!scroller) return;
        const target = this._find();
        if (!target) {
            scroller.scrollTop = 0;
            return;
        }
        const bar = this.host.closest('.lib-view')?.querySelector('.lib-topbar');
        const top = (bar ?? scroller).getBoundingClientRect()[bar ? 'bottom' : 'top'];
        const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
        scroller.scrollTop += target.getBoundingClientRect().top - top - margin;
    }
}
