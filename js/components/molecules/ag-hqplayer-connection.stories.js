import './ag-hqplayer-connection.js';

export default {
    title: 'Molecules/AgHqplayerConnection',
    tags: ['autodocs'],
};

/**
 * Default state — the component fetches its own data from /hqplayer/connection.
 * Requires a running backend with the hqplayer module enabled.
 *
 * The card of the library's Manage screen: which HQPlayer the box uses. Choosing or
 * forgetting one announces `sources-changed`, logged here. HQPlayer as an output — Use as
 * output, its volume, its filters — is the Outputs tab's card (ag-hqplayer-output).
 */
const Template = () => {
    const el = document.createElement('ag-hqplayer-connection');
    el.style.cssText = 'display:block;max-width:420px;padding:8px;';
    el.addEventListener('sources-changed', () => console.log('sources-changed'));
    return el;
};

export const Default = Template.bind({});

/**
 * Build a card with a fixed state, bypassing the network fetch: the stories must render
 * the same way on any machine, whatever HQPlayer is doing at that moment.
 *
 * @param {object} connection   - The /hqplayer/connection payload to display.
 * @param {Array<object>|null} [discovered=null] - What the last scan found (GET
 *   /hqplayer/discover), null before any scan.
 * @param {string|null} [scanError=null] - Why the last scan failed.
 * @returns {HTMLElement}
 */
function seeded(connection, discovered = null, scanError = null) {
    const el = document.createElement('ag-hqplayer-connection');
    el.style.cssText = 'display:block;max-width:420px;padding:8px;';
    el._loadConnection = async () => {};   // no backend, no flicker
    el._connection = connection;
    el._loading    = false;
    el._discovered = discovered;
    el._scanError  = scanError;
    el.addEventListener('sources-changed', () => console.log('sources-changed'));
    return el;
}

/** No HQPlayer chosen: no connection read, or none set. */
const NONE = { host: null, port: 4321, local: false };

/** The Mac's HQPlayer Desktop, as GET /hqplayer/discover lists it. */
const FOUND = {
    host: '10.0.4.200',
    port: 4321,
    active_filter: 'sinc-short',
    active_mode: 'SDM (DSD)',
    product: 'Signalyst HQPlayer Desktop',
    engine_version: '5.28.1',
};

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

/** None chosen yet: the search, and the address field for an HQPlayer it cannot reach. */
export const NoneChosen = () => seeded(NONE);

/** The search found one: a tap on it makes it the box's HQPlayer. */
export const Found = () => seeded(NONE, [FOUND]);

/** The search found nothing on the local subnet: the address field is what is left. */
export const NothingFound = () => seeded(NONE, []);

/** The search itself failed: it says so, rather than that no HQPlayer was found. */
export const SearchFailed = () => seeded(NONE, null, 'The search failed: the box does not answer');

/** An HQPlayer on the network is chosen: its name, its address, and Forget. */
export const NetworkInstance = () => seeded(CONNECTED);

const LOCAL = {
    host: '127.0.0.1',
    port: 4321,
    local: true,
    // Where its own settings page listens — the card offers to open it, on the host the
    // browser reached the box with. Only the box's own HQPlayer has one.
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
 * HQPlayer Embedded runs on this box: the core talks to it whatever is chosen, so it
 * reads "This box", with its settings page. Nothing to forget: it is the one while it
 * runs.
 */
export const LocalInstance = () => seeded(LOCAL);

/**
 * The same, with another HQPlayer chosen beforehand: the note says the core returns to
 * it when HQPlayer Embedded stops, and Forget is for that one.
 */
export const LocalInstanceWithChosenOne = () => seeded({ ...LOCAL, configured_host: '10.0.4.200' });
