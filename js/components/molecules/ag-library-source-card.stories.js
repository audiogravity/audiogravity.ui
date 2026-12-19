import './ag-library-source-card.js';

export default {
    title: 'Molecules/AgLibrarySourceCard',
    tags: ['autodocs'],
    argTypes: {
        active:          { control: 'boolean' },
        zoneDisplayName: { control: 'text' },
    },
};

const Template = ({ node, active, zoneDisplayName = '', locked = false, signIn = false }) => {
    const el = document.createElement('ag-library-source-card');
    el.node   = node;
    el.active = active;
    el.locked = locked;
    el.signIn = signIn;
    el.zoneDisplayName = zoneDisplayName;
    el.style.cssText = 'display:block;max-width:420px;padding:8px;';
    el.addEventListener('source-select', (e) => console.log('source-select', e.detail));
    el.addEventListener('lib-manage', (e) => console.log('lib-manage', e.detail));
    return el;
};

export const MPD = Template.bind({});
// 'Local Library' is what the backend sends: a source is named by what it is, not
// by the daemon carrying it. 'MPD' here would show the state this card changed.
MPD.args = { node: { id: 'src_mpd', name: 'Local Library', status: 'active' }, active: true };

/* Roon active: the line under its name is the zone the player shows. Its zones are
 * chosen in the Outputs tab (ag-roon-zone-list); a tap here selects Roon. */
export const Roon = Template.bind({});
Roon.args = { node: { id: 'src_roon', name: 'Roon', status: 'active', kind: 'roon' }, active: true, zoneDisplayName: 'Living room' };

export const Qobuz = Template.bind({});
Qobuz.args = { node: { id: 'src_qobuz', name: 'Qobuz', status: '' }, active: false };

// A Pro source on a Starter box: the padlock in place of its state, a tap opens the
// licence panel.
export const QobuzOnStarter = Template.bind({});
QobuzOnStarter.args = {
    node: { id: 'src_qobuz', name: 'Qobuz', status: '', kind: 'streaming', pro: true },
    active: false, locked: true,
};

// A streaming service not signed in yet, which the box does not list until it is:
// "Sign in" in place of its state, and a tap opens Manage on its account.
export const TidalToSignIn = Template.bind({});
TidalToSignIn.args = {
    node: { id: 'src_tidal', name: 'Tidal', kind: 'streaming', pro: true },
    active: false, signIn: true,
};

export const Radio = Template.bind({});
Radio.args = {
    node: { id: 'src_radio', name: 'Radio', status: 'active', kind: 'radio' },
    active: false,
};

/* In the player, paused: "Paused" in grey — the green dot is the sound coming out. */
export const RoonPaused = Template.bind({});
RoonPaused.args = {
    node: { id: 'src_mono-sgen', name: 'Roon', status: 'paused', kind: 'roon' },
    active: true, zoneDisplayName: 'digital',
};

/*
 * An input diffusing, drawn as a small tile of the "Received by the box" row at the
 * bottom of Sources, two to a row. It IS a source — sound comes out of it — but it
 * hides the source behind it: what a phone pushes over AirPlay has an identity the box
 * cannot see. So there is no catalogue to open on this side, and a tap raises the
 * player instead of a grid.
 */
export const InputPlaying = Template.bind({});
InputPlaying.args = {
    node: { id: 'src_shairport-sync', name: 'AirPlay', status: 'active', kind: 'input' },
    active: false,
};

/* The same tile at rest: "On" by a filled grey dot — its software runs and waits for a
 * phone; grey, as the green dot is the sound coming out —, it answers no tap at all, and
 * shows no pointer. */
export const InputIdle = Template.bind({});
InputIdle.args = {
    node: { id: 'src_upmpdcli', name: 'UPnP Bridge', status: '', kind: 'input', running: true },
    active: false,
};

/* Its software stopped: "Off" rather than "Idle" — a phone does not see the box at
 * all —, and a chevron: a tap opens the Services tab on the tile where it is started
 * (no chevron for a guest, whose tile has no START). One not installed is left out by
 * the core and has no card. */
export const InputOff = Template.bind({});
InputOff.args = {
    node: { id: 'src_shairport-sync', name: 'AirPlay', status: '', kind: 'input', running: false },
    active: false,
};

/* The row as Sources draws it: two tiles side by side, of one height. */
export const ReceivedByTheBox = {
    render: () => {
        const row = document.createElement('div');
        row.className = 'lib-src-inputs';
        row.style.maxWidth = '375px';
        for (const node of [
            { id: 'src_shairport-sync', name: 'AirPlay', status: '', kind: 'input', running: true },
            { id: 'src_upmpdcli', name: 'UPnP Bridge', status: '', kind: 'input', running: false },
        ]) {
            const el = document.createElement('ag-library-source-card');
            el.node = node;
            row.appendChild(el);
        }
        return row;
    },
};
