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

/**
 * The host a server answers on, read from its device description's address.
 *
 * @param {string} [location] - The server's `location`, e.g.
 *   `http://10.0.0.42:9791/<udn>/Upnp/device.xml`.
 * @returns {string} `10.0.0.42:9791`, or '' when there is no address or it cannot be
 *   read — a server announcing a malformed one must not take the whole list down with it.
 */
export function serverHost(location) {
    if (!location) return '';
    try {
        return new URL(location).host;
    } catch {
        return '';
    }
}

/**
 * The head of a media server's row: its mark, its name, the host it answers on.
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
                <span class="lib-src-desc">${serverHost(srv.location)}</span>
            </div>
            ${status}
        </div>
    `;
}
