/**
 * @module PageInView
 * @description Whether the page itself is what the screen shows, rather than a sheet
 * or a window laid over it.
 */

/**
 * Whether the middle of the screen shows the page (`#main-content`), rather than
 * something laid over it: the full-screen player, a window, the settings panel on a
 * phone.
 *
 * A tab change slides the page as a View Transition (js/common.js), and the transition
 * draws the sliding page above everything it does not name. With the full-screen player
 * open, the tab sliding out and the one sliding in were drawn over the player, and the
 * bars kept above the page with them (measured in Chromium at 375×812, 2026-12-01). That
 * happens when the player's Switch or queue button takes you to the library, or when a
 * Pro control sends a Starter box to the licence. Nobody sees the page slide under a
 * sheet, so the tab changes without the slide then.
 *
 * It asks what a finger would reach there, so a layer that lets touches through
 * (`pointer-events: none`) is not seen, and counts as the page. While a transition
 * runs the whole page lets touches through (`:root.vt-active`): a tab changed in those
 * 220 ms changes without the slide.
 *
 * @param {Document} [doc=document] - The document to look at.
 * @param {Window} [win=window] - Its window, for the size of the screen.
 * @returns {boolean} True when the page is what shows in the middle of the screen.
 */
export function pageInView(doc = document, win = window) {
    const page = doc.getElementById('main-content');
    if (!page) return false;
    const hit = doc.elementFromPoint(win.innerWidth / 2, win.innerHeight / 2);
    return !!hit && page.contains(hit);
}
