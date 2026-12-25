import { expect } from 'storybook/test';
import './ag-library-roon-browser.js';
import { injectLibStyles } from './ag-library-page.js';

/**
 * The organism reads Roon's tree through GET /library/roon-browse once it is on screen
 * (`visible`). There is no core in Storybook: the stories leave it off, and hand the browser
 * a level as the core answers it.
 */

export default {
    title: 'Organisms/LibraryRoonBrowser',
    component: 'ag-library-roon-browser',
    parameters: {
        docs: {
            description: {
                component:
                    'Roon\'s own tree — library, playlists, genres — one level at a time. A long '
                    + 'list comes page after page as the reader nears its end, then on a tap of '
                    + '"Show more". A row that opens has a chevron, an action its Play button.',
            },
        },
    },
};

/** A row as the core answers it. */
const row = (id, title, hint = 'list', subtitle = null) => ({ id, title, subtitle, hint, image_key: null });

const ALBUMS = {
    title: 'Albums', level: 2, total: 479, offset: 0,
    items: [
        row('12:0', 'Fantaisie militaire', 'list', 'Alain Bashung'),
        row('12:1', 'Kind of Blue', 'list', 'Miles Davis'),
        row('12:2', 'You Want It Darker', 'list', 'Leonard Cohen'),
    ],
};
const MENU = {
    title: 'Play Album', level: 4, total: 4, offset: 0,
    items: ['Play Now', 'Add Next', 'Queue', 'Start Radio'].map((title, n) => row(`14:${n}`, title, 'action')),
};
const CRUMBS = ['Library', 'Albums', 'Fantaisie militaire', 'Play Album'].map((title) => ({ title }));

/**
 * Mount the browser on a level.
 * @param {object} level - What GET /library/roon-browse answers.
 * @param {object} [over] - Properties to set.
 * @returns {HTMLElement} Wrapped, ready-to-render element.
 */
const mount = (level, over = {}) => {
    injectLibStyles();
    const el = document.createElement('ag-library-roon-browser');
    el.zoneId = 'zone-1';
    el._ask = async () => level;
    el._applyLevel(level, CRUMBS);
    Object.assign(el, over);
    const wrap = document.createElement('div');
    wrap.style.cssText = 'background: var(--bg-primary); color: var(--text-primary); max-width: 480px;';
    wrap.append(el);
    return wrap;
};

/** A list, its rows opening on the album. */
export const Albums = { render: () => mount({ ...ALBUMS, total: ALBUMS.items.length }) };

/** What Roon offers to do with an album. */
export const Actions = { render: () => mount(MENU) };

/** A list past the rows that load on their own: the next ones wait for a tap. */
export const ShowMore = {
    render: () => mount({ ...ALBUMS, items: Array.from({ length: 1000 }, (_, n) => row(`12:${n}`, `Album ${n + 1}`, 'list', 'Artist')), total: 6478 }),
    play: async ({ canvasElement }) => {
        const browser = canvasElement.querySelector('ag-library-roon-browser');
        await browser.updateComplete;
        await expect(browser.querySelector('.lib-browser-more button').textContent.trim()).toBe('Show more');
    },
};

/** Roon has nothing here: its own row says so, and opens nothing. */
export const NoResults = {
    render: () => mount(
        { title: 'My Live Radio', level: 1, total: 1, offset: 0, items: [row('9:0', 'No Results', null)] },
        { _stack: [{ title: 'My Live Radio' }] }),
    play: async ({ canvasElement }) => {
        const browser = canvasElement.querySelector('ag-library-roon-browser');
        await browser.updateComplete;
        await expect(browser.querySelector('.lib-browser-right svg')).toBeNull();
    },
};

/** Roon is off: the reason stands in place of the list, the top bar stays to try again. */
export const RoonOff = {
    render: () => mount({}, { _error: 'Roon is not connected' }),
    play: async ({ canvasElement }) => {
        const browser = canvasElement.querySelector('ag-library-roon-browser');
        await browser.updateComplete;
        await expect(browser.querySelector('.lib-empty').textContent).toContain('Roon is not connected');
        await expect(browser.querySelector('.lib-browser-refresh-btn')).not.toBeNull();
    },
};
