/**
 * Unit tests for PagedRowsController — the rows of a level of a library browser, read a
 * page at a time. The host is a real Lit component that draws as the browsers do: its rows
 * and their end, or "Loading…" while another level is on its way.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LitElement, html } from 'lit';
import { stubIntersectionObserver } from '../test-utils.js';
import { AUTO_LOAD_ROWS, PAGE_SIZE, PagedRowsController } from './PagedRowsController.js';

class PagedHost extends LitElement {
    static properties = { _loading: { state: true } };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this._loading = false;
        this.fetchPage = vi.fn();
        this.pages = new PagedRowsController(this, {
            sentinelId: 'the-end', fetchPage: (offset) => this.fetchPage(offset) });
    }

    render() {
        if (this._loading) return html`<p>Loading…</p>`;
        return html`${this.pages.rows.map((row) => html`<i>${row}</i>`)}${this.pages.end()}`;
    }
}
customElements.define('paged-host', PagedHost);

/** `count` rows, from the one numbered `first`. */
const rows = (first, count) => Array.from({ length: count }, (_, n) => first + n);

/** Let the page asked for land, and the render that follows. */
async function settle(host) {
    for (let i = 0; i < 4; i += 1) {
        await new Promise((r) => setTimeout(r, 0));
        await host.updateComplete;
    }
}

/**
 * A host that lists `level`, served a page at a time.
 * @param {number} length - How many rows the level holds.
 * @param {number} [total=length] - How many its server says it holds.
 */
async function listing(length, total = length) {
    const host = document.createElement('paged-host');
    host.fetchPage.mockImplementation(async (offset) => ({
        items: rows(offset, Math.max(0, Math.min(PAGE_SIZE, length - offset))), total }));
    document.body.appendChild(host);
    host.pages.show(await host.fetchPage(0));
    host.fetchPage.mockClear();
    await settle(host);
    return host;
}

const listed = (host) => [...host.querySelectorAll('i')].map((i) => Number(i.textContent));
const end = (host) => host.querySelector('#the-end');
const more = (host) => host.querySelector('.lib-browser-more button');

let observers;
beforeEach(() => { observers = stubIntersectionObserver(); });
afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
});

describe('PagedRowsController — to the end of a level', () => {
    it('adds the rows after those listed, page after page, then stops watching', async () => {
        const host = await listing(450);
        observers.at(-1).fire();
        await settle(host);
        observers.at(-1).fire();
        await settle(host);

        expect(host.fetchPage.mock.calls).toEqual([[200], [400]]);
        expect(listed(host)).toEqual(rows(0, 450));
        expect(end(host)).toBeNull();
        expect(observers.every((o) => o.disconnected)).toBe(true);
    });

    it('goes on after a page that came short, while the level holds more', async () => {
        const host = await listing(450);
        host.fetchPage.mockResolvedValueOnce({ items: rows(200, 30), total: 450 });
        observers.at(-1).fire();
        await settle(host);
        observers.at(-1).fire();
        await settle(host);

        expect(host.fetchPage.mock.calls).toEqual([[200], [230]]);
        expect(listed(host)).toEqual(rows(0, 430));
        expect(end(host)).not.toBeNull();
    });

    it('stops at an empty page, whatever count its server gave', async () => {
        const host = await listing(200, 999);
        observers.at(-1).fire();
        await settle(host);

        expect(host.fetchPage).toHaveBeenCalledTimes(1);
        expect(end(host)).toBeNull();
    });

    it('goes by full pages when its server gives no count', async () => {
        const host = await listing(250, 0);
        expect(end(host)).not.toBeNull();
        observers.at(-1).fire();
        await settle(host);
        expect(listed(host)).toHaveLength(250);
        expect(end(host)).toBeNull();
    });

    it('waits for a tap on "Show more" once the level is long', async () => {
        const host = await listing(AUTO_LOAD_ROWS + 250);
        while (end(host)) {
            observers.at(-1).fire();
            await settle(host);
        }
        expect(listed(host)).toHaveLength(AUTO_LOAD_ROWS);

        let land;
        const served = host.fetchPage.getMockImplementation();
        host.fetchPage.mockImplementationOnce((offset) => new Promise((r) => { land = () => r(served(offset)); }));
        host.fetchPage.mockClear();
        more(host).click();
        await settle(host);
        expect(more(host).getAttribute('aria-disabled')).toBe('true');
        more(host).click();                       // a second tap while the page is on its way
        land();
        await settle(host);
        expect(host.fetchPage.mock.calls).toEqual([[AUTO_LOAD_ROWS]]);
        expect(listed(host)).toHaveLength(AUTO_LOAD_ROWS + PAGE_SIZE);
        expect(more(host).getAttribute('aria-disabled')).toBe('false');

        more(host).click();
        await settle(host);
        expect(listed(host)).toEqual(rows(0, AUTO_LOAD_ROWS + 250));
        expect(more(host)).toBeNull();
    }, 20000);
});

describe('PagedRowsController — from one level to another', () => {
    it('drops the page of a level left meanwhile', async () => {
        const host = await listing(450);
        let land;
        host.fetchPage.mockImplementationOnce(() => new Promise((r) => { land = r; }));
        observers.at(-1).fire();
        host.pages.show({ items: ['a', 'b'], total: 2 });
        land({ items: rows(200, 200), total: 450 });
        await settle(host);

        expect(host.pages.rows).toEqual(['a', 'b']);
        expect(host.pages.loadingMore).toBe(false);
        expect(end(host)).toBeNull();
    });

    it('goes on with the level it was on when the other could not be opened', async () => {
        const host = await listing(450);
        let land;
        host.fetchPage.mockImplementationOnce(() => new Promise((r) => { land = r; }));
        observers.at(-1).fire();                  // a page is on its way…
        host._loading = true;                     // …when another level is asked for
        await settle(host);
        expect(observers.every((o) => o.disconnected)).toBe(true);
        land({ items: rows(200, 200), total: 450 });
        await settle(host);
        host._loading = false;                    // refused: the same list, and its page
        await settle(host);
        expect(listed(host)).toEqual(rows(0, 400));

        observers.at(-1).fire();
        await settle(host);
        expect(listed(host)).toEqual(rows(0, 450));
    });

    it('asks for no page while another level is on its way', async () => {
        const host = await listing(450);
        host._loading = true;
        expect(await host.pages.loadMore()).toBe(false);
        expect(host.fetchPage).not.toHaveBeenCalled();
    });

    it('empties the list when it is given no level', async () => {
        const host = await listing(450);
        host.pages.show();
        await settle(host);
        expect(listed(host)).toEqual([]);
        expect(end(host)).toBeNull();
    });
});

describe('PagedRowsController — a page that fails', () => {
    it('is asked for again when the reader comes back to the end, not in a loop', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const host = await listing(450);
        host.fetchPage.mockRejectedValueOnce(new Error('server gone'));
        const watching = observers.length;
        observers.at(-1).fire();
        await settle(host);
        expect(host.fetchPage).toHaveBeenCalledTimes(1);
        expect(observers).toHaveLength(watching);   // the same observer: no new report
        expect(host.textContent).not.toContain('Loading…');

        observers.at(-1).fire();
        await settle(host);
        expect(listed(host)).toEqual(rows(0, 400));
    });
});
