/**
 * @module HqplayerCard
 * @description What the two HQPlayer cards of the library share: the Outputs tab's
 * (ag-hqplayer-output — HQPlayer as the output, its volume and its filters) and Manage's
 * (ag-hqplayer-connection — which HQPlayer: find one, give its address, forget it, open
 * the page of this box's own).
 *
 * Both read the connection (GET /hqplayer/connection), both follow this box's own
 * HQPlayer as it starts and stops — while it runs the core talks to that one, and when it
 * stops the core returns to the instance chosen in Manage — and each reads the connection
 * again when the other changed it. They name an instance the same way.
 *
 * The Outputs tab's also makes HQPlayer the output, or no longer — and, on a box without
 * Pro, the card of an HQPlayer left switched off there (ag-hqplayer-left-off). This box's
 * own takes the core some seconds: both wait for it the same way, whether the answer was
 * lost with the network or another device asked for it (`_switchOutput`, `_followSwitch`).
 *
 * A base class, not a component, as network-speaker-card.js: each card extends it and
 * keeps what is its own. Taken out of ag-hqplayer-output.js as it was when Manage got its
 * card, so that the second card would not copy it.
 */

import { LitElement } from 'lit';
import { apiGet, apiPut } from '../../api.js';
import { connectionMessage, isGatewayError, isNetworkError } from '../../net-errors.js';
import { showToast } from '../../ui-helpers.js';
import { loadConnection } from '../utils-lit.js';

/**
 * The window event a card dispatches after changing the connection: the other reads it
 * again. detail: { sender } — the card that changed it, which skips its own announcement.
 */
export const HQPLAYER_CONNECTION_CHANGED = 'hqplayer-connection-changed';

export class HqplayerCard extends LitElement {

    /**
     * Where the card reads the connection.
     * @type {string}
     */
    static CONNECTION = '/hqplayer/connection';

    /**
     * How often, and for how long at most, a card asks whether the core is done switching
     * this box's own HQPlayer: 3 to 7 s measured on Embedded 6.3.2 (2026-12-28), some 40
     * when the core has to restart it.
     * @type {number}
     */
    static SWITCH_POLL_MS = 1000;
    static SWITCH_WAIT_MS = 60_000;

    static properties = {
        _connection: { state: true },
        _loading:    { state: true },
        _switching:  { state: true },
    };

    constructor() {
        super();
        this._connection = null;
        this._loading    = true;
        this._switching  = false;   // HQPlayer is being made the output, or no longer
    }

    /** @override Light DOM — inherits global CSS. */
    createRenderRoot() { return this; }

    connectedCallback() {
        super.connectedCallback();
        this._loadConnection();
        this._boundHandleLocalMetrics = this._handleLocalHqplayerMetrics.bind(this);
        window.EventEmitter?.on('service-metrics-sse', this._boundHandleLocalMetrics);
        this._boundConnectionChanged = (e) => {
            if (e.detail?.sender !== this) this._loadConnection();
        };
        window.addEventListener(HQPLAYER_CONNECTION_CHANGED, this._boundConnectionChanged);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        if (this._boundHandleLocalMetrics) {
            window.EventEmitter?.off('service-metrics-sse', this._boundHandleLocalMetrics);
        }
        window.removeEventListener(HQPLAYER_CONNECTION_CHANGED, this._boundConnectionChanged);
    }

    /**
     * Reload the connection when this box's own HQPlayer starts or stops.
     *
     * While it runs the core talks to that one, and when it stops the core
     * returns to the instance chosen in Manage — so either change moves what
     * the card must show. Only a CHANGE reloads, judged against where the card
     * last knew it stood: first what it loaded (see _loadConnection), then each
     * event. State events come every 10 to 30 s on a quiet box, so a start
     * between the load and the first of them, taken for the starting point,
     * left the card on the other instance (measured on the dev box, 2026-09-22).
     * A state that stays put must not turn every tick into a request.
     *
     * Not while it is switched as the output: the core restarts it when it no longer
     * answers, and the card would show another meanwhile. The switch reads the connection
     * at its end, and the next event tells where the service stands.
     * @param {{ serviceId: string, metrics: { state: string } }} param
     */
    _handleLocalHqplayerMetrics({ serviceId, metrics }) {
        if (serviceId !== 'hqplayerd') return;
        if (this._switching && this._connection?.local) return;
        const running = metrics?.state === 'active';
        const changed = this._localRunning !== undefined && running !== this._localRunning;
        this._localRunning = running;
        if (changed) this._loadConnection();
    }

    /**
     * Fetch the connection, then let the card adopt it (_connectionLoaded).
     * @param {{quiet?: boolean}} [options] - See {@link loadConnection}.
     */
    async _loadConnection(options) {
        const shown = this._instanceKey();
        await loadConnection(this, () => apiGet(this.constructor.CONNECTION), 'hqplayer', options);
        // Where the box's own HQPlayer stands, from the first answer only. Seeded
        // on every load, a core that does not see it running while its unit runs
        // (no declaration) would have the next event reload again, for ever.
        if (this._localRunning === undefined && this._connection) {
            this._localRunning = !!this._connection.local;
        }
        this._connectionLoaded(shown);
    }

    /**
     * Read the connection again, the card kept on screen meanwhile: Manage and the
     * Outputs tab, shown again, ask it of their cards. The events above keep a card
     * current on their own; this catches what they do not carry, such as an HQPlayer
     * chosen or forgotten from another device — told then, as a choice made here is
     * (_announceConnectionChange): to the other card, and to the page.
     * @returns {Promise<void>}
     */
    async reload() {
        const shown = this._instanceKey();
        await this._loadConnection({ quiet: true });
        if (this._instanceKey() !== shown) this._announceConnectionChange();
    }

    /**
     * What the card does once the connection is read: nothing more, by default.
     * @param {string|null} shown - The instance the card showed before (_instanceKey).
     */
    _connectionLoaded(shown) {}

    // ── HQPlayer as the output ─────────────────────────────────────────────

    /**
     * Make HQPlayer the output, or no longer, and show how it ended.
     *
     * The setting is server-side so every client agrees on where the music should go — it
     * used to live in this browser's localStorage, which let a phone and a laptop disagree.
     * The backend also releases the local sound card when disabling: its NAA holds the
     * exclusive device for as long as a track is loaded (even paused), so without that
     * release local playback would fail with `Device or resource busy`.
     *
     * For this box's own HQPlayer the connection is read again: MPD may be stopped, and a
     * change that failed may be done all the same — the DAC given back to an HQPlayer that
     * then does not answer, or that is louder than it was. And when the answer was lost with
     * the network, the core has gone on by itself: what it did is known once it is done.
     *
     * One at a time: the caller asks for none while `_switching`.
     *
     * @param {boolean} enabled - Route library playback through HQPlayer.
     * @returns {Promise<boolean>} Whether it is so, and nothing had to be said about it.
     */
    async _switchOutput(enabled) {
        let failure = null;
        let lost = false;           // the core's answer, with the network
        let known = true;           // how it ended
        let settled = !enabled;     // what it was, if the core refuses
        this._switching = true;
        try {
            try {
                const state = await apiPut('/hqplayer/use-as-output', { enabled });
                settled = !!state?.use_as_output;
            } catch (e) {
                console.warn('[hqplayer] could not change the output setting:', e);
                failure = e;
                lost = isNetworkError(e) || isGatewayError(e);
                if (lost) known = !!this._connection?.local && await this._switchOver();
            }
            if (this._connection) {
                // The response carries ONLY the flag: overwriting _connection from
                // another endpoint's payload used to drop naa_available, which made
                // the NAA-offline guard fire and switch the toggle straight back off.
                this._connection = { ...this._connection, use_as_output: settled };
            }
            if (this._connection?.local) {
                await this._readAgain();
                settled = !!this._connection?.use_as_output;
            }
        } finally {
            this._switching = false;
        }
        const done = settled === enabled;
        const well = done && (!failure || lost);
        if (failure && !well) {
            if (!known) {
                showToast('error', 'No answer from the box', connectionMessage(window.location.hostname));
            } else {
                showToast('error', done ? 'Check HQPlayer' : 'HQPlayer output unchanged',
                          lost ? 'The connection to the box was lost. Try again.'
                              : failure.detail || 'The core refused the change.');
            }
        }
        this._connectionLoaded(this._instanceKey());
        return well;
    }

    /**
     * Follow the core switching this box's own HQPlayer, when the connection just read says
     * it is: another device asked for it, or this one before it was opened again. The card
     * is `_switching` until it is over, then reads how it ended.
     */
    async _followSwitch() {
        if (this._switching || !this._connection?.switching || this.isConnected === false) return;
        this._switching = true;
        try {
            while (this._connection?.switching && this.isConnected !== false) {
                await this._switchOver();
                // Only the core says it again: one that does not answer is not asked for ever.
                this._connection = { ...this._connection, switching: false };
                await this._readAgain();
            }
        } finally {
            this._switching = false;
        }
        this._connectionLoaded(this._instanceKey());
    }

    /**
     * Wait for the core to be done switching this box's own HQPlayer.
     * @returns {Promise<boolean>} True once it says so; false when it did not say, or when
     *   the card has left the page.
     */
    async _switchOver() {
        const until = Date.now() + HqplayerCard.SWITCH_WAIT_MS;
        while (this.isConnected !== false && Date.now() < until) {
            try {
                const state = await apiGet('/hqplayer/use-as-output', false);
                if (!state?.switching) return true;
            } catch (e) {
                console.debug('[hqplayer] not told whether the switch is over:', e.message);
            }
            await new Promise(next => setTimeout(next, HqplayerCard.SWITCH_POLL_MS));
        }
        return false;
    }

    /**
     * Read all the card shows again, the card kept on screen, once HQPlayer was switched:
     * its connection, and what a card adds to it.
     * @returns {Promise<unknown>}
     */
    _readAgain() {
        return this._loadConnection({ quiet: true });
    }

    /**
     * Tell the other card the connection changed: it reads it again. And the page, whose
     * list of sources names HQPlayer while one is chosen.
     * @fires sources-changed
     */
    _announceConnectionChange() {
        window.dispatchEvent(new CustomEvent(HQPLAYER_CONNECTION_CHANGED, { detail: { sender: this } }));
        this.dispatchEvent(new CustomEvent('sources-changed', { bubbles: true }));
    }

    /**
     * Which HQPlayer the card shows: this box's own, or one on the network.
     * @returns {string|null} A key that changes with it, null with no connection.
     */
    _instanceKey() {
        const c = this._connection;
        return c ? `${c.local ? 'local' : 'network'}|${c.host}|${c.port}` : null;
    }

    /**
     * Short label for an instance: what it is, and which engine it runs.
     *
     * HQPlayer answers `Signalyst HQPlayer Desktop`, and the only part worth
     * the width is the last word — Desktop or Embedded, which is how you tell
     * two instances apart on one network. A product that does not carry the
     * expected prefix is shown whole rather than trimmed on a guess.
     *
     * @param {string|null} product        - `product` as HQPlayer reports it.
     * @param {string|null} engineVersion  - `engine_version`, e.g. `5.28.1`.
     * @returns {string} The label, or an empty string when nothing is known.
     */
    _identity(product, engineVersion) {
        const PREFIX = 'Signalyst HQPlayer ';
        const kind = product?.startsWith(PREFIX)
            ? product.slice(PREFIX.length)
            : (product || '');
        return [kind, engineVersion].filter(Boolean).join(' ');
    }

    /**
     * The card's title: HQPlayer, then what the instance says it is — Desktop or
     * Embedded, and its engine. The network instance is named like this box's own,
     * which is what the manual promises.
     *
     * A product that arrives without the vendor prefix is shown whole by
     * {@link _identity}, and may already name HQPlayer: it is not named twice.
     *
     * @returns {string} e.g. "HQPlayer Desktop 5.28.1", or "HQPlayer" when nothing is known.
     */
    _cardName() {
        const identity = this._identity(this._connection.product, this._connection.engine_version);
        return /^HQPlayer\b/i.test(identity)
            ? identity
            : ['HQPlayer', identity].filter(Boolean).join(' ');
    }

    /**
     * Where this box's own HQPlayer serves its settings page, or null.
     *
     * What the cards do not do — the DSD rate, the licence key, the fine
     * settings — is done there, and the manual already sends the reader to it.
     *
     * Built here rather than by the core, which cannot know how the browser
     * reached this box: the host in the address bar is the one that works,
     * whether that is a name, a LAN address or a tunnel. Only the port comes
     * from the core (`connection.web_port`), and only for the instance running
     * on this box — an HQPlayer on the network serves no page of ours.
     *
     * Offered even when HQPlayer does not answer: its web port keeps answering
     * while its control port refuses (measured on an expired trial), and that
     * page is exactly where a licence key is entered to end the refusal.
     *
     * It is http:// while the app may be https://. That is a navigation, not
     * mixed content, so the browser opens it — and says "not secure" about
     * HQPlayer's page, which serves no https of its own.
     *
     * @returns {string|null} The page's address, or null when there is none.
     */
    _webInterfaceUrl() {
        const port = this._connection?.local ? this._connection.web_port : null;
        const host = window.location.hostname;
        return port && host ? `http://${host}:${port}` : null;
    }
}
