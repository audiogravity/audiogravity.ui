/**
 * @module AgLibrarySources
 * @description Source switcher view. Lists all available audio sources
 * and lets the user select the active library source — Roon too, straight away: its
 * zones are Roon's outputs, chosen in the Outputs tab, with the box's connectors, HQPlayer
 * and the network speakers, which stood at the bottom of this view (ag-library-outputs).
 * Source list is fetched from GET /api/player/state/snapshot (sources[] field).
 *
 * It only chooses. What is set once — signing in to a streaming service, finding or
 * forgetting a media server — is done in Manage (ag-library-manage), which the page opens
 * from its top bar, and from here where something is missing: a streaming service the box
 * does not list yet (it lists one only once signed in) has a card that says "Sign in", and
 * a box that knows no media server says where to add one. The media servers it lists are
 * the page's (GET /api/library/upnp-known-servers), read again whenever Manage changes
 * them.
 *
 * What the box receives — AirPlay, the UPnP Bridge — comes last, under "Received by the
 * box", as small tiles of one height: nothing is browsed on this side of them. A card says
 * "Playing" or "Paused" while its source diffuses; at rest a catalogue says nothing and an
 * input says whether its software runs, "On" or "Off". The source chosen is the one framed
 * under "Selected source". The line above the list, which names what is in the
 * player from where to where, is the page's (ag-chain-line).
 *
 * On a Starter box the Pro sources keep their card behind a padlock — the streaming
 * services not signed in included — and the media servers show what they offer instead of
 * calling routes the core refuses: nothing at all until the licence is read.
 *
 * @element ag-library-sources
 *
 * @attr {string} source-id - Currently active source ID
 * @attr {string} zone-display-name - The Roon zone the library goes through, named under an active Roon card
 * @prop {Array<object>} upnpServers - The media servers the box knows, from the page.
 *
 * @fires lib-source-change - Bubbles. detail: { sourceId, zoneId }
 * @fires lib-manage - Bubbles, from a card to sign in or the line that leads to the media
 *   servers: detail { section } — the page opens Manage there (manage-link.js).
 */
import { LitElement, html, nothing } from 'lit';
import { loadWithState } from '../utils-lit.js';
import { getSnapshot, subscribePlayerState } from '../../library-store.js';
import {
    resolvePlayingSource, BROWSE_KINDS, INPUT_KINDS, SOURCE_LABELS,
} from '../library-constants.js';
import { isLockedSource, proState } from '../../license-tiers.js';
import { LicenseController } from '../../core/LicenseController.js';
import { upnpServerHeader } from '../molecules/upnp-server-rows.js';
import { manageLink } from '../molecules/manage-link.js';
import '../molecules/ag-pro-lock-card.js';
import '../atoms/ag-status-indicator.js';
import '../molecules/ag-library-source-card.js';

export class AgLibrarySources extends LitElement {
    /**
     * The streaming services the box lists only once signed in (the core's
     * `needs_account`): any of them missing from its list is one to sign in to.
     * @type {string[]}
     */
    static ACCOUNT_SERVICES = ['src_qobuz', 'src_tidal', 'src_highresaudio'];

    static properties = {
        sourceId:        { type: String, attribute: 'source-id' },
        zoneDisplayName: { type: String, attribute: 'zone-display-name' },
        upnpServers:     { attribute: false },
        _nodes:          { state: true },
        _loading:        { state: true },
        _playingKey:     { state: true },
        _pausedKey:      { state: true },
        _license:        { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.sourceId        = '';
        this.zoneDisplayName = '';
        /** @type {Array<object>} */
        this.upnpServers     = [];
        this._nodes          = [];
        this._loading        = false;
        this._playingKey     = '';
        this._pausedKey      = '';
        /** Keeps `_license`: the box's licence (/license/status) as ag-tabs read it, null until read. */
        this._licenseCtl     = new LicenseController(this);
        this._sourcesKey     = '';
        this._liveSources    = false;
        this._unsubscribeState = null;
    }

    connectedCallback() {
        super.connectedCallback();
        this._load();
        // Which source is diffusing changes on its own — a station starts, a
        // phone pushes AirPlay — so the badge cannot be read once on mount. The
        // subscription is multiplexed with the page's, not a second stream.
        this._unsubscribeState = subscribePlayerState((state) => {
            this._playingKey = this._playingKeyFrom(state);
            this._pausedKey = this._pausedKeyFrom(state);
            this._adoptSources(state);
        });
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._unsubscribeState?.();
        this._unsubscribeState = null;
        this._liveSources = false;
        this._sourcesKey = '';
    }

    /**
     * Read the source list again, now: something changed it — a service signed in or
     * out in Manage. The page calls it on `sources-changed`, which Manage's cards send:
     * they are not this view's children, so the event does not reach it.
     *
     * @returns {Promise<void>}
     */
    reload() {
        return this._load({ force: true });
    }

    /**
     * Resolve which SOURCE one playing entry is coming from, not which engine.
     *
     * A station, a Qobuz album and a local file all travel over MPD, so the
     * entry's own `source_id` says "Local Library" for all three — only its
     * `origin` separates them.
     *
     * @param {object} src - One `sources[]` entry.
     * @returns {string} The source id to badge, or '' when it names none.
     */
    _contentSourceOf(src) {
        // The backend names it, media servers included: an entry keyed
        // `upnp:<udn>` here matches the card built from the same id. This used to
        // match a UPnP server by its friendly NAME, the only thing the player
        // state carried — so two servers sharing one both lit up.
        if (src.content_source_id) return src.content_source_id;
        // No id: a core that predates the field, or a stream whose server could
        // not be identified when it was queued. For a UPnP stream that means
        // naming nothing rather than falling through to the engine, which would
        // light "Local Library" while a MinimServer track plays — the very defect
        // this screen exists to fix.
        if (src.origin === 'upnp') return '';
        return resolvePlayingSource(src).id || '';
    }

    /**
     * Build the key naming every source that is diffusing right now.
     *
     * EVERY playing entry, not the one the player happens to be showing: the box
     * casts several streams at once — AirPlay to the toslink while Qobuz goes to
     * the USB DAC — and reading the single active source lit whichever had
     * started first, leaving the other grey though it was audible. Each entry
     * carries its own `playing` and its own `origin`, which is what this reads.
     *
     * Returned as a sorted string rather than a Set so Lit can tell two ticks
     * apart: it compares reactive state with `!==`, and a fresh Set is never
     * equal to the last one, so the whole list would re-render every second.
     *
     * @param {object} state - PlayerState, from the snapshot or the SSE stream.
     * @returns {string} Newline-joined source ids, sorted; '' when none plays.
     */
    _playingKeyFrom(state) {
        const ids = new Set();
        for (const src of state?.sources ?? []) {
            if (!src.playing) continue;
            const id = this._contentSourceOf(src);
            if (id) ids.add(id);
        }
        return [...ids].sort().join('\n');
    }

    /** @returns {Set<string>} The sources diffusing right now. */
    get _playingIds() {
        return new Set(this._playingKey ? this._playingKey.split('\n') : []);
    }

    /**
     * Build the key naming the sources that diffuse paused: every entry naming one is
     * paused. The core marks an entry `playing` for both Playing and Paused (what is in
     * the player); its `playback_status` tells them apart. One entry playing is enough
     * for its source to read "Playing" — two engines can carry one source at a time.
     *
     * @param {object} state - PlayerState, from the snapshot or the SSE stream.
     * @returns {string} Newline-joined source ids, sorted; '' when none is paused.
     */
    _pausedKeyFrom(state) {
        const paused = new Set();
        const playing = new Set();
        for (const src of state?.sources ?? []) {
            if (!src.playing) continue;
            const id = this._contentSourceOf(src);
            if (!id) continue;
            (src.playback_status === 'Paused' ? paused : playing).add(id);
        }
        return [...paused].filter(id => !playing.has(id)).sort().join('\n');
    }

    /** @returns {Set<string>} The sources diffusing paused right now. */
    get _pausedIds() {
        return new Set(this._pausedKey ? this._pausedKey.split('\n') : []);
    }

    /**
     * Read the source list from the player state.
     *
     * @param {object} [opts]
     * @param {boolean} [opts.force] - Skip the snapshot cache. Required after a
     *        connection changed the list: a cached answer still describes the
     *        state from before it.
     */
    async _load({ force = false } = {}) {
        await loadWithState(this, async () => {
            const state = await getSnapshot({ force });
            this._playingKey = this._playingKeyFrom(state);
            this._pausedKey = this._pausedKeyFrom(state);
            // A list already taken from the live stream is newer than a snapshot
            // served from the cache: the stream answers on mount, often before it.
            // A forced read follows a connection change and is fresh — it applies.
            if (this._liveSources && !force) return;
            this._nodes = (state?.sources ?? []).map(AgLibrarySources.toNode);
            this._sourcesKey = AgLibrarySources.sourcesKey(state?.sources ?? []);
        });
    }

    /**
     * Take the source list from a live state, when what the cards show of it moved.
     *
     * The list used to be read on mount only, from a snapshot kept 30 s: an input
     * started or stopped while the screen was open — or within those 30 s — kept
     * "Off" or "Idle" wrongly, and one installed or removed kept or lacked its card.
     * The stream this screen already follows carries the whole list at every state.
     *
     * Compared by key so a tick that changes nothing re-renders nothing: the core
     * publishes about every three seconds while something plays.
     *
     * @param {object} state - PlayerState from the SSE stream.
     */
    _adoptSources(state) {
        const sources = state?.sources;
        // An event without the list says nothing of it (the page's own rule).
        if (!Array.isArray(sources) || sources.length === 0) return;
        this._liveSources = true;
        const key = AgLibrarySources.sourcesKey(sources);
        if (key === this._sourcesKey) return;
        this._sourcesKey = key;
        this._nodes = sources.map(AgLibrarySources.toNode);
    }

    /**
     * What the cards show of a source list: which entries, in which order, of
     * which kind, and whether an input runs.
     *
     * @param {Array<object>} sources - `sources[]` of a PlayerState.
     * @returns {string} One line per entry.
     */
    static sourcesKey(sources) {
        return sources.map(s => [s.source_id, s.name, s.kind, s.selectable, s.running].join('\t'))
            .join('\n');
    }

    /**
     * Return the node with the live playback status the card renders.
     *
     * Kept out of `_nodes` on purpose: the list is refetched only when the set of
     * sources changes, while what is playing moves on its own.
     *
     * @param {{id: string}} node - A source descriptor from `_nodes`.
     * @param {Set<string>} playing - The sources diffusing right now.
     * @param {Set<string>} [paused] - Those of them that are paused.
     * @returns {object} The same descriptor plus its `status`: 'active' while it plays,
     *   'paused', or '' at rest.
     */
    _withStatus(node, playing, paused = new Set()) {
        const status = !playing.has(node.id) ? '' : paused.has(node.id) ? 'paused' : 'active';
        return { ...node, status };
    }

    /**
     * Reduce one published source to what this screen needs of it.
     *
     * Its own method so the fallback's inputs cannot go missing unnoticed: the
     * two fields it reads are carried for it alone, never displayed, and when a
     * first attempt dropped them the fallback failed OPEN — every entry passed
     * as a source, the Inputs section came out empty, and an AirPlay card
     * offered itself as something to browse. The tests build their nodes through
     * this, so dropping one breaks them. `running` is the card's: an input at
     * rest reads "On" while its software runs and "Off" once it is stopped.
     *
     * @param {object} s - One `sources[]` entry from the player state.
     * @returns {object} The node the screen renders and filters on.
     */
    static toNode(s) {
        return {
            id:         s.source_id,
            name:       s.name,
            kind:       s.kind,
            protocol:   s.protocol,
            selectable: s.selectable,
            running:    s.running,
            pro:        s.pro,
        };
    }

    /**
     * Split the published sources into what is browsed and what merely arrives.
     *
     * The fallback is for a core that predates `kind`. The two packages are
     * released together but install separately, and the version banner only
     * warns across a major.minor gap — so a frontend one patch ahead would show
     * this screen with NO cards at all and nothing to explain it. It states what
     * the old six-id filter meant, without its list of names: a source is
     * whatever is neither an incoming stream nor a routing handle.
     *
     * @param {Array<object>} nodes - Entries from the player's source list.
     * @returns {{libSources: Array<object>, inputs: Array<object>}} The two halves.
     */
    _splitByType(nodes) {
        const typed = nodes.some(n => n.kind);
        const source = n => (typed ? BROWSE_KINDS.has(n.kind)
                                   : n.protocol !== 'mpris' && n.selectable !== false);
        const input = n => (typed ? INPUT_KINDS.has(n.kind) : n.protocol === 'mpris');
        return { libSources: nodes.filter(source), inputs: nodes.filter(input) };
    }

    /**
     * The streaming services the box does not list, each as a card to sign in to — or
     * behind its padlock on Starter, where they are Pro. Nothing until the licence is
     * read: a card that a box with Pro would see change.
     *
     * @param {Array<object>} listed - The sources the box lists.
     * @returns {Array<object>} Nodes for the cards, in the order of ACCOUNT_SERVICES.
     */
    _unlistedServices(listed) {
        if (proState(this._license) === 'unknown') return [];
        const ids = new Set(listed.map(n => n.id));
        return AgLibrarySources.ACCOUNT_SERVICES
            .filter(id => !ids.has(id))
            .map(id => ({ id, name: SOURCE_LABELS[id], kind: 'streaming', pro: true }));
    }

    _onSourceSelect(e) {
        const { sourceId, zoneId, zoneDisplayName = '' } = e.detail;
        this.dispatchEvent(new CustomEvent('lib-source-change', {
            detail: { sourceId, zoneId, zoneDisplayName },
            bubbles: true,
        }));
    }

    _selectUpnpServer(srv) {
        this.dispatchEvent(new CustomEvent('lib-source-change', {
            detail: {
                sourceId:   srv.id,
                zoneId:     '',
                location: srv.location,
                serverName: srv.friendly_name,
            },
            bubbles: true,
        }));
    }

    /**
     * The media servers: Pro. Nothing until the licence is read, their padlock on Starter,
     * those the box knows with Pro — a tap browses one; with none known, the line that
     * leads to Manage, where they are searched for.
     *
     * @param {Set<string>} playing - Ids of the sources diffusing now.
     * @param {Set<string>} [paused] - Those of them that are paused.
     * @returns {import('lit').TemplateResult|typeof nothing}
     */
    _renderUpnpServers(playing, paused = new Set()) {
        const state = proState(this._license);
        if (state === 'unknown') return nothing;
        if (state === 'locked') {
            return html`
                <span class="lib-src-lbl">UPnP servers</span>
                <ag-pro-lock-card name="UPnP media servers"
                    description="MinimServer and the other servers of your network"
                    .icon=${'./pics/minimserver.webp'}></ag-pro-lock-card>
                <div style="height:6px"></div>
            `;
        }
        const servers = this.upnpServers ?? [];
        return html`
            <div class="lib-upnp-header">
                <span class="lib-src-lbl">UPnP servers</span>
            </div>
            ${servers.length === 0
                ? manageLink({ lead: 'No media server yet. Add one in', section: 'upnp' })
                : servers.map(srv => html`
                    <div class="lib-src-card ${this.sourceId === srv.id ? 'active' : ''}"
                        @click=${() => this._selectUpnpServer(srv)}>
                        ${upnpServerHeader(srv, playing.has(srv.id) ? html`
                            <ag-status-indicator state=${paused.has(srv.id) ? 'down' : 'up'}
                                label=${paused.has(srv.id) ? 'Paused' : 'Playing'}
                            ></ag-status-indicator>
                        ` : nothing)}
                    </div>
                `)
            }
        `;
    }

    render() {
        // Only while there is nothing to show. Read again after a connection changed, the
        // screen stays as it is: blanked, it lost the reader's place and rebuilt every
        // card below, each reading its own state again.
        if (this._loading && this._nodes.length === 0) return html`<div class="lib-loading">Loading…</div>`;

        // Filtered by TYPE, not by a list of names. The list of six ids this
        // replaces is why the radio had no card at all: every source added to the
        // backend had to be remembered here too, and one was not.
        const playing = this._playingIds;
        const paused = this._pausedIds;
        const { libSources, inputs } = this._splitByType(this._nodes);
        const active = libSources.filter(n => n.id === this.sourceId);
        const others = libSources.filter(n => n.id !== this.sourceId);
        const unlisted = this._unlistedServices(libSources);

        return html`
            <div class="lib-src-list">
                ${active.length > 0 ? html`
                    <span class="lib-src-lbl">Selected source</span>
                    ${active.map(n => html`
                        <ag-library-source-card
                            .node=${this._withStatus(n, playing, paused)}
                            ?active=${true}
                            ?locked=${isLockedSource(n, this._license)}
                            zone-display-name=${this.zoneDisplayName}
                            @source-select=${this._onSourceSelect}
                        ></ag-library-source-card>
                    `)}
                ` : nothing}

                <span class="lib-src-lbl" style="margin-top:${active.length ? '18px' : '0'}">
                    ${active.length ? 'Other sources' : 'Sources'}
                </span>
                ${others.length + unlisted.length > 0
                    ? html`
                        ${others.map(n => html`
                            <ag-library-source-card
                                .node=${this._withStatus(n, playing, paused)}
                                ?locked=${isLockedSource(n, this._license)}
                                @source-select=${this._onSourceSelect}
                            ></ag-library-source-card>
                        `)}
                        ${unlisted.map(n => html`
                            <ag-library-source-card
                                .node=${n}
                                ?locked=${isLockedSource(n, this._license)}
                                sign-in
                            ></ag-library-source-card>
                        `)}
                    `
                    : html`<div class="lib-empty" style="padding:20px 0">No other sources</div>`
                }
                <div style="height:6px"></div>

                ${this._renderUpnpServers(playing, paused)}

                ${inputs.length > 0 ? html`
                    <span class="lib-src-lbl lib-src-inputs-lbl">Received by the box</span>
                    <div class="lib-src-inputs">
                        ${inputs.map(n => html`
                            <ag-library-source-card
                                .node=${this._withStatus(n, playing, paused)}
                            ></ag-library-source-card>
                        `)}
                    </div>
                ` : nothing}

                <div style="height:12px"></div>
            </div>
        `;
    }
}

customElements.define('ag-library-sources', AgLibrarySources);
