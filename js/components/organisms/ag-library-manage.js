/**
 * @module AgLibraryManage
 * @description The Manage screen of the library: what is set once and seldom touched
 * again, so that the Sources and Outputs tabs only choose — what to listen to, and where
 * it plays.
 *
 * From top to bottom:
 * - **Streaming accounts** — Qobuz, Tidal, HIGHRESAUDIO: signing in and out, with their
 *   connection cards, which stood at the bottom of the Sources tab.
 * - **UPnP servers** — the media servers the box knows: forgotten by a swipe, searched for
 *   on the network or by address (ag-upnp-servers-card).
 * - **HQPlayer** — which one: found, typed, forgotten; the settings page of this box's own
 *   (ag-hqplayer-connection). As an output — its volume, its filters — it stays in Outputs.
 * - **Network speakers** — the UPnP, Google Cast and AirPlay speakers the box knows:
 *   forgotten by a swipe, searched for; one the search found is made the output with a
 *   tap, which is how the box comes to know it (the speakers' cards, in `manage` mode).
 *
 * The connector each engine plays on is not here: the Outputs tab sets it for the source
 * that plays, and the Config tab for each engine.
 *
 * On a Starter box the Pro sections — the accounts, the media servers, HQPlayer — show
 * their padlock, as Sources and Outputs do: their cards are not mounted, so nothing asks
 * the core for them. Nothing of them until the licence is read.
 *
 * Opened by the page (ag-library-page) from the top bar of Sources and Outputs, or from a
 * card or a line there that leads to one section (`section`, manage-link.js). Mounted on
 * its first opening and kept since, as the page's other views are: a sign-in under way in
 * one of its cards — Qobuz waiting for its window, Tidal for the address to paste —
 * survives leaving Manage. Shown again (`visible`), it has its cards read their state
 * again, as mounting them did: what they show may have changed meanwhile.
 *
 * @element ag-library-manage
 *
 * @attr {string} section - The section brought under the top bar on opening, by its
 *   `data-manage` key: `src_qobuz`, `src_tidal`, `src_highresaudio`, `upnp`, `hqplayer`,
 *   `speakers` — or '' for the top of the screen.
 * @attr {boolean} visible - Whether Manage is on screen. Each time it comes on screen it
 *   places the section asked for; each time but the first, its cards read their state
 *   again (reload()).
 *
 * @fires lib-manage-back - Bubbles. The back arrow: the page returns to the tab Manage was
 *   opened from.
 *
 * @dependency ag-library-browser-topbar - The back arrow and the title
 * @dependency ag-qobuz-connection, ag-tidal-connection, ag-highresaudio-connection - The accounts
 * @dependency ag-upnp-servers-card - The media servers
 * @dependency ag-hqplayer-connection - Which HQPlayer
 * @dependency ag-upnp-renderer-card, ag-cast-renderer-card, ag-airplay-renderer-card - The speakers
 * @dependency ag-pro-lock-card - A Pro section on a Starter box
 * @dependency css/components/library-manage.css
 */
import { LitElement, html, nothing } from 'lit';
import { proState } from '../../license-tiers.js';
import { LicenseController } from '../../core/LicenseController.js';
import { scrollParent } from '../../core/keep-in-view.js';
import { SOURCE_ICONS } from '../library-constants.js';
import { reloadCards } from '../utils-lit.js';
import '../molecules/ag-library-browser-topbar.js';
import '../molecules/ag-pro-lock-card.js';
import '../molecules/ag-qobuz-connection.js';
import '../molecules/ag-tidal-connection.js';
import '../molecules/ag-highresaudio-connection.js';
import '../molecules/ag-upnp-servers-card.js';
import '../molecules/ag-hqplayer-connection.js';
import '../molecules/ag-upnp-renderer-card.js';
import '../molecules/ag-cast-renderer-card.js';
import '../molecules/ag-airplay-renderer-card.js';

export class AgLibraryManage extends LitElement {

    /**
     * How long, at most, the section asked for is kept under the top bar while the cards
     * above it are still filling in. Each reads its own state on opening, and a section
     * placed before they answer was pushed down by them.
     * @type {number}
     */
    static SETTLE_MS = 2000;

    /**
     * The cards Manage holds that read their state from the core: each has `reload()`,
     * which Manage calls when it comes back on screen. A padlock card reads nothing.
     * @type {string}
     */
    static CARDS = 'ag-qobuz-connection, ag-tidal-connection, ag-highresaudio-connection, '
        + 'ag-upnp-servers-card, ag-hqplayer-connection, '
        + 'ag-upnp-renderer-card, ag-cast-renderer-card, ag-airplay-renderer-card';

    static properties = {
        section:  { type: String },
        visible:  { type: Boolean },
        _license: { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.section = '';
        this.visible = false;
        /** Keeps `_license`: the accounts, the media servers and HQPlayer are Pro. */
        this._licenseCtl = new LicenseController(this);
        /** Ends the placing under way (_place), if any. */
        this._settle = null;
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._stopPlacing();
    }

    /**
     * On screen: place the section asked for each time Manage comes on screen, and again
     * when another is asked for; have the cards read their state again each time it comes
     * back — not the first time, when mounting them has just read it. Off screen: stop
     * placing, the page now shows another view.
     * @param {Map<string, unknown>} changed - Lit's changed-properties map.
     */
    updated(changed) {
        if (!this.visible) {
            if (changed.has('visible')) this._stopPlacing();
            return;
        }
        if (changed.has('visible') && changed.get('visible') === false) this._reloadCards();
        if (changed.has('section') || changed.has('visible')) this._place();
    }

    /** End the placing under way (_place), if any. */
    _stopPlacing() {
        this._settle?.abort();
        this._settle = null;
    }

    /**
     * Have every card read its state again, as mounting it did: Manage stays mounted off
     * screen, and meanwhile an account may have been signed out from another device, or a
     * speaker forgotten from another phone. A sign-in under way stays under way. A card
     * that finds a change tells whom it tells of its own (see each card's reload()).
     */
    _reloadCards() {
        reloadCards(this, AgLibraryManage.CARDS);
    }

    /**
     * Bring the section asked for under the top bar, and keep it there while the cards
     * above it fill in — until the reader scrolls or touches the page, or SETTLE_MS has
     * passed: from then on the page is theirs. Followed by the size of the screen, not by
     * polling: a ResizeObserver tells when a card above has grown.
     */
    _place() {
        this._settle?.abort();
        const settle = new AbortController();
        this._settle = settle;
        const stop = () => settle.abort();
        for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
            window.addEventListener(type, stop, { signal: settle.signal, capture: true, passive: true });
        }
        const timer = setTimeout(stop, AgLibraryManage.SETTLE_MS);
        const observer = typeof ResizeObserver === 'function'
            ? new ResizeObserver(() => this._align())
            : null;
        observer?.observe(this);
        settle.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            observer?.disconnect();
        });
        this._align();
    }

    /**
     * Scroll the page so the section asked for starts under the library's top bar,
     * by its own `scroll-margin-top`; to the top of the screen when none is.
     *
     * By hand rather than `scrollIntoView`, for keep-in-view.js's reason: that one
     * scrolls every ancestor it can, `.main-content` included, sideways too. The bar is
     * sticky, so its bottom is where the page shows through: measured, not assumed — on
     * a wide screen it stands under the app's own top bar.
     */
    _align() {
        const scroller = scrollParent(this, 'y');
        if (!scroller) return;
        const target = this.section ? this.querySelector(`[data-manage="${this.section}"]`) : null;
        if (!target) {
            scroller.scrollTop = 0;
            return;
        }
        const bar = this.closest('.lib-view')?.querySelector('.lib-topbar');
        const top = (bar ?? scroller).getBoundingClientRect()[bar ? 'bottom' : 'top'];
        const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
        scroller.scrollTop += target.getBoundingClientRect().top - top - margin;
    }

    /** The back arrow: the page returns to the tab Manage was opened from. */
    _back() {
        this.dispatchEvent(new CustomEvent('lib-manage-back', { bubbles: true }));
    }

    /**
     * The streaming accounts: their connection cards with Pro, their padlocks on Starter.
     * @param {string} pro - proState of the licence.
     * @returns {import('lit').TemplateResult}
     */
    _renderAccounts(pro) {
        return html`
            <section class="lib-manage-section" data-manage="accounts">
                <span class="lib-src-lbl">Streaming accounts</span>
                ${pro === 'locked' ? html`
                    <ag-pro-lock-card name="Qobuz" description="Hi-Res streaming"
                        .icon=${SOURCE_ICONS.src_qobuz}></ag-pro-lock-card>
                    <ag-pro-lock-card name="Tidal" description="Hi-Res streaming"
                        .icon=${SOURCE_ICONS.src_tidal}></ag-pro-lock-card>
                    <ag-pro-lock-card name="HIGHRESAUDIO" description="Hi-Res streaming"
                        .icon=${SOURCE_ICONS.src_highresaudio}></ag-pro-lock-card>
                ` : html`
                    <div data-manage="src_qobuz"><ag-qobuz-connection></ag-qobuz-connection></div>
                    <div data-manage="src_tidal"><ag-tidal-connection></ag-tidal-connection></div>
                    <div data-manage="src_highresaudio"><ag-highresaudio-connection></ag-highresaudio-connection></div>
                `}
            </section>
        `;
    }

    /**
     * The media servers the box knows, and their search; their padlock on Starter.
     * @param {string} pro - proState of the licence.
     * @returns {import('lit').TemplateResult}
     */
    _renderServers(pro) {
        return html`
            <section class="lib-manage-section" data-manage="upnp">
                <span class="lib-src-lbl">UPnP servers</span>
                ${pro === 'locked'
                    ? html`<ag-pro-lock-card name="UPnP media servers"
                        description="MinimServer and the other servers of your network"
                        .icon=${'./pics/minimserver.webp'}></ag-pro-lock-card>`
                    : html`<ag-upnp-servers-card></ag-upnp-servers-card>`}
            </section>
        `;
    }

    /**
     * Which HQPlayer; its padlock on Starter.
     * @param {string} pro - proState of the licence.
     * @returns {import('lit').TemplateResult}
     */
    _renderHqplayer(pro) {
        return html`
            <section class="lib-manage-section" data-manage="hqplayer">
                <span class="lib-src-lbl">HQPlayer</span>
                ${pro === 'locked'
                    ? html`<ag-pro-lock-card name="HQPlayer" description="Upsampling, filters and DSD conversion"
                        .icon=${'./pics/hqplayer.webp'}></ag-pro-lock-card>`
                    : html`<ag-hqplayer-connection></ag-hqplayer-connection>`}
            </section>
        `;
    }

    /**
     * The network speakers the box knows, and their searches. Not Pro.
     * @returns {import('lit').TemplateResult}
     */
    _renderSpeakers() {
        return html`
            <section class="lib-manage-section" data-manage="speakers">
                <span class="lib-src-lbl">Network speakers</span>
                <ag-upnp-renderer-card mode="manage"></ag-upnp-renderer-card>
                <ag-cast-renderer-card mode="manage"></ag-cast-renderer-card>
                <ag-airplay-renderer-card mode="manage"></ag-airplay-renderer-card>
            </section>
        `;
    }

    render() {
        const pro = proState(this._license);
        return html`
            <ag-library-browser-topbar heading="Manage" no-refresh
                @browser-back=${this._back}></ag-library-browser-topbar>
            <div class="lib-src-list">
                ${pro === 'unknown' ? nothing : html`
                    ${this._renderAccounts(pro)}
                    ${this._renderServers(pro)}
                    ${this._renderHqplayer(pro)}
                `}
                ${this._renderSpeakers()}
                <div style="height:12px"></div>
            </div>
        `;
    }
}

customElements.define('ag-library-manage', AgLibraryManage);
