import './ag-airplay-renderer-card.js';

export default {
    title: 'Molecules/AgAirPlayRendererCard',
    tags: ['autodocs'],
};

/**
 * Default state, as the Outputs tab shows it (`mode="choose"`) — the component loads
 * the known AirPlay speakers from GET /player/outputs (type='airplay_renderer') and
 * listens for airplay-renderer-status-update events from the SSE stream. A tap on a
 * speaker makes it the output, once the box holds what it asks for — the code an Apple
 * TV shows, or the password set on a receiver (ag-airplay-access-dialog). The selected
 * speaker shows Disconnect, its volume, and Pair or Password when it asks. Each says its
 * AirPlay, what it asks for and its address under its name — "AirPlay 2 · asks for a
 * code · 192.0.2.46" —, as the UPnP and Cast speakers say theirs.
 *
 * Requires a running backend with the airplay_renderer module enabled.
 *
 * @param {string} [mode] - 'choose' (Outputs tab) or 'manage' (Manage).
 * @returns {HTMLElement}
 */
const Template = (mode = 'choose') => {
    const el = document.createElement('ag-airplay-renderer-card');
    el.mode = mode;
    el.style.cssText = 'display:block;max-width:420px;padding:var(--spacing-sm);';
    return el;
};

export const Default = () => Template();

/**
 * As Manage shows it (`mode="manage"`): "Scan AirPlay speakers" searches the network
 * (GET /airplay-renderer/discover), and a tap on a speaker found makes it the output —
 * after the code or the password it asks for. A known speaker is forgotten by a swipe.
 */
export const InManage = () => Template('manage');
