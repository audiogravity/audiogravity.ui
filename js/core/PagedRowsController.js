/**
 * @module PagedRowsController
 * @description The rows of the level a library browser shows — a media server's, Roon's —
 * read a page at a time: the next page comes as the reader nears the end, and on a tap of
 * "Show more" once the level is long.
 *
 * Both browsers stopped at their first page: "474 albums" showed 200 on a media server
 * (MinimServer, 2026-11-11), 479 albums showed 100 on Roon (2026-12-25).
 *
 * The host moves from level to level itself — that is where the browsers differ — and hands
 * over the first page of each with {@link PagedRowsController#show}. Everything after that
 * page is here. It renders {@link PagedRowsController#end} after its last row, and nowhere
 * else: what `end()` draws is what has the next page asked for.
 */
import { html, nothing } from 'lit';
import { InfiniteScrollController } from './InfiniteScrollController.js';

/** Rows asked for at a time. */
export const PAGE_SIZE = 200;

/**
 * Rows listed before the next pages wait for a tap on "Show more" rather than coming on
 * their own as the reader scrolls. Every row stays in the page: MinimServer's "6472 items"
 * scrolled to its end took the page from 14 MB and 23,500 elements to 42 MB and 470,000
 * (Chromium, 2026-11-11). Decided with the user: beyond this, more rows only when asked for.
 */
export const AUTO_LOAD_ROWS = 1000;

export class PagedRowsController {
    /**
     * @param {import('lit').ReactiveControllerHost & Element} host - The browser. Its
     *   `_loading` says that another level is on its way (loadWithState).
     * @param {object} options
     * @param {string} options.sentinelId - Id of the element the end of the list is watched
     *   by. One of its own for each browser: the page keeps them all mounted.
     * @param {(offset: number) => Promise<{items?: object[], total?: number}>} options.fetchPage
     *   - Reads the rows of the level on screen from `offset` on, {@link PAGE_SIZE} at most.
     */
    constructor(host, { sentinelId, fetchPage }) {
        this.host = host;
        this.sentinelId = sentinelId;
        this.fetchPage = fetchPage;
        /** @type {object[]} The rows listed so far. */
        this.rows = [];
        /** @type {number} How many the level holds; 0 when its server does not say. */
        this.total = 0;
        /** @type {boolean} Whether the level holds more than what is listed. */
        this.hasMore = false;
        /** @type {boolean} Whether the next page is on its way. */
        this.loadingMore = false;
        /** Bumped by every level listed: a page that lands under an older value is dropped. */
        this._level = 0;
        this._scroll = new InfiniteScrollController(host, {
            selector: `#${sentinelId}`,
            onNearEnd: () => this.loadMore(),
        });
        host.addController(this);
    }

    /** Watch the end of the list while there is one to watch: {@link end} draws it. */
    hostUpdated() {
        this._scroll.sync(this.host.querySelector(`#${this.sentinelId}`) !== null);
    }

    /**
     * List a level, in place of the one before: the pages still on their way for that one are
     * dropped. Until then it goes on as it was, for a host whose other level cannot be opened.
     * @param {{items?: object[], total?: number}} [page] - Its first page; without one, the
     *   list is emptied.
     */
    show(page) {
        this._level += 1;
        this.loadingMore = false;
        this.rows = page?.items ?? [];
        this.total = page?.total ?? 0;
        this.hasMore = this._moreAfter(this.rows);
        this.host.requestUpdate();
    }

    /**
     * Whether the level holds more than what is listed, once `page` has landed. A server may
     * announce 0 when it does not know its count: a full page then says there may be more,
     * and an empty one that there is not.
     *
     * @param {object[]} page - The page just read.
     * @returns {boolean}
     */
    _moreAfter(page) {
        if (!page.length) return false;
        return this.total ? this.rows.length < this.total : page.length === PAGE_SIZE;
    }

    /** Whether the next page comes on its own as the reader nears the end. */
    get _autoLoads() {
        return this.rows.length < AUTO_LOAD_ROWS;
    }

    /**
     * The next page of the level on screen, appended — asked for as the reader nears its end,
     * or by "Show more" past {@link AUTO_LOAD_ROWS}.
     *
     * @returns {Promise<boolean>} Whether a page landed: InfiniteScrollController then looks
     *   at the end again. Not after a failure — the observer waits for the reader to scroll,
     *   rather than asking a server that has just failed, again and again.
     */
    async loadMore() {
        if (this.loadingMore || !this.hasMore || this.host._loading) return false;
        const level = this._level;
        this.loadingMore = true;
        this.host.requestUpdate();
        try {
            const data = await this.fetchPage(this.rows.length);
            if (level !== this._level) return false;   // the reader moved on: another list's page
            const page = data.items ?? [];
            this.rows = [...this.rows, ...page];
            if (data.total) this.total = data.total;
            this.hasMore = this._moreAfter(page);
            return true;
        } catch (e) {
            // BACKLOG: nothing on screen says the list stopped there —
            // audiogravity.ops/BACKLOG.md (🧷).
            console.error(`[${this.host.localName}] load more failed:`, e);
            return false;
        } finally {
            if (level === this._level) {
                this.loadingMore = false;
                this.host.requestUpdate();
            }
        }
    }

    /**
     * What follows the last row: the element the end is watched by, or "Show more".
     * @returns {import('lit').TemplateResult|typeof nothing}
     */
    end() {
        if (!this.hasMore) return nothing;
        if (this._autoLoads) {
            return html`<div id=${this.sentinelId} style="height:1px"></div>
                ${this.loadingMore ? html`<div class="lib-loading">Loading…</div>` : nothing}`;
        }
        return html`
            <div class="lib-browser-more">
                <button class="action-btn secondary compact"
                    aria-disabled=${this.loadingMore ? 'true' : 'false'}
                    aria-busy=${this.loadingMore ? 'true' : 'false'}
                    @click=${() => this.loadMore()}>Show more</button>
            </div>`;
    }
}
