import './ag-cast-renderer-card.js';

export default {
    title: 'Molecules/AgCastRendererCard',
    tags: ['autodocs'],
};

/**
 * Default state, as the Outputs tab shows it (`mode="choose"`) — the component loads
 * the known Cast speakers from GET /player/outputs (type='cast_renderer') and listens
 * for cast-renderer-status-update events from the SSE stream. A tap on a speaker makes
 * it the output; the selected speaker shows Disconnect and its volume. Each says
 * "Google Cast" and its address under its name — "Google Cast · 192.0.2.11" —, as the
 * UPnP and AirPlay speakers do.
 *
 * Requires a running backend with the cast_renderer module enabled.
 *
 * @param {string} [mode] - 'choose' (Outputs tab) or 'manage' (Manage).
 * @returns {HTMLElement}
 */
const Template = (mode = 'choose') => {
    const el = document.createElement('ag-cast-renderer-card');
    el.mode = mode;
    el.style.cssText = 'display:block;max-width:420px;padding:var(--spacing-sm);';
    return el;
};

export const Default = () => Template();

/**
 * As Manage shows it (`mode="manage"`): "Scan Cast speakers" searches the network
 * (GET /cast-renderer/discover), and a tap on a speaker found makes it the output,
 * which is how the box comes to know it. A known speaker is forgotten by a swipe.
 */
export const InManage = () => Template('manage');
