import './ag-hqplayer-output.js';

export default {
    title: 'Molecules/AgHqplayerOutput',
    tags: ['autodocs'],
};

/**
 * Default state — the component fetches its own data from /hqplayer/connection.
 * Requires a running backend with the hqplayer module enabled.
 *
 * When no HQPlayer is chosen, the card says so and leads to Manage, where one is
 * found or its address typed (ag-hqplayer-connection): the line asks the page for
 * it with `lib-manage`, logged here.
 */
const Template = () => {
    const el = document.createElement('ag-hqplayer-output');
    el.style.cssText = 'display:block;max-width:420px;padding:8px;';
    el.addEventListener('lib-manage', (e) => console.log('lib-manage', e.detail));
    return el;
};

export const Default = Template.bind({});

/**
 * Build a card with a fixed state, bypassing the network fetch.
 *
 * The Default story reads the live backend, which is right for exploring the
 * component but not for the manual screenshots: those must render the same way
 * on any machine, whatever HQPlayer is doing at that moment.
 *
 * @param {object} connection   - The /hqplayer/connection payload to display.
 * @param {boolean} useAsOutput - Whether library playback is routed to HQPlayer.
 * @param {object} [status]     - The /hqplayer/status payload: the volume on
 *   the card's face, and the mode and rate beside its name.
 * @returns {HTMLElement}
 */
function seeded(connection, useAsOutput, status = STATUS) {
    const el = document.createElement('ag-hqplayer-output');
    el.style.cssText = 'display:block;max-width:420px;padding:8px;';
    el._loadConnection = async () => {};   // no backend, no flicker
    el._loadStatus     = async () => {};   // nor for the volume the card follows
    el._connection  = connection;
    el._loading     = false;
    el._useAsOutput = useAsOutput;
    el._status      = status;
    return el;
}

/**
 * HQPlayer's answer: SDM at DSD128, and its volume over the range set in
 * HQPlayer — −60 to −3 dB, as the Mac's HQPlayer Desktop reports it.
 */
const STATUS = {
    available: true,
    state: 'stopped',
    active_filter: 'sinc-short',
    active_shaper: 'ASDM5',
    active_mode: 'SDM (DSD)',
    active_rate: 5644800,
    volume_db: -6,
    volume_min_db: -60,
    volume_max_db: -3,
    volume_fixed: false,
};

/** This box's own HQPlayer Embedded, at the range and level of hqplayerd.xml's defaults. */
const LOCAL_STATUS = { ...STATUS, volume_db: -3, volume_max_db: 0 };

const CONNECTED = {
    host: '10.0.4.200',
    port: 4321,
    available: true,
    naa_available: true,
    active_filter: 'sinc-short',
    active_mode: 'SDM (DSD)',
    product: 'Signalyst HQPlayer Desktop',
    engine_version: '5.28.1',
    major: 5,
    naa_version: '5.1.8-68',
    pairing_ok: true,
};

/** HQPlayer connected, library playback routed through it — the manual shot. */
export const UsedAsOutput = () => seeded(CONNECTED, true);

/** Connected, but playback still goes straight to the local DAC. */
export const ConnectedNotOutput = () => seeded(CONNECTED, false);

/**
 * HQPlayer's volume is fixed in its settings: it refuses every change, so the
 * card shows the level and says why there is no slider.
 */
export const VolumeFixed = () => seeded(CONNECTED, true, {
    ...STATUS, volume_db: -3.01, volume_min_db: null, volume_max_db: null, volume_fixed: true,
});

/** The volume could not be read: a dash, never 0.0 dB, and no slider. */
export const VolumeUnknown = () => seeded(CONNECTED, true, { ...STATUS, volume_db: null });

/**
 * The setting is on while HQPlayer stopped answering. The switch stays on
 * screen so it can always be turned off — hiding it would trap the user with
 * failing plays and no control.
 */
export const OutputButUnreachable = () =>
    seeded({ ...CONNECTED, available: false, naa_available: true }, true);

/**
 * HQPlayer answers but the adapter on the box does not: nothing can play through
 * it. The card says "NAA offline" in the steady orange of what blocks the sound, as
 * "Unreachable", and hides *Use as output*.
 */
export const NaaOffline = () => seeded({ ...CONNECTED, naa_available: false }, false);

/**
 * The adapter on the box is on another major line than HQPlayer, which does not
 * carry sound. The card names both versions and *Use as output* is refused, so
 * the state has to be readable without anyone having to try the switch.
 */
export const PairingMismatch = () => seeded(
    { ...CONNECTED, major: 5, naa_version: '6.1.4-71', pairing_ok: false }, false);

/**
 * Either version could not be read — HQPlayer asleep, or an adapter that is not
 * installed. An unknown pairing is not a broken one: nothing is claimed and
 * nothing is blocked.
 */
export const PairingUnknown = () => seeded(
    { ...CONNECTED, engine_version: null, major: null, naa_version: null, pairing_ok: null },
    false);

const LOCAL = {
    host: '127.0.0.1',
    port: 4321,
    local: true,
    // Where its own settings page listens — the card offers to open it, on the
    // host the browser reached the box with. Only the box's own HQPlayer has one.
    web_port: 8088,
    configured_host: null,
    configured_port: 4321,
    available: true,
    naa_available: false,
    use_as_output: true,
    active_filter: 'sinc-short',
    active_mode: 'SDM (DSD)',
    product: 'Signalyst HQPlayer Embedded',
    engine_version: '5.16.2',
    major: 5,
    pairing_ok: null,
};

/**
 * HQPlayer Embedded runs on this box: the music plays through it, straight to
 * the DAC, until it is switched off here or stops. Its settings page is opened
 * from Manage.
 */
export const LocalInstance = () => seeded(LOCAL, true, LOCAL_STATUS);

/** This box's own HQPlayer Embedded, switched off as the output. */
const LOCAL_OFF = { ...LOCAL, use_as_output: false };

/**
 * Switched off, HQPlayer Embedded keeps running without its DAC: what Roon or its own
 * remote sends it is not heard, and the box plays without it. The note says so.
 */
export const LocalInstanceOff = () => seeded(LOCAL_OFF, false, LOCAL_STATUS);

/**
 * The same under the profile that starts HQPlayer Embedded alone: MPD is stopped, so
 * nothing plays on the DAC. The note says what to do.
 */
export const LocalInstanceOffMpdStopped = () =>
    seeded({ ...LOCAL_OFF, mpd_stopped: true }, false, LOCAL_STATUS);

/**
 * Its switch just turned off: some seconds, the time the core takes the DAC from it and
 * puts its settings back. The card says "Applying…" and takes nothing else meanwhile.
 */
export const LocalInstanceSwitching = () => {
    const el = seeded(LOCAL, false, LOCAL_STATUS);
    el._switching = true;
    return el;
};

/**
 * The same as LocalInstance, with another HQPlayer chosen in Manage beforehand: the
 * card names it, since the card returns to it — with its own output setting — when
 * HQPlayer Embedded stops. Forgetting it is done in Manage.
 */
export const LocalInstanceWithChosenOne = () =>
    seeded({ ...LOCAL, configured_host: '10.0.4.200' }, true, LOCAL_STATUS);

/**
 * HQPlayer Embedded as its package installs it: no output chosen yet, so it plays
 * to nothing — and the core refuses a play. The card reads "No output" rather than
 * "Connected", and says where the output is chosen: the Config tab.
 */
export const LocalInstanceWithNoOutput = () =>
    seeded({ ...LOCAL, no_output: true }, true, LOCAL_STATUS);

/**
 * No HQPlayer chosen: the card says so, and its line leads to Manage, where one is
 * found on the network or by its address.
 */
export const NoneChosen = () => {
    const el = seeded({ host: null, port: 4321, local: false }, false, null);
    el.addEventListener('lib-manage', (e) => console.log('lib-manage', e.detail));
    return el;
};
