/**
 * @module AgUpnpServersCard
 * @description The UPnP / DLNA media servers the box knows, in the library's Manage
 * screen: the list (GET /library/upnp-known-servers), a swipe that forgets one once
 * confirmed (DELETE /library/upnp-known-servers/{id}), and the search — SSDP on the
 * local network, plus the address of one on another subnet, which the multicast does
 * not reach (GET /library/upnp-servers?hosts=…).
 *
 * The core adds what a search finds to the servers it knows: one that is off meanwhile
 * stays in the list, until a swipe forgets it or another server answers at its address.
 * The list is read back from the core afterwards rather than worked out here. Browsing a
 * server is chosen in the Sources tab, which lists the same servers with the same rows
 * (upnp-server-rows.js).
 *
 * Pro: mounted by Manage once the licence opens the media servers, never before.
 *
 * @element ag-upnp-servers-card
 *
 * @fires sources-changed - Bubbles when the servers the box knows changed, or the name or
 *   the address of one: the Sources tab and the search list them, and open them there.
 *
 * @dependency css/components/library-sources.css (lib-upnp-*, lib-inline-* classes)
 */

import { LitElement, html, nothing } from 'lit';
import { apiGet, apiDelete } from '../../api.js';
import { confirmRemoval } from '../../ui-helpers.js';
import { iconWifi } from '../../ag-icons.js';
import { SwipeToDismissController, swipeRow } from '../../core/SwipeToDismissController.js';
import { searchErrorMessage } from '../utils-lit.js';
import { upnpServerHeader } from './upnp-server-rows.js';

/** How long the search listens for servers to answer, in seconds. */
const SEARCH_TIMEOUT_S = 6;

/**
 * What the page keeps of a list of servers, as one comparable value: which they are, and
 * the name and the address it shows and opens them by.
 * @param {Array<{id: string, friendly_name?: string, location?: string}>} servers
 * @returns {string}
 */
const asKept = (servers) => servers
    .map(s => [s.id, s.friendly_name, s.location].join('\t')).sort().join('\n');

class AgUpnpServersCard extends LitElement {

    static properties = {
        _servers:   { state: true },   // GET /library/upnp-known-servers
        _loaded:    { state: true },   // a first read has ended
        _scanning:  { state: true },
        _extraHost: { state: true },   // an address the multicast cannot reach
        _result:    { state: true },   // what the last search found: null | 'none' | 'no-new'
        _scanError: { state: true },   // why the last search failed | null
    };

    /** @override Light DOM — inherits global CSS. */
    createRenderRoot() { return this; }

    constructor() {
        super();
        this._servers   = [];
        this._loaded    = false;
        this._scanning  = false;
        this._extraHost = '';
        this._result    = null;
        this._scanError = null;
        this._swipe = new SwipeToDismissController(this, {
            onCommit: (id) => this._onSwipeRemove(id),
        });
    }

    connectedCallback() {
        super.connectedCallback();
        this._load();
    }

    /**
     * Read the servers again: Manage, shown again, asks it of every card. A server
     * added or forgotten from another device meanwhile is told to the page, as a search
     * here tells it: Sources lists them. What the last search said stays under its
     * button.
     * @returns {Promise<void>}
     */
    async reload() {
        const before = asKept(this._servers);
        await this._load();
        if (asKept(this._servers) !== before) this._announce();
    }

    /** Read the servers the box knows. A failed read keeps what is shown. */
    async _load() {
        try {
            const servers = await apiGet('/library/upnp-known-servers');
            if (Array.isArray(servers)) this._servers = servers;
        } catch (e) {
            console.warn('[upnp-servers] Load failed:', e.message);
        } finally {
            this._loaded = true;
        }
    }

    /** Tell the page the servers the box knows changed: Sources and the search list them. */
    _announce() {
        this.dispatchEvent(new CustomEvent('sources-changed', { bubbles: true }));
    }

    /**
     * Search the network, and the address typed if any; then read back what the core
     * kept, and say so when nothing new was found — or why the search failed.
     */
    async _scan() {
        if (this._scanning) return;
        this._scanning = true;
        this._result   = null;
        this._scanError = null;
        const before = this._servers;
        try {
            const params = new URLSearchParams({ timeout: String(SEARCH_TIMEOUT_S) });
            const hosts = this._extraHost.trim();
            if (hosts) params.set('hosts', hosts);
            const found = await apiGet(`/library/upnp-servers?${params}`);
            const known = new Set(before.map(s => s.id));
            const list = Array.isArray(found) ? found : [];
            this._result = list.length === 0 ? 'none'
                : list.every(s => known.has(s.id)) ? 'no-new' : null;
            await this._load();
            if (asKept(this._servers) !== asKept(before)) this._announce();
        } catch (e) {
            console.error('[upnp-servers] Discovery failed:', e);
            this._scanError = searchErrorMessage(e);
        } finally {
            this._scanning = false;
        }
    }

    /**
     * A swipe on a server's row asks before forgetting it: carried a little too far,
     * meaning to scroll, it used to be enough to drop a server from the list. A device
     * may announce an empty name; the question then names its id, so it still says
     * which server it means.
     * @param {string} id - The swiped server's id.
     */
    async _onSwipeRemove(id) {
        const srv = this._servers.find(s => s.id === id);
        if (!srv) return;
        if (!await confirmRemoval('Remove server', srv.friendly_name || srv.id, 'UPnP servers')) return;
        await this._remove(srv);
    }

    /**
     * Forget a server: gone from the list at once, read back if the core refused.
     * @param {{id: string}} srv
     */
    async _remove(srv) {
        this._servers = this._servers.filter(s => s.id !== srv.id);
        try {
            await apiDelete(`/library/upnp-known-servers/${encodeURIComponent(srv.id)}`);
            this._announce();
        } catch (e) {
            console.error('[upnp-servers] Remove failed:', e);
            await this._load();
        }
    }

    render() {
        if (!this._loaded) {
            return html`<div class="lib-empty" style="padding:12px 0">Loading…</div>`;
        }
        return html`
            ${this._servers.map(srv => html`
                <div class="ag-swipe-wrap lib-upnp-wrap">
                    <div class="ag-swipe-reveal" aria-hidden="true">Remove</div>
                    <div class="lib-src-card" ${swipeRow(this._swipe, srv.id)}>
                        ${upnpServerHeader(srv)}
                    </div>
                </div>
            `)}
            ${this._renderSearch()}
        `;
    }

    /** The search: an optional address, the button, what the last search found. */
    _renderSearch() {
        return html`
            <div class="lib-upnp-discover">
                <div class="lib-inline-row">
                    <input
                        class="form-control lib-inline-input"
                        type="text"
                        placeholder="IP, host:port or http://host:port/uuid/Upnp/device.xml"
                        .value=${this._extraHost}
                        @input=${(e) => { this._extraHost = e.target.value; }}
                        @keydown=${(e) => e.key === 'Enter' && this._scan()}
                    />
                    <button
                        class="action-btn compact"
                        aria-disabled=${this._scanning ? 'true' : 'false'}
                        @click=${this._scan}
                    >
                        ${this._scanning
                            ? html`<span>Scanning…</span>`
                            : html`
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none"
                                    stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                                    ${iconWifi}
                                </svg>
                                <span>Scan</span>
                            `
                        }
                    </button>
                </div>
                ${this._scanError || this._result ? html`
                    <div class="lib-empty" style="padding:0">
                        ${this._scanError
                            ?? (this._result === 'none' ? 'No UPnP server found' : 'No new UPnP server found')}
                    </div>
                ` : nothing}
                <p class="lib-inline-help">
                    <b>Cross-subnet</b> (ohnet / MinimServer) — enter the full device URL.<br>
                    Find it in your MinimServer config:
                    <code>http://&lt;host&gt;:9791/&lt;minimserver.udn&gt;/Upnp/device.xml</code>
                </p>
            </div>
        `;
    }
}

customElements.define('ag-upnp-servers-card', AgUpnpServersCard);

export { AgUpnpServersCard };
