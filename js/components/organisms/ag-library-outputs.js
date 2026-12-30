/**
 * @module AgLibraryOutputs
 * @description The Outputs tab of the library: where the music plays.
 *
 * - **This box** — the box's connectors (GET /steering/status), each named by the device it
 *   feeds (`target_device_label`: "Heed Abacus"), the connector under the name. The one
 *   the playing engine is set on is framed at rest (`current_devices`), not only while a
 *   stream runs through it — unless a network speaker is the player's output: the box
 *   then plays nothing. An HQPlayer on the network chooses its own output, which the box
 *   knows while it streams: framed then, none at rest. It says PLAYING or PAUSED while that
 *   engine has something in the player, and the others nothing: a word only when something
 *   happens (the library's rule; READY, which every other connector said, is gone). A tap
 *   moves that engine to the connector (POST /steering/switch-output); for AG's own player
 *   (MPD), the core takes the music back from a network speaker first.
 * - **HQPlayer** and **Network speakers** — their cards, which stood at the bottom of the
 *   Sources tab: the rest of where AG's queue can play. Only chosen here: which HQPlayer,
 *   and the speakers the box knows, are found and forgotten in Manage
 *   (ag-library-manage), to which a line under the speakers leads.
 * - With Roon as the source, Roon's zones instead (ag-roon-zone-list): a network speaker
 *   plays AG's queue, never Roon, and Roon chooses its own outputs.
 *
 * Which engine the connectors steer is read from the player state (`outputsFor`), never
 * derived from the text of the source's id: an input has its own receiver; the services,
 * the radio and the media servers are AG's queue, which the box's player (MPD) or HQPlayer
 * plays — the one whose music the player shows, or the one the next play goes to. Turned on
 * or off in the tab, HQPlayer takes or gives back the connectors. Until the sources' kinds
 * have come, the tab says "Loading…": guessed, a tap could move the wrong engine.
 *
 * Opened from HQPlayer's logo in the app's top bar, it comes up on HQPlayer's section
 * (showSection): a box with several connectors has it under the mini-player.
 *
 * @element ag-library-outputs
 *
 * @attr {string} source-id - The source whose outputs are chosen: what plays on arrival,
 *   the reader's pick after it (ag-library-page, `_outputsSourceId`).
 * @attr {string} zone-id - The Roon zone chosen: checked among Roon's zones.
 * @attr {boolean} locked - The source is a Pro one (Roon, HQPlayer) on a Starter box: its
 *   outputs are Pro too — the core refuses the switch — so each connector not chosen
 *   carries a padlock, and a tap leads to the licence panel. Not once the connectors are
 *   the box's own player's, whose output is free: HQPlayer plays no more (outputsFor).
 * @attr {boolean} visible - Whether the tab is on screen. While it is, it reads the
 *   connectors again each time an engine's output is moved, from another device or app too
 *   (onOutputsMoved): read only as the tab came up, the frame stayed on the output left for
 *   as long as the tab was open. Shown again, it reads them again, and has its cards read
 *   their state again: a speaker forgotten, an HQPlayer chosen from another device reach
 *   them by no event.
 * @prop {Array<object>} sources - `sources[]` of the player state: the kind of each source,
 *   and what each engine is doing (the chosen connector's PLAYING / PAUSED). The page
 *   passes it anew with every state.
 *
 * @fires lib-source-change - Bubbles. detail: { sourceId, zoneId, zoneDisplayName, keepView: true }
 *   — a Roon zone was chosen; the page selects it, and stays on this tab.
 * @fires lib-manage - Bubbles, from the line under the speakers (and HQPlayer's card while
 *   none is chosen): detail { section } — the page opens Manage there (manage-link.js).
 *
 * @dependency ag-pro-lock - The padlock of a locked output
 * @dependency ag-pro-lock-card - HQPlayer, or Roon's zones, on a Starter box
 * @dependency ag-roon-zone-list - Roon's zones
 * @dependency ag-hqplayer-output - HQPlayer as the output, and its settings
 * @dependency ag-hqplayer-left-off - This box's own HQPlayer, left switched off without Pro
 * @dependency ag-upnp-renderer-card, ag-cast-renderer-card, ag-airplay-renderer-card - The network speakers
 */
import { LitElement, html, nothing } from 'lit';
import { apiGet, apiPost } from '../../api.js';
import { loadWithState, reloadCards } from '../utils-lit.js';
import { showToast, showConfirm } from '../../ui-helpers.js';
import { tellTracksLeftBehind } from '../../library-api.js';
import { openLicensePanel, proState } from '../../license-tiers.js';
import { LicenseController } from '../../core/LicenseController.js';
import { SectionInViewController } from '../../core/SectionInViewController.js';
import { onOutputsMoved, serviceDevice } from '../../core/pipeline-state.js';
import { subscribePlayerState } from '../../library-store.js';
import {
    activeOutput, isInPlayer, isNetworkSpeakerOutput, sourceDiffusion, HQPLAYER_SOURCE_ID, MPD_SOURCE_ID,
} from '../../player-utils.js';
import { ROON_IDS, STEERING_ALIASES, SOURCE_ICONS } from '../library-constants.js';
import { announceOutputChange } from '../molecules/network-speaker-rows.js';
import { manageLink } from '../molecules/manage-link.js';
import {
    iconConnectorUsbA, iconConnectorToslink,
    iconConnectorRj45, iconConnectorDefault,
} from '../../ag-icons.js';
import '../atoms/ag-pro-lock.js';
import '../molecules/ag-pro-lock-card.js';
import '../molecules/ag-roon-zone-list.js';
import '../molecules/ag-hqplayer-output.js';
import '../molecules/ag-hqplayer-left-off.js';
import '../molecules/ag-upnp-renderer-card.js';
import '../molecules/ag-cast-renderer-card.js';
import '../molecules/ag-airplay-renderer-card.js';

const CONNECTOR_ICONS = {
    'usb-a':   iconConnectorUsbA,
    'toslink': iconConnectorToslink,
    'rj45':    iconConnectorRj45,
    'default': iconConnectorDefault,
};

/**
 * What the Outputs tab offers for a source: Roon's zones for Roon, otherwise the box's
 * connectors, for the service that plays the source.
 *
 * Read from the source's kind, as the player state gives it. The id alone was read
 * before — `src_qobuz` became the service `qobuz`, which the core does not know, so a
 * switch failed for every streaming service, the radio and a media server; and the
 * AirPlay receiver's id reached the core past the warning its restart deserves. Of AG's
 * queue, which of its two players it is comes from {@link hqplayerPlays}.
 *
 * @param {string} sourceId - The source whose outputs are chosen.
 * @param {Array<{source_id: string, kind?: string, name?: string, playback_status?: string}>} [sources] -
 *   `sources[]` of the player state; empty until the page has received it.
 * @param {object} [player] - What else the player state says.
 * @param {string} [player.shown] - The source whose music the player shows, playing or
 *   paused; '' at rest.
 * @param {boolean} [player.hqplayerChosen] - AG's queue goes to HQPlayer: it is the output
 *   (`hqplayer_output`). Not said — no state yet, or a core that does not know the field —,
 *   it is taken to be for HQPlayer's own id alone.
 * @returns {{roon: true}|{roon: false, pending: true}|{roon: false, service: string, input: string, queue: boolean, engine: string}}
 *   `pending` while the kinds are not known yet. For the connectors: the steering
 *   `service`; the name of the input they are for (`input`, '' for AG's queue); whether
 *   the source is AG's queue (`queue`) — played by MPD or by HQPlayer, which a network
 *   speaker can play instead of the box; and the `source_id` of that engine's own entry
 *   in `sources[]` (`engine`), which says whether it plays: MPD's or HQPlayer's for every
 *   catalogue, whatever the content.
 */
export function outputsFor(sourceId = '', sources = [],
    { shown = '', hqplayerChosen = sourceId === HQPLAYER_SOURCE_ID } = {}) {
    const entry = sources.find(s => s.source_id === sourceId);
    if (ROON_IDS.has(sourceId) || entry?.kind === 'roon') return { roon: true };
    if (entry?.kind === 'input') {
        const own = sourceId.replace(/^src_/, '');
        return {
            roon: false, service: STEERING_ALIASES[own] ?? own, input: entry.name || own, queue: false,
            engine: sourceId,
        };
    }
    // The kinds not received yet — the tab opened from the full-screen player as the page
    // starts: what plays may be an input, and taken for AG's queue, a tap would move MPD
    // and let go of the network speaker playing that queue. The core always lists the
    // box's library — MPD is in the pipeline's fixed list of services, never left out
    // (read in the core, 2026-12-19) — so an empty list is one not received, not a box
    // without sources. Not "a source missing from the list": a media server never is in
    // it, and is AG's queue. HQPlayer's id says by itself that it is no input.
    if (sources.length === 0 && sourceId !== HQPLAYER_SOURCE_ID) return { roon: false, pending: true };
    // A catalogue — the library, a streaming service, the radio, a media server —,
    // HQPlayer or a network speaker's handle: AG's queue, which HQPlayer or MPD plays.
    return hqplayerPlays(sourceId, sources, shown, hqplayerChosen)
        ? { roon: false, service: 'hqplayer', input: '', queue: true, engine: HQPLAYER_SOURCE_ID }
        : { roon: false, service: 'mpd', input: '', queue: true, engine: MPD_SOURCE_ID };
}

/**
 * Whether the connectors are HQPlayer's, for AG's queue, rather than the box's own player's.
 *
 * HQPlayer's while it is the output, unless the music the player shows is the box's own
 * player's: an HQPlayer on the network, switched on, stops nothing. Read from the source the
 * tab was opened for, HQPlayer kept the connectors once switched off there: a tap was
 * answered as done, and the music did not move; and opened for the library with HQPlayer on,
 * the tab marked and moved the output of the player at rest (both seen with HQPlayer
 * Embedded, 2026-12-29).
 *
 * Without being AG's output, an HQPlayer on the network can play on this box for another
 * program (Roon): the tab opened for that music is HQPlayer's as long as it lasts. Not read
 * from HQPlayer's entry in `sources` alone, which the core keeps up to 15 s after its music.
 *
 * @param {string} sourceId - The source the tab was opened for.
 * @param {Array<{source_id: string, playback_status?: string}>} sources - `sources[]` of the
 *   player state.
 * @param {string} shown - The source whose music the player shows; '' at rest.
 * @param {boolean} chosen - HQPlayer is the output of AG's queue.
 * @returns {boolean}
 */
function hqplayerPlays(sourceId, sources, shown, chosen) {
    if (shown === MPD_SOURCE_ID) return false;
    return chosen || (!!shown && sourceId === HQPLAYER_SOURCE_ID
        && !!sourceDiffusion(sources, HQPLAYER_SOURCE_ID));
}

export class AgLibraryOutputs extends LitElement {
    /**
     * The cards of the tab that read their state from the core: each has `reload()`,
     * which the tab calls when it comes back on screen — since it lost its Reload and
     * Re-scan buttons, nothing else reads them again. Roon's zones follow `visible`
     * themselves; a padlock card reads nothing.
     * @type {string}
     */
    static CARDS = 'ag-hqplayer-output, ag-hqplayer-left-off, '
        + 'ag-upnp-renderer-card, ag-cast-renderer-card, ag-airplay-renderer-card';

    static properties = {
        sourceId: { type: String, attribute: 'source-id' },
        zoneId:   { type: String, attribute: 'zone-id' },
        locked:   { type: Boolean },
        visible:  { type: Boolean },
        sources:  { attribute: false },
        _outputs: { state: true },
        _currentDevices: { state: true },
        _speakerPlays:   { state: true },
        _hqplayerChosen: { state: true },
        _shown:   { state: true },
        _loading: { state: true },
        _switching: { state: true },
        _license: { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.sourceId = '';
        this.zoneId = '';
        this.locked = false;
        this.visible = false;
        /** @type {Array<object>} */
        this.sources = [];
        this._outputs = [];
        /** Where each steering service plays: `current_devices` of GET /steering/status. */
        this._currentDevices = {};
        /** A network speaker is the player's output: no connector of the box plays. */
        this._speakerPlays = false;
        /**
         * HQPlayer is the output, as the player state says it.
         * @type {boolean|undefined}
         */
        this._hqplayerChosen = undefined;
        /** The source whose music the player shows, playing or paused; '' at rest. */
        this._shown = '';
        /** The engine the connectors were for at the last update: `service` of `_offer`. */
        this._steered = undefined;
        this._loading = false;
        this._switching = null;   // id of the output currently being switched to
        /** Keeps `_license`: HQPlayer's card is Pro (LicenseController). */
        this._licenseCtl = new LicenseController(this);
        /** The section the tab was opened on (showSection), by its `data-outputs` key. */
        this._section = '';
        /** Brings that section under the top bar, and keeps it there. */
        this._inView = new SectionInViewController(
            this, () => this.querySelector(`[data-outputs="${this._section}"]`));
        this._unsubscribeState = null;
        this._unsubscribeOutputs = null;
    }

    connectedCallback() {
        super.connectedCallback();
        this._load();
        // Which output the player uses moves on its own — a speaker chosen from another
        // phone — and the subscription is multiplexed with the page's, not a second stream.
        this._unsubscribeState = subscribePlayerState((state) => {
            this._speakerPlays = isNetworkSpeakerOutput(activeOutput(state));
            this._hqplayerChosen = state?.hqplayer_output;
            this._shown = isInPlayer(state) ? state.source_id : '';
        });
        // A switch asked for here reads them once it is over (_activate); hidden, the tab
        // does as it is shown again.
        this._unsubscribeOutputs = onOutputsMoved(() => {
            if (this.visible && !this._switching) this._load();
        });
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._unsubscribeState?.();
        this._unsubscribeState = null;
        this._unsubscribeOutputs?.();
        this._unsubscribeOutputs = null;
    }

    /**
     * Read the connectors again when the tab comes back on screen, and have its cards
     * (CARDS) read their state again. Read them again too when they pass from one engine to
     * another on screen: the core says where HQPlayer is set only while it is the output,
     * and turning it on or off moves no output (onOutputsMoved). Off screen, let go of the
     * page (showSection), which shows another view.
     *
     * @param {Map<string, unknown>} changed - Lit's changed-properties map.
     * @returns {void}
     */
    updated(changed) {
        if (changed.has('visible') && !this.visible) this._inView.stop();
        const { service } = this._offer;
        const passed = !!this._steered && !!service && service !== this._steered;
        this._steered = service;
        // From hidden to shown, not the first render: the mount has just read them.
        const shown = changed.has('visible') && this.visible && changed.get('visible') === false;
        // A switch asked for here reads them once it is over (_activate).
        if (shown || (passed && this.visible && !this._switching)) this._load();
        if (shown) reloadCards(this, AgLibraryOutputs.CARDS);
    }

    /**
     * Bring a section of the tab under the library's top bar, as the page opens it there.
     * Asked again, it comes back there: the reader may have scrolled away.
     *
     * @param {string} section - Its `data-outputs` key: `hqplayer`.
     * @returns {Promise<void>}
     */
    async showSection(section) {
        this._section = section;
        // The outputs of another source may be on screen still, without that section.
        await this.updateComplete;
        this._inView.place();
    }

    /** Read the connectors, and where each engine plays (one request); the last asked wins. */
    async _load() {
        await loadWithState(this, async (isLatest) => {
            const status = await apiGet('/steering/status');
            if (!isLatest()) return;
            this._outputs = status?.available_outputs ?? [];
            this._currentDevices = status?.current_devices ?? {};
        });
    }

    /**
     * What the tab offers for its source. HQPlayer and a network speaker can both be
     * chosen: the connectors are then the box's player's, whose switch is the one that
     * takes the music back from the speaker.
     *
     * @returns {ReturnType<typeof outputsFor>}
     */
    get _offer() {
        return outputsFor(this.sourceId, this.sources ?? [], {
            shown: this._shown,
            hqplayerChosen: this._hqplayerChosen && !this._speakerPlays,
        });
    }

    /** @returns {boolean} Whether the connectors carry the padlock (`locked`). */
    get _padlocked() {
        return this.locked && this._offer.service !== 'mpd';
    }

    /**
     * What the engine the connectors steer is doing: read from its own entry in the
     * player state (`outputsFor` names it), which the page passes with every state.
     *
     * @returns {'playing'|'paused'|''} '' at rest, and for Roon's zones.
     */
    get _diffusion() {
        return sourceDiffusion(this.sources, this._offer.engine);
    }

    /**
     * Whether the engine the connectors steer plays on this one.
     *
     * Where the engine is set, read at rest (`current_devices`, under the service's own
     * key). The core gives `hqplayer` only while the box's own HQPlayer is the one played
     * through. One on the network plays where it chooses: on the output the box's NAA holds
     * for it, none at rest — neither the one the box's idle HQPlayer is set on, nor the one
     * another program plays on meanwhile, AirPlay or Roon. Without any of these readings,
     * where a stream runs now (`active`), while the engine has something in the player.
     * None while a network speaker plays AG's queue: the box plays nothing.
     *
     * @param {object} output - A connector of GET /steering/status.
     * @returns {boolean}
     */
    _isSelected(output) {
        const offer = this._offer;
        if (offer.roon) return false;
        if (offer.queue && this._speakerPlays) return false;
        const device = this._currentDevices?.[offer.service]
            ?? (offer.service === 'hqplayer' ? serviceDevice('networkaudiod') : undefined);
        return device === undefined
            ? !!output.active && !!this._diffusion
            : output.system_device_id === device;
    }

    async _activate(output) {
        // Guard: ignore clicks on the selected output or while a switch is in flight.
        if (this._switching || this._isSelected(output)) return;
        if (this._padlocked) {
            openLicensePanel();
            return;
        }
        const { service } = this._offer;
        if (!service) return;

        // Claim the in-flight guard up front so a second click (incl. during the
        // AirPlay confirm dialog) is ignored.
        this._switching = output.id;
        try {
            // MPD switches natively (seamless), but AirPlay has no hot-switch: changing
            // its output restarts the receiver, interrupting any AirPlay stream in
            // progress with no resume (AirPlay is sender-driven). Warn first.
            if (service === 'airplay') {
                const ok = await showConfirm(
                    'Switch AirPlay output?',
                    'Changing the AirPlay output restarts the receiver and will interrupt '
                    + 'any AirPlay playback in progress — you may need to re-select this '
                    + 'device on your phone.',
                    { okLabel: 'Switch', cancelLabel: 'Cancel' },
                );
                if (!ok) return;
            }
            // The backend reports honestly (SPEC §10): a switch that was not applied
            // returns 4xx (error detail), so a resolved POST means it took.
            tellTracksLeftBehind(
                await apiPost('/steering/switch-output', { service, output: output.id }));
            // MPD's switch took the music back from a network speaker: the speakers'
            // cards move their marks.
            if (service === 'mpd') announceOutputChange(this);
        } catch (e) {
            console.error('[outputs] switch failed:', e);
            showToast('error', 'Output switch failed', e?.message || 'Could not switch output');
        } finally {
            // Re-fetch the real state so the UI reflects what actually happened
            // (rollback to the previous output if the switch did not take). The output
            // asked for says SWITCHING until it has come back: the list stays on screen
            // while it is read again, and cleared first, it put the frame back on the
            // output left for the length of the read, then moved it again.
            await this._load();
            this._switching = null;
        }
    }

    /**
     * A Roon zone chosen: the page selects it, and stays on this tab.
     *
     * @param {CustomEvent<{zoneId: string, zoneDisplayName: string}>} e - `zone-select`.
     * @returns {void}
     */
    _onZoneSelect(e) {
        e.stopPropagation();
        const { zoneId, zoneDisplayName = '' } = e.detail ?? {};
        this.dispatchEvent(new CustomEvent('lib-source-change', {
            detail: { sourceId: this.sourceId, zoneId, zoneDisplayName, keepView: true },
            bubbles: true,
        }));
    }

    render() {
        const offer = this._offer;
        if (offer.roon) return this._renderRoonZones();
        // Which engine the connectors would steer is not known yet (outputsFor): nothing
        // to tap until it is. Otherwise only while there is nothing to show: read again
        // after a switch, the list stays on screen and the active output moves in it.
        if (offer.pending || (this._loading && this._outputs.length === 0)) {
            return html`<div class="lib-loading">Loading…</div>`;
        }

        return html`
            <div class="lib-out-list">
                <span class="lib-src-lbl">${offer.input ? `This box · ${offer.input}` : 'This box'}</span>
                ${this._outputs.length === 0
                    ? html`<div class="lib-empty">No outputs configured</div>`
                    : this._outputs.map(o => this._renderCard(o))
                }
                ${offer.queue ? this._renderHqplayer() : nothing}
                ${offer.queue ? this._renderNetworkSpeakers() : nothing}
                <div style="height:12px"></div>
            </div>
        `;
    }

    /**
     * Roon's zones — behind the Pro padlock on a Starter box: Roon is Pro.
     *
     * @returns {import('lit').TemplateResult}
     */
    _renderRoonZones() {
        return html`
            <div class="lib-out-list">
                <span class="lib-src-lbl">Roon zones</span>
                ${this.locked
                    ? html`<ag-pro-lock-card name="Roon" description="Play in the zones of your Roon setup"
                        .icon=${SOURCE_ICONS['src_mono-sgen']}></ag-pro-lock-card>`
                    : html`<ag-roon-zone-list zone-id=${this.zoneId} ?visible=${this.visible}
                        @zone-select=${this._onZoneSelect}></ag-roon-zone-list>`}
                <div style="height:12px"></div>
            </div>
        `;
    }

    /**
     * HQPlayer: Pro, as the output and for its settings. Its padlock on Starter — the card
     * is not mounted, so nothing asks the core for what it would refuse — and the card with
     * Pro. Under the padlock, this box's own HQPlayer when it was left switched off: turning
     * it back on is all the core allows of it without Pro.
     *
     * @returns {import('lit').TemplateResult|typeof nothing}
     */
    _renderHqplayer() {
        const state = proState(this._license);
        if (state === 'unknown') return nothing;
        if (state === 'locked') {
            return html`
                <div class="lib-hqp-section">
                    <div class="lib-hqp-header">
                        <span class="lib-src-lbl">HQPlayer</span>
                    </div>
                    <ag-pro-lock-card name="HQPlayer" description="Upsampling, filters and DSD conversion"
                        .icon=${'./pics/hqplayer.webp'}></ag-pro-lock-card>
                    <ag-hqplayer-left-off></ag-hqplayer-left-off>
                </div>
            `;
        }
        return html`
            <div class="lib-hqp-section" data-outputs="hqplayer">
                <div class="lib-hqp-header">
                    <span class="lib-src-lbl">HQPlayer</span>
                </div>
                <ag-hqplayer-output
                    .diffusion=${sourceDiffusion(this.sources, HQPLAYER_SOURCE_ID)}></ag-hqplayer-output>
            </div>
        `;
    }

    /**
     * The network speakers the box knows — UPnP renderers, Google Cast and AirPlay
     * speakers — to choose from. New ones are searched for in Manage, where the line
     * under them leads; each card reads its list again when another changed the output,
     * and when the live stream reconnects.
     *
     * @returns {import('lit').TemplateResult}
     */
    _renderNetworkSpeakers() {
        return html`
            <div class="lib-hqp-section">
                <div class="lib-hqp-header">
                    <span class="lib-src-lbl">Network speakers</span>
                </div>
                <ag-upnp-renderer-card mode="choose"></ag-upnp-renderer-card>
                <ag-cast-renderer-card mode="choose"></ag-cast-renderer-card>
                <ag-airplay-renderer-card mode="choose"></ag-airplay-renderer-card>
                ${manageLink({ lead: 'New speaker? Search in', section: 'speakers' })}
            </div>
        `;
    }

    /**
     * A connector of the box, named by the device it feeds, the connector under the name.
     *
     * @param {object} output - A connector of GET /steering/status.
     * @returns {import('lit').TemplateResult}
     */
    _renderCard(output) {
        const isActive   = this._isSelected(output);
        const isSwitching = this._switching === output.id;
        const isLocked   = this._padlocked && !isActive;
        const connector  = output.connector ?? 'default';
        const icon       = CONNECTOR_ICONS[connector] ?? CONNECTOR_ICONS.default;
        // The listener knows the DAC, not the box's optical port: the device it feeds
        // names a connector, which then says which one it is. Without a device, the
        // connector's own label, and its type and sound card under it.
        const device     = output.target_device_label;
        const name       = device || output.label;
        const desc       = device
            ? output.label
            : [output.connector?.toUpperCase(), output.alsa_card_name].filter(Boolean).join(' · ');
        // A word only while something happens through it: the engine has something in
        // the player, through the connector it is set on. At rest the frame says which
        // one is chosen, and the others have nothing to say.
        const diffusion  = isActive ? this._diffusion : '';
        const badge      = isSwitching
            ? html`<span class="lib-out-badge line">SWITCHING…</span>`
            : diffusion === 'playing'
                ? html`<span class="lib-out-badge ok">PLAYING</span>`
                : diffusion === 'paused'
                    ? html`<span class="lib-out-badge line">PAUSED</span>`
                    : isLocked
                        ? html`<ag-pro-lock></ag-pro-lock>`
                        : nothing;

        return html`
            <div
                class="lib-out-card ${isActive ? 'active' : ''} ${isSwitching ? 'switching' : ''} ${isLocked && !isSwitching ? 'lib-out-card--locked' : ''}"
                @click=${() => this._activate(output)}
            >
                <div class="lib-out-hd">
                    <div class="lib-out-hd-left">
                        <div class="lib-out-ic">
                            <svg viewBox="0 0 24 24">${icon}</svg>
                        </div>
                        <div class="lib-out-col">
                            <div class="lib-out-name">${name}</div>
                            ${desc ? html`<div class="lib-out-desc">${desc}</div>` : nothing}
                        </div>
                    </div>
                    ${badge}
                </div>
            </div>
        `;
    }
}

customElements.define('ag-library-outputs', AgLibraryOutputs);
