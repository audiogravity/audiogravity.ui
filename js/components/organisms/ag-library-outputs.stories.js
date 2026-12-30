import './ag-library-outputs.js';
import { injectLibStyles } from './ag-library-page.js';

/**
 * The organism reads GET /api/steering/status on connect; in Storybook (no backend)
 * `_load` is stubbed out and the connectors are set directly. The HQPlayer and network
 * speaker cards below them read their own routes, which answer nothing here: the
 * licence is not read in Storybook, so HQPlayer stays hidden, and the speakers' cards
 * show their search buttons only.
 */

export default {
    title: 'Organisms/LibraryOutputs',
    component: 'ag-library-outputs',
    parameters: {
        docs: {
            description: {
                component:
                    'The Outputs tab: the box\'s connectors, each named by the device it '
                    + 'feeds, the one the playing engine is set on marked even at rest; then '
                    + 'HQPlayer and the network speakers. With Roon as the source, Roon\'s '
                    + 'zones instead (ag-roon-zone-list).',
            },
        },
    },
};

/** The sources a player state lists, with their kinds. */
const SOURCES = [
    { source_id: 'src_mpd', name: 'Local Library', kind: 'library' },
    { source_id: 'src_mono-sgen', name: 'Roon', kind: 'roon' },
    { source_id: 'src_shairport-sync', name: 'AirPlay', kind: 'input' },
];

const OUTPUTS = [
    {
        id: 'toslink',
        label: 'Optical Output',
        connector: 'toslink',
        alsa_card_name: 'PCH',
        system_device_id: 'hw:CARD=PCH,DEV=1',
        target_device_id: 'dac_01',
        target_device_label: 'Heed Abacus',
        active: false,
    },
    {
        id: 'analog',
        label: 'PCH — CS4208 Analog',
        connector: 'analog',
        alsa_card_name: 'PCH',
        system_device_id: 'hw:CARD=PCH,DEV=0',
        target_device_id: '',
        target_device_label: '',
        active: false,
    },
    {
        id: 'hdmi',
        label: 'HDMI 0',
        connector: 'hdmi',
        alsa_card_name: 'HDMI',
        system_device_id: 'hw:CARD=HDMI,DEV=3',
        target_device_id: '',
        target_device_label: '',
        active: false,
    },
];

/** Where each engine is set: MPD on the optical output, AirPlay on the analog one. */
const CURRENT = { mpd: 'hw:CARD=PCH,DEV=1', airplay: 'hw:CARD=PCH,DEV=0' };

/**
 * Mount the Outputs tab with fixed connectors (no backend).
 * @param {object} [opts]
 * @param {string} [opts.sourceId='src_mpd'] - The source whose outputs are chosen.
 * @param {Array<object>} [opts.outputs] - /steering/status `available_outputs`.
 * @param {object} [opts.current] - /steering/status `current_devices`.
 * @param {boolean} [opts.speakerPlays=false] - A network speaker is the player's output.
 * @param {boolean} [opts.locked=false] - The source is a Pro one on a Starter box.
 * @param {boolean} [opts.hqplayer=false] - HQPlayer is the player's output.
 * @returns {HTMLElement} Wrapped, ready-to-render element.
 */
const mount = ({
    sourceId = 'src_mpd', outputs = OUTPUTS, current = CURRENT, speakerPlays = false, locked = false,
    hqplayer = false,
} = {}) => {
    injectLibStyles();
    const el = document.createElement('ag-library-outputs');
    el.sourceId = sourceId;
    el.sources = SOURCES;
    el.locked = locked;
    el._load = async () => {};
    el._outputs = outputs;
    el._currentDevices = current;
    el._speakerPlays = speakerPlays;
    el._hqplayerChosen = hqplayer;
    const wrap = document.createElement('div');
    wrap.style.cssText =
        'background: var(--bg-primary); color: var(--text-primary); '
        + 'max-width: 430px; padding: var(--spacing-md);';
    wrap.appendChild(el);
    return wrap;
};

/** AG's queue on the box: the optical output, named by the DAC it feeds, marked at rest. */
export const Default = { render: () => mount() };

/** A network speaker plays AG's queue: no connector of the box is marked; a tap on one
 *  brings the music back. */
export const SpeakerPlaying = { render: () => mount({ speakerPlays: true }) };

/** The box's own HQPlayer is the output: the connectors are its own, the HDMI one it is set
 *  on marked, and no longer MPD's. */
export const HQPlayerAsOutput = {
    render: () => mount({ hqplayer: true, current: { ...CURRENT, hqplayer: 'hw:CARD=HDMI,DEV=3' } }),
};

/** An HQPlayer on the network is the output: it chooses where it plays, so none is marked
 *  while it streams nothing. */
export const HQPlayerOnTheNetwork = { render: () => mount({ hqplayer: true }) };

/** AirPlay received from a phone: the connectors of its receiver, and nothing else. */
export const AirPlayInput = { render: () => mount({ sourceId: 'src_shairport-sync' }) };

/** No connector detected — empty state. */
export const Empty = { render: () => mount({ outputs: [] }) };

/** Roon on a Starter box: its zones are Pro, behind the padlock. */
export const RoonOnStarter = { render: () => mount({ sourceId: 'src_mono-sgen', locked: true }) };
