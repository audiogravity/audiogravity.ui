import './ag-chain-line.js';

/**
 * The chain line of the library, at the top of Sources and Outputs. Each story hands the
 * line one player state, as the shared player stream would.
 */
export default {
    title: 'Molecules/ChainLine',
    component: 'ag-chain-line',
    parameters: {
        docs: {
            description: {
                component: 'What is in the player, from where to where, its state and its format. '
                    + 'A tap opens the full-screen player.',
            },
        },
    },
};

const BOX = {
    outputs: [{ id: 'local', type: 'local', name: 'Heed Abacus', reachable: true, active: true }],
    active_output_id: 'local',
};
const path = (...labels) => labels.map(label => ({ label, active: true, link: null }));

/**
 * A line showing one state, at a phone's width.
 * @param {object} state - The PlayerState the line receives.
 * @param {object} [attrs] - The page's attributes: `source-name`, `rest-output`.
 * @returns {HTMLElement}
 */
function line(state, attrs = {}) {
    const frame = document.createElement('div');
    frame.style.maxWidth = '375px';
    const el = document.createElement('ag-chain-line');
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    el._onState(state);
    frame.appendChild(el);
    return frame;
}

export const PlayingOnTheBox = {
    render: () => line({
        ...BOX, playback_status: 'Playing', signal_path: path('Qobuz', 'MPD', 'USB', 'Heed Abacus'),
        format: { format: '24bit', sample_rate: '96kHz', codec: 'FLAC' },
    }),
};

export const ThroughHqplayer = {
    render: () => line({
        ...BOX, playback_status: 'Playing',
        signal_path: path('Qobuz', 'HQPlayer Desktop', 'HQPlayer NAA', 'USB', 'Heed Abacus'),
        format: { format: 'DSD128', sample_rate: '5.6MHz', codec: 'DSD' },
    }),
};

export const PausedInARoonZone = {
    render: () => line({
        ...BOX, playback_status: 'Paused', signal_path: path('Roon', 'Roon Server', 'Roon Bridge', 'Heed Abacus'),
    }),
};

export const OnANetworkSpeaker = {
    render: () => line({
        playback_status: 'Playing', signal_path: path('Tidal', 'audiogravity', 'Salon'),
        format: { format: '16bit', sample_rate: '44.1kHz', codec: 'FLAC' },
        outputs: [{ id: 'uuid:s', type: 'cast_renderer', name: 'Salon', reachable: true, active: true }],
        active_output_id: 'uuid:s',
    }),
};

/** Nothing in the player: the source chosen in Sources and where the queue would play. */
export const Stopped = {
    render: () => line(BOX, { 'source-name': 'Radio' }),
};

export const OutputUnreachable = {
    render: () => line({
        outputs: [{ id: 'uuid:s', type: 'cast_renderer', name: 'Salon', reachable: false, active: true }],
        active_output_id: 'uuid:s',
    }, { 'source-name': 'Qobuz' }),
};

/** Long names: both ends stay whole, the middle gives way. */
export const LongNames = {
    render: () => line({
        ...BOX, playback_status: 'Playing',
        signal_path: path('MinimServer[raspberrypi-living-room]', 'HQPlayer Embedded', 'USB',
            'Heed Abacus with its very long name'),
        format: { format: '24bit', sample_rate: '192kHz', codec: 'FLAC' },
    }),
};
