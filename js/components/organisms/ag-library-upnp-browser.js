/**
 * @module AgLibraryUpnpBrowser
 * @description UPnP ContentDirectory tree browser. Navigates any UPnP server
 * (upmpdcli/Tidal, upmpdcli/Qobuz, MinimServer, …) by browsing ObjectIDs.
 * Navigation stack is kept client-side — the backend is fully stateless.
 *
 * Flow:
 *   1. On connect, call GET /library/upnp-browse?location=…&object_id=0 (root)
 *   2. Tap a container → push to stack, browse its ObjectID; the next pages of a long
 *      level load as the reader nears its end
 *   3. Play / "+" on a track → POST /library/upnp-play with action play|add — except a
 *      track played inside an album or a playlist, which plays that album from it on
 *   4. Play / "+" on an album or a playlist → POST /library/queue, the container whole
 *   5. Back button → pop stack, browse parent ObjectID
 *
 * @element ag-library-upnp-browser
 *
 * @attr {string} location     - Device description URL for the selected UPnP server
 * @attr {string} server-name  - Display name of the server (shown in topbar)
 * @attr {string} source-id    - The browsed server's source id, `upnp:<udn>`: the core reads
 *                               it as the server, and routes the queue requests by it
 *
 * @fires lib-upnp-back   - Bubbles. No detail — user pressed back at root level
 * @fires lib-open-np     - Bubbles. No detail — navigate to Now Playing after play
 */
import { LitElement, html } from 'lit';
import { apiGet } from '../../api.js';
import { loadWithState } from '../utils-lit.js';
import {
    upnpPlay, queueItem, queueWithFeedback, playWithFeedback,
} from '../../library-api.js';
import { PagedRowsController, PAGE_SIZE } from '../../core/PagedRowsController.js';
import { upnpFallback, isPlayableContainer } from '../molecules/ag-upnp-item.js';
import '../molecules/ag-library-browser-topbar.js';
import '../molecules/ag-library-breadcrumbs.js';

export class AgLibraryUpnpBrowser extends LitElement {
    static properties = {
        location:     { type: String, attribute: 'location' },
        serverName:   { type: String, attribute: 'server-name' },
        sourceId:     { type: String, attribute: 'source-id' },
        _stack:       { state: true },  // [{objectId, title, kind}]
        _levelTitle:  { state: true },
        _loading:     { state: true },
        _error:       { state: true },
        _acting:      { state: true },  // objectId currently being played
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.location     = '';
        this.serverName   = '';
        this.sourceId     = '';
        this._stack       = [];
        this._levelTitle  = '';
        this._loading     = false;
        this._error       = null;
        this._acting      = null;
        /** The entries of the level on screen. */
        this._pages       = new PagedRowsController(this, {
            sentinelId: 'lib-upnp-sentinel',
            fetchPage: (offset) => {
                const here = this._stack.at(-1);
                return this._fetchPage(here ? here.objectId : '0', this._levelTitle, offset);
            },
        });
    }

    updated(changed) {
        if (changed.has('location') && this.location) {
            this._stack = [];
            Promise.resolve().then(() => this._browse('0', this.serverName || 'Browse'));
        }
    }

    /**
     * One page of a level.
     *
     * @param {string} objectId - The level's ContentDirectory id.
     * @param {string} title - Its display title.
     * @param {number} offset - The first entry asked for.
     * @returns {Promise<{title?: string, total?: number, items?: object[]}>}
     */
    _fetchPage(objectId, title, offset) {
        const params = new URLSearchParams({
            location:  this.location,
            object_id: objectId,
            title,
            offset:    String(offset),
            limit:     String(PAGE_SIZE),
        });
        return apiGet(`/library/upnp-browse?${params}`);
    }

    /** @param {string} objectId @param {string} title */
    async _browse(objectId, title) {
        if (!this.location) return;
        await loadWithState(this, async (isLatest) => {
            const data = await this._fetchPage(objectId, title, 0);
            // An answer overtaken by a later browse would write its list over the newer one.
            if (!isLatest()) return;
            this._levelTitle = data.title || title;
            this._pages.show(data);
        });
    }

    /** Read the level on screen again. */
    _reread() {
        const here = this._stack.at(-1);
        this._browse(here ? here.objectId : '0', here ? here.title : this.serverName || 'Browse');
    }

    /**
     * Ask again for a level that could not be read, once the page shows the browser
     * again: the server opened again may have been switched on since, and at the same
     * address nothing else would ask. A level on screen, or on its way, is left alone.
     */
    retry() {
        if (this._error) this._reread();
    }

    /** Navigate into a container item. */
    _browseInto(item) {
        this._stack = [...this._stack,
            { objectId: item.id, title: item.title, kind: upnpFallback(item) }];
        this._browse(item.id, item.title);
    }

    /** Go back one level in the stack. */
    _browseBack() {
        if (this._stack.length === 0) {
            this.dispatchEvent(new CustomEvent('lib-upnp-back', { bubbles: true }));
            return;
        }
        const newStack = this._stack.slice(0, -1);
        this._stack = newStack;
        const parent = newStack.at(-1);
        if (parent) {
            this._browse(parent.objectId, parent.title);
        } else {
            this._browse('0', this.serverName || 'Browse');
        }
    }

    /** Reset to root. */
    _browseRoot() {
        this._stack = [];
        this._browse('0', this.serverName || 'Browse');
    }

    /**
     * The request a Play or a "+" sends for an entry, or null when it plays nothing.
     *
     * - An album or a playlist of the server, from its row: the whole of it, read by the
     *   core page after page.
     * - A track played inside an album or a playlist: that album from the track on — the
     *   tracks after it follow, the ones before it are left out, as on the HIGHRESAUDIO
     *   and Qobuz pages. The track's id goes with its position: the core finds it again
     *   where it is when it reads the album.
     * - Any other track, and every "+" on a track: that track alone.
     *
     * @param {{id: string, title: string, res?: string, hint?: string, upnp_class?: string,
     *   art_uri?: string, duration?: number}} item - The entry.
     * @param {'play'|'add'} action
     * @returns {(() => Promise<object>)|null}
     */
    _sender(item, action) {
        if (isPlayableContainer(item)) {
            return () => queueItem({
                sourceId:  this.sourceId,
                itemType:  upnpFallback(item),
                itemId:    item.id,
                itemTitle: item.title,
                action,
            });
        }
        if (!item.res) return null;
        const here = this._stack.at(-1);
        if (action === 'play' && (here?.kind === 'album' || here?.kind === 'playlist')) {
            // The row tapped, by its own place: a playlist may hold a track twice under
            // one id, and looking the id up found the first copy whichever was tapped.
            const at = this._pages.rows.filter((i) => i.res).indexOf(item);
            if (at >= 0) {
                return () => queueItem({
                    sourceId:    this.sourceId,
                    itemType:    here.kind,
                    itemId:      here.objectId,
                    itemTitle:   here.title,
                    action,
                    startIndex:  at,
                    startItemId: item.id,
                });
            }
        }
        return () => upnpPlay({
            sourceId:   this.sourceId,
            res:        item.res,
            title:      item.title,
            artUri:     item.art_uri,
            duration:   item.duration,
            serverName: this.serverName,
            action,
        });
    }

    /**
     * Play or enqueue an entry — a track, or an album or a playlist taken whole.
     * @param {{id: string, title: string, res?: string}} item
     * @param {string} action - 'play' | 'add'
     */
    async _play(item, action = 'play') {
        if (this._acting) return;
        const send = this._sender(item, action);
        if (!send) return;
        this._acting = item.id;
        try {
            // Enqueueing gets the same feedback as everywhere else in the library
            // (it used to fail silently here alone); playing only reports failures.
            if (action !== 'play') {
                await queueWithFeedback(send, item.title || 'Track');
                return;
            }
            if (await playWithFeedback(send)) {
                this.dispatchEvent(new CustomEvent('lib-open-np', { bubbles: true }));
            }
        } finally {
            this._acting = null;
        }
    }

    _onUpnpNavigate(e) { this._browseInto(e.detail.item); }

    _onUpnpPlay(e) { this._play(e.detail.item, e.detail.action); }

    render() {
        const { _loading, _error, _levelTitle } = this;
        const { rows } = this._pages;

        if (!this.location) {
            return html`<div class="lib-empty">Select a UPnP server first</div>`;
        }
        if (_loading) return html`<div class="lib-loading">Loading…</div>`;
        if (_error)   return html`<div class="lib-empty">Error: ${_error}</div>`;

        return html`
            <ag-library-browser-topbar
                heading=${_levelTitle || this.serverName || 'Browse'}
                @browser-back=${() => this._browseBack()}
                @browser-refresh=${() => this._reread()}
            ></ag-library-browser-topbar>
            <ag-library-breadcrumbs
                .stack=${this._stack}
                root-label=${this.serverName || 'Root'}
                @breadcrumb-root=${() => this._browseRoot()}
            ></ag-library-breadcrumbs>
            ${rows.length === 0
                ? html`<div class="lib-empty ag-hw-haunt">No items</div>`
                : rows.map(item => html`
                    <ag-upnp-item
                        .item=${item}
                        ?acting=${this._acting === item.id}
                        @upnp-navigate=${this._onUpnpNavigate}
                        @upnp-play=${this._onUpnpPlay}
                    ></ag-upnp-item>
                `)
            }
            ${this._pages.end()}
            <div style="height:12px"></div>
        `;
    }
}

customElements.define('ag-library-upnp-browser', AgLibraryUpnpBrowser);
