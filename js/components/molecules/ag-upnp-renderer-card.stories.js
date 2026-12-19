import './ag-upnp-renderer-card.js';

export default {
    title: 'Molecules/AgUpnpRendererCard',
    tags: ['autodocs'],
};

/**
 * Default state, as the Outputs tab shows it (`mode="choose"`) — the component loads
 * the known UPnP renderers from GET /player/outputs and listens for
 * renderer-status-update events from the SSE stream. A tap on a renderer makes it the
 * output; the selected one shows Disconnect and its volume. Each says "UPnP" and its
 * address under its name — "UPnP · 192.0.2.10" —, as the Cast and AirPlay speakers do.
 *
 * Requires a running backend with the upnp_renderer module enabled.
 *
 * @param {string} [mode] - 'choose' (Outputs tab) or 'manage' (Manage).
 * @returns {HTMLElement}
 */
const Template = (mode = 'choose') => {
    const el = document.createElement('ag-upnp-renderer-card');
    el.mode = mode;
    el.style.cssText = 'display:block;max-width:420px;padding:var(--spacing-sm);';
    return el;
};

export const Default = () => Template();

/**
 * As Manage shows it (`mode="manage"`): "Scan renderers" searches the network, and a
 * tap on a renderer found makes it the output, which is how the box comes to know it.
 * A known renderer is forgotten by a swipe.
 */
export const InManage = () => Template('manage');
