import './ag-hqplayer-marker.js';

/**
 * HQPlayer's mark in the top bar. Each story hands it one player state, as the shared player
 * stream would.
 */
export default {
    title: 'Molecules/HqplayerMarker',
    component: 'ag-hqplayer-marker',
    parameters: {
        docs: {
            description: {
                component: 'HQPlayer\'s logo, while HQPlayer is the output: the box\'s own, or one on '
                    + 'the network. Nothing otherwise. A tap opens the library\'s Outputs on its card.',
            },
        },
    },
};

/**
 * The mark as one player state leaves it.
 * @param {object} state - The PlayerState it receives.
 * @returns {HTMLElement}
 */
function marker(state) {
    const el = document.createElement('ag-hqplayer-marker');
    el._onState(state);
    return el;
}

export const HqplayerIsTheOutput = { render: () => marker({ hqplayer_output: true }) };

/** Nothing is drawn. */
export const AnotherOutput = { render: () => marker({ hqplayer_output: false }) };
