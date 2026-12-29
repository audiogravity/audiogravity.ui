import './ag-upnp-servers-card.js';
import { injectLibStyles } from '../organisms/ag-library-page.js';

export default {
    title: 'Molecules/AgUpnpServersCard',
    tags: ['autodocs'],
};

/**
 * Default state — the component reads the servers the box knows from
 * GET /library/upnp-known-servers. Requires a running backend with the library module
 * enabled, on a Pro box.
 *
 * The card of the library's Manage screen: a swipe on a server forgets it once
 * confirmed, the search adds what it finds. A change announces `sources-changed`,
 * logged here. Browsing a server is chosen in the Sources tab.
 */
const Template = () => {
    injectLibStyles();
    const el = document.createElement('ag-upnp-servers-card');
    el.style.cssText = 'display:block;max-width:420px;padding:8px;';
    el.addEventListener('sources-changed', () => console.log('sources-changed'));
    return el;
};

export const Default = Template.bind({});

/** A MinimServer and a server of another make, as GET /library/upnp-known-servers lists them. */
const SERVERS = [
    {
        id: 'upnp:uuid:4d696e69-6d53-6572-7665-720000000001',
        friendly_name: 'MinimServer[music]',
        control_url: 'http://192.0.2.42:9791/4d696e69-6d53-6572-7665-720000000001/ContentDirectory/control',
        location: 'http://192.0.2.42:9791/4d696e69-6d53-6572-7665-720000000001/Upnp/device.xml',
        manufacturer: 'minimserver.com',
    },
    {
        id: 'upnp:uuid:6e61732d-0000-0000-0000-000000000002',
        friendly_name: 'NAS Media Server',
        control_url: 'http://192.0.2.10:8200/ctl/ContentDir',
        location: 'http://192.0.2.10:8200/rootDesc.xml',
        manufacturer: 'Justin Maggard',
    },
];

/**
 * Build a card with fixed servers, bypassing the network fetch: the stories must render
 * the same way on any machine, whatever is on its network.
 *
 * @param {Array<object>} servers - The servers the box knows.
 * @param {null|'none'|'no-new'} [result=null] - What the last search found.
 * @param {string|null} [scanError=null] - Why the last search failed.
 * @returns {HTMLElement}
 */
function seeded(servers, result = null, scanError = null) {
    const el = Template();
    el._load    = async () => {};   // no backend, no flicker
    el._servers = servers;
    el._loaded  = true;
    el._result  = result;
    el._scanError = scanError;
    return el;
}

/** The servers the box knows: a swipe on one forgets it, once confirmed. */
export const Known = () => seeded(SERVERS);

/** A search that found only servers the box already knew says so. */
export const NothingNew = () => seeded(SERVERS, 'no-new');

/**
 * No server known, and the last search found none: the address field is for a server
 * on another subnet, which the multicast search does not reach.
 */
export const Empty = () => seeded([], 'none');

/** The search itself failed: it says so, rather than that no server was found. */
export const SearchFailed = () => seeded(SERVERS, null, 'The search failed, please try again');
