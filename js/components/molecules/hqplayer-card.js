/**
 * @module HqplayerCard
 * @description What the two HQPlayer cards of the library share: the Outputs tab's
 * (ag-hqplayer-output — HQPlayer as the output, its volume and its filters) and Manage's
 * (ag-hqplayer-connection — which HQPlayer: find one, give its address, forget it, open
 * the page of this box's own).
 *
 * Both read the connection (GET /hqplayer/connection), both follow this box's own
 * HQPlayer as it starts and stops — while it runs the core plays through it, and when it
 * stops the core returns to the instance chosen in Manage — and each reads the connection
 * again when the other changed it. They name an instance the same way.
 *
 * A base class, not a component, as network-speaker-card.js: each card extends it and
 * keeps what is its own. Taken out of ag-hqplayer-output.js as it was when Manage got its
 * card, so that the second card would not copy it.
 */

import { LitElement } from 'lit';
import { apiGet } from '../../api.js';
import { loadConnection } from '../utils-lit.js';

/**
 * The window event a card dispatches after changing the connection: the other reads it
 * again. detail: { sender } — the card that changed it, which skips its own announcement.
 */
export const HQPLAYER_CONNECTION_CHANGED = 'hqplayer-connection-changed';

export class HqplayerCard extends LitElement {

    static properties = {
        _connection: { state: true },
        _loading:    { state: true },
    };

    constructor() {
        super();
        this._connection = null;
        this._loading    = true;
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
     * While it runs the core plays through it, and when it stops the core
     * returns to the instance chosen in Manage — so either change moves what
     * the card must show. Only a CHANGE reloads, judged against where the card
     * last knew it stood: first what it loaded (see _loadConnection), then each
     * event. State events come every 10 to 30 s on a quiet box, so a start
     * between the load and the first of them, taken for the starting point,
     * left the card on the other instance (measured on the dev box, 2026-09-22).
     * A state that stays put must not turn every tick into a request.
     * @param {{ serviceId: string, metrics: { state: string } }} param
     */
    _handleLocalHqplayerMetrics({ serviceId, metrics }) {
        if (serviceId !== 'hqplayerd') return;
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
        await loadConnection(this, () => apiGet('/hqplayer/connection'), 'hqplayer', options);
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
