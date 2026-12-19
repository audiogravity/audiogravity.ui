/**
 * @module UpnpServerRows
 * @description The row of a UPnP / DLNA media server (MinimServer and the like), shared
 * by the library's Sources tab — where a tap browses it — and its Manage screen — where
 * a swipe forgets it (ag-upnp-servers-card). One server, one look, wherever it is listed.
 *
 * Template functions rather than a component, as network-speaker-rows.js: each screen
 * keeps its own state and hands these what to show.
 *
 * @dependency css/components/library-sources.css (lib-src-* classes)
 */

import { html, nothing } from 'lit';
import { locationHost } from '../utils-lit.js';

/**
 * The head of a media server's row: its mark, its name, the host it answers on, port
 * included (locationHost).
 *
 * @param {{id: string, friendly_name?: string, manufacturer?: string, location?: string}} srv
 *   A server of GET /library/upnp-known-servers. One announcing no name is named by its
 *   id, so the row still says which it is.
 * @param {import('lit').TemplateResult|typeof nothing} [status] - What the row says of
 *   it at its end, if anything.
 * @returns {import('lit').TemplateResult}
 */
export function upnpServerHeader(srv, status = nothing) {
    const minim = srv.manufacturer?.toLowerCase().includes('minimserver');
    return html`
        <div class="lib-src-card-hd">
            <div class="lib-src-ic">${minim
                ? html`<img src="./pics/minimserver.webp" alt="MinimServer" width="28" height="28" style="object-fit:contain">`
                : 'UP'
            }</div>
            <div class="lib-src-col">
                <span class="lib-src-name">${srv.friendly_name || srv.id}</span>
                <span class="lib-src-desc">${locationHost(srv.location, { port: true })}</span>
            </div>
            ${status}
        </div>
    `;
}
