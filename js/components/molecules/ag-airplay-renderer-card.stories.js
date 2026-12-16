import './ag-airplay-renderer-card.js';

export default {
    title: 'Molecules/AgAirPlayRendererCard',
    tags: ['autodocs'],
};

/**
 * Default state — the component loads the known AirPlay speakers from
 * GET /player/outputs (type='airplay_renderer') and listens for
 * airplay-renderer-status-update events from the SSE stream.
 *
 * "Scan AirPlay speakers" searches the network (GET /airplay-renderer/discover); a tap
 * on a speaker makes it the output, once the box holds what it asks for — the code an
 * Apple TV shows, or the password set on a receiver (ag-airplay-access-dialog). The
 * selected speaker shows Disconnect, its volume, and Pair or Password when it asks.
 *
 * Requires a running backend with the airplay_renderer module enabled.
 */
const Template = () => {
    const el = document.createElement('ag-airplay-renderer-card');
    el.style.cssText = 'display:block;max-width:420px;padding:var(--spacing-sm);';
    return el;
};

export const Default = Template.bind({});
