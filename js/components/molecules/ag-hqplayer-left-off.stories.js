import './ag-hqplayer-left-off.js';
import './ag-pro-lock-card.js';
import { injectLibStyles } from '../organisms/ag-library-page.js';

export default {
    title: 'Molecules/AgHqplayerLeftOff',
    tags: ['autodocs'],
};

/**
 * Build the card with a fixed state, no backend, under the padlock card as the Outputs tab
 * of a box without Pro shows them.
 *
 * @param {object} connection - The GET /hqplayer/use-as-output payload to display.
 * @param {boolean} [switching=false] - Whether it is being turned back on.
 * @returns {HTMLElement}
 */
function seeded(connection, switching = false) {
    injectLibStyles();
    const lock = document.createElement('ag-pro-lock-card');
    lock.name = 'HQPlayer';
    lock.description = 'Upsampling, filters and DSD conversion';
    lock.icon = './pics/hqplayer.webp';
    const el = document.createElement('ag-hqplayer-left-off');
    el._loadConnection = async () => {};   // no backend, no flicker
    el._connection = connection;
    el._loading    = false;
    el._switching  = switching;
    const wrap = document.createElement('div');
    wrap.style.cssText = 'max-width:420px;padding:8px;background:var(--bg-primary);color:var(--text-primary);';
    wrap.append(lock, el);
    return wrap;
}

const LEFT_OFF = { use_as_output: false, local: true, switching: false };

/**
 * HQPlayer Embedded runs on this box, switched off as the output when Pro ended: what that
 * means, and the way to give it its DAC back.
 */
export const LeftOff = () => seeded(LEFT_OFF);

/** Being turned back on: some seconds, the time HQPlayer takes its DAC and its settings back. */
export const TurningBackOn = () => seeded(LEFT_OFF, true);

/** No HQPlayer on this box, or it is the output: the padlock card alone. */
export const NothingToTurnOn = () => seeded({ ...LEFT_OFF, use_as_output: true });
