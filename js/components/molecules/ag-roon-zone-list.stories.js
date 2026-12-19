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
                    'Roon\'s zones, in the Outputs tab while Roon is the source: the one the '
                    + 'player shows carries the check mark, and tapping another selects it. '
                    + 'When Roon lists none, the Roon status panel says why and what to do.',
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
 * @param {string} [zoneId=''] - The zone the player shows.
 * @param {boolean} [loading=false] - Still reading them for the first time.
 * @returns {HTMLElement} Wrapped, ready-to-render element.
 */
const mount = (zones, zoneId = '', loading = false) => {
    injectLibStyles();
    const el = document.createElement('ag-roon-zone-list');
    el.load = async () => {};
    el._zones = zones;
    el._loaded = !loading;
    el.zoneId = zoneId;
    el.addEventListener('zone-select', (e) => console.log('zone-select', e.detail));
    const wrap = document.createElement('div');
    wrap.style.cssText =
        'background: var(--bg-primary); color: var(--text-primary); '
        + 'max-width: 430px; padding: var(--spacing-md);';
    wrap.appendChild(el);
    return wrap;
};

/** Three zones, the living room chosen. */
export const Default = { render: () => mount(ZONES, 'z1') };

/** No zone chosen yet: none is checked. */
export const NoneChosen = { render: () => mount(ZONES) };

/** Reading the zones for the first time. */
export const Loading = { render: () => mount([], '', true) };
