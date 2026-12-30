/**
 * @module AgHqplayerMarker
 * @description HQPlayer's logo, shown while HQPlayer is the output: its "Use as output" is on,
 * for the box's own HQPlayer Embedded or for one on the network. In the top bar, which every
 * page shows, whatever plays and while nothing does: the next play goes there. A tap opens the
 * library's Outputs on HQPlayer's card, where that switch is.
 *
 * The core says it in the player's state (`hqplayer_output`), on the stream the mini-player
 * keeps open as long as the app runs: joined here, it asks the box nothing more. Nothing is
 * drawn unless the core says so: not before the first state, nor with a core that does not
 * know the field, nor on a box without Pro.
 *
 * @element ag-hqplayer-marker
 *
 * @fires lib-goto - On window, at a tap: detail { view: 'outputs', source_id, section }. The
 *   library opens there (ag-library-page, `_onLibGoto`).
 *
 * @dependency css/layout.css - .topbar-hqplayer, its size and its distance to the buttons.
 */
import { LitElement, html, nothing } from 'lit';
import { subscribePlayerState } from '../../library-store.js';
import { MPD_SOURCE_ID } from '../../player-utils.js';

export class AgHqplayerMarker extends LitElement {
    static properties = {
        _shown: { state: true },
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        /** Whether HQPlayer is the output, as the last player state said. */
        this._shown = false;
        this._unsubscribe = null;
    }

    connectedCallback() {
        super.connectedCallback();
        this._unsubscribe = subscribePlayerState((state) => this._onState(state));
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._unsubscribe?.();
        this._unsubscribe = null;
    }

    /**
     * Keep what a player state says of HQPlayer.
     *
     * @param {object|null} state - PlayerState from the stream.
     * @returns {void}
     */
    _onState(state) {
        this._shown = state?.hqplayer_output === true;
    }

    /**
     * Open the library's Outputs on HQPlayer's card, for AG's queue, which the box's player
     * stands for: that card stands among its outputs, whatever plays. Outputs left as they
     * were can be another source's, without it: Roon's zones, an input's connectors.
     *
     * @returns {void}
     */
    _openOutputs() {
        window.dispatchEvent(new CustomEvent('lib-goto', {
            detail: { view: 'outputs', source_id: MPD_SOURCE_ID, section: 'hqplayer' },
        }));
    }

    render() {
        return this._shown ? html`
            <button type="button" class="topbar-hqplayer plain-btn"
                aria-label="HQPlayer is the output, open Outputs" @click=${this._openOutputs}>
                <img src="./pics/hqplayer.webp" alt="" width="24" height="24" />
            </button>` : nothing;
    }
}

customElements.define('ag-hqplayer-marker', AgHqplayerMarker);
