import './ag-roon-zone-list.js';
import { injectLibStyles } from '../organisms/ag-library-page.js';

/**
 * The list reads Roon's zones itself (GET /library/roon-zones); in Storybook, with no
 * box, `load` is stubbed out and the zones are set directly.
 */
export default {
    title: 'Molecules/AgRoonZoneList',
    tags: ['autodocs'],
    parameters: {
        docs: {
            description: {
                component:
                    'Roon\'s zones, in the Outputs tab while Roon is the source: the one chosen '
                    + 'carries the check mark, and tapping a zone — that one included — brings '
                    + 'the player to it, and moves nothing. "Move here" brings the music that '
                    + 'plays to the zone it stands on. When Roon lists none, the Roon status '
                    + 'panel says why and what to do.',
            },
        },
    },
};

const ZONES = [
    { zone_id: 'z1', display_name: 'Living room', state: 'playing' },
    { zone_id: 'z2', display_name: 'Office', state: 'paused' },
    { zone_id: 'z3', display_name: 'Kitchen', state: 'stopped' },
];

/**
 * Mount the list with fixed zones (no backend).
 * @param {Array<object>} zones - /library/roon-zones-shaped entries.
 * @param {string} [zoneId=''] - The zone chosen.
 * @param {object} [opts]
 * @param {boolean} [opts.loading=false] - Still reading them for the first time.
 * @param {?{from: object, to: string}} [opts.move=null] - A move under way.
 * @returns {HTMLElement} Wrapped, ready-to-render element.
 */
const mount = (zones, zoneId = '', { loading = false, move = null } = {}) => {
    injectLibStyles();
    const el = document.createElement('ag-roon-zone-list');
    el.load = async () => {};
    el._zones = zones;
    el._loaded = !loading;
    el.zoneId = zoneId;
    el._move = move;
    // No box to ask: the move is only told.
    el._moveHere = async (zone, from) => console.log('move', from.display_name, '→', zone.display_name);
    el.addEventListener('zone-select', (e) => console.log('zone-select', e.detail));
    const wrap = document.createElement('div');
    wrap.style.cssText =
        'background: var(--bg-primary); color: var(--text-primary); '
        + 'max-width: 430px; padding: var(--spacing-md);';
    wrap.appendChild(el);
    return wrap;
};

/** Three zones, the living room chosen: its music can move to the two others. */
export const Default = { render: () => mount(ZONES, 'z1') };

/** No zone chosen yet: none is checked, and the music that plays can move all the same. */
export const NoneChosen = { render: () => mount(ZONES) };

/** The living room's music on its way to the office. */
export const Moving = { render: () => mount(ZONES, 'z1', { move: { from: ZONES[0], to: 'z2' } }) };

/** The kitchen chosen, which is stopped, and nothing plays elsewhere: no music to move. */
export const NothingToMove = { render: () => mount(ZONES.slice(1), 'z3') };

/** Names of a length a narrow phone cannot hold on one line. */
export const LongNames = {
    render: () => mount([
        { zone_id: 'z1', display_name: 'Bibliothèque du premier étage', state: 'playing' },
        { zone_id: 'z2', display_name: 'Audiophile_Listening_Room_Upstairs', state: 'paused' },
    ], 'z1'),
};

/** Reading the zones for the first time. */
export const Loading = { render: () => mount([], '', { loading: true }) };
