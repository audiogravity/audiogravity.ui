import './ag-cast-renderer-card.js';

export default {
    title: 'Molecules/AgCastRendererCard',
    tags: ['autodocs'],
};

/**
 * Default state — the component loads the known Cast speakers from
 * GET /player/outputs (type='cast_renderer') and listens for
 * cast-renderer-status-update events from the SSE stream.
 *
 * "Scan Cast speakers" searches the network (GET /cast-renderer/discover); a tap on
 * a speaker makes it the output. The selected speaker shows Disconnect and its volume.
 *
 * Requires a running backend with the cast_renderer module enabled.
 */
const Template = () => {
    const el = document.createElement('ag-cast-renderer-card');
    el.style.cssText = 'display:block;max-width:420px;padding:var(--spacing-sm);';
    return el;
};

export const Default = Template.bind({});
