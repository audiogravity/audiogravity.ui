/**
 * @module AgHighresaudioConnection
 * @description HIGHRESAUDIO (HRA) connection card molecule for the Library's Manage screen.
 * Unlike Qobuz (OAuth popup) or Tidal (device paste), HRA authenticates with a
 * plain email + password form (official API). Shows connection state and handles
 * login / logout.
 *
 * Self-contained: fetches its own state from the /highresaudio/* endpoints.
 * The parent organism only needs to render `<ag-highresaudio-connection>`.
 *
 * @element ag-highresaudio-connection
 *
 * @fires sources-changed - Bubbles when the HRA connection is created or removed.
 *
 *
 * @dependency css/components/library-sources.css (lib-qb-* and lib-hra-* classes)
 */

import { LitElement, html } from 'lit';
import { apiGet, apiPost, apiDelete } from '../../api.js';
import { loadConnection } from '../utils-lit.js';
import { rememberHraConnection, forgetHraAccount, hasSubscription } from '../../library-store.js';
import { reloadAccount } from './account-reload.js';
import { SOURCE_ICONS, SOURCE_LABELS } from '../library-constants.js';
import '../atoms/ag-status-indicator.js';

export class AgHighresaudioConnection extends LitElement {

    static properties = {
        _connection: { state: true },
        _loading:    { state: true },
        _connecting: { state: true },
        _error:      { state: true },
    };

    constructor() {
        super();
        this._connection = null;
        this._loading    = true;
        this._connecting = false;
        this._error      = '';
    }

    /** @override Light DOM — inherits global CSS. */
    createRenderRoot() { return this; }

    connectedCallback() {
        super.connectedCallback();
        this._loadConnection();
    }

    // ── Data fetching ──────────────────────────────────────────────────────

    /**
     * Fetch current connection state.
     * @param {{quiet?: boolean}} [options] - See {@link loadConnection}.
     */
    async _loadConnection(options) {
        await loadConnection(this, () => apiGet('/highresaudio/connection'), 'highresaudio',
            options);
    }

    /**
     * Log in with email + password.
     * @param {Event} e - The submit event from the login form.
     */
    async _connect(e) {
        e?.preventDefault();
        const form = this.querySelector('#hra-login-form');
        const username = form?.username?.value?.trim();
        const password = form?.password?.value ?? '';
        if (!username || !password) {
            this._error = 'Enter your HRA email and password.';
            return;
        }
        this._connecting = true;
        this._error = '';
        try {
            const conn = await apiPost('/highresaudio/connection', { username, password });
            this._connection = conn;
            this._connecting = false;
            if (conn?.connected) {
                // The store caches what this account may do; a new account must not
                // inherit the answer of the previous one. The POST's own body IS the
                // fresh answer, so it seeds the cache instead of being thrown away.
                rememberHraConnection(conn);
                this.dispatchEvent(new CustomEvent('sources-changed', { bubbles: true }));
            }
        } catch (err) {
            this._connecting = false;
            this._error = err?.message || 'Login failed. Check your credentials.';
        }
    }

    /** Disconnect from HRA. */
    async _disconnect() {
        try {
            await apiDelete('/highresaudio/connection');
        } catch (e) {
            console.warn('[highresaudio] Disconnect failed:', e.message);
        }
        this._connection = null;
        this._connecting = false;
        this._error = '';
        forgetHraAccount();
        this.dispatchEvent(new CustomEvent('sources-changed', { bubbles: true }));
        await this._loadConnection();
    }

    /**
     * Read the connection again, the card kept on screen meanwhile: Manage, shown
     * again, asks it of every card — an account may have been signed in or out from
     * another device; the page is told when it was (account-reload.js). What was typed
     * in the form stays.
     *
     * The store of what the account may do is told first, as after a sign-in or a
     * sign-out here: the browse reads it, and keeps an answer for an hour.
     * @returns {Promise<boolean>} Whether the account changed.
     */
    reload() {
        return reloadAccount(this, (conn) => {
            if (conn?.connected) rememberHraConnection(conn);
            else forgetHraAccount();
        });
    }

    // ── Render ─────────────────────────────────────────────────────────────

    render() {
        if (this._loading) {
            return html`<div class="lib-qb-card"><div class="lib-qb-card-hd">Loading…</div></div>`;
        }
        return this._connection?.connected ? this._renderConnected() : this._renderDisconnected();
    }

    /**
     * @private The line under the name, connected: who is signed in, and — when the
     * account holds no subscription — that it can play its purchases only. Said here,
     * next to the account, rather than discovered pill by pill in the browse.
     * @returns {string}
     */
    get _connectedDesc() {
        const c = this._connection;
        const who = c?.username || 'Signed in';
        return hasSubscription(c) ? who : `${who} · purchases only, no subscription`;
    }

    /** @private */
    _renderConnected() {
        const desc = this._connectedDesc;
        return html`
            <div class="lib-qb-card connected">
                <div class="lib-qb-card-hd">
                    <div class="lib-qb-ic">${SOURCE_ICONS.src_highresaudio}</div>
                    <div class="lib-qb-col">
                        <div class="lib-qb-name">${SOURCE_LABELS.src_highresaudio}</div>
                        <div class="lib-qb-desc">${desc}</div>
                    </div>
                    <ag-status-indicator state="up" label="Signed in"></ag-status-indicator>
                </div>
                <div class="lib-qb-actions">
                    <button class="action-btn compact secondary" @click=${this._disconnect}>
                        Disconnect
                    </button>
                </div>
            </div>
        `;
    }

    /** @private */
    _renderDisconnected() {
        return html`
            <div class="lib-qb-card">
                <div class="lib-qb-card-hd">
                    <div class="lib-qb-ic">${SOURCE_ICONS.src_highresaudio}</div>
                    <div class="lib-qb-col">
                        <div class="lib-qb-name">${SOURCE_LABELS.src_highresaudio}</div>
                        <div class="lib-qb-desc">Hi-Res streaming</div>
                    </div>
                </div>
                <form id="hra-login-form" class="lib-hra-form" @submit=${this._connect}>
                    <input
                        class="form-control form-control--raised"
                        name="username"
                        type="email"
                        autocomplete="username"
                        placeholder="Email"
                        ?disabled=${this._connecting}
                    />
                    <input
                        class="form-control form-control--raised"
                        name="password"
                        type="password"
                        autocomplete="current-password"
                        placeholder="Password"
                        ?disabled=${this._connecting}
                    />
                    <p class="lib-hra-note">
                        HRA allows a single active device — connecting here signs you
                        out of your other HRA players.
                    </p>
                    ${this._error ? html`<p class="lib-hra-err">${this._error}</p>` : ''}
                    <button class="action-btn compact" type="submit" ?disabled=${this._connecting}>
                        ${this._connecting ? 'Signing in…' : 'Sign in'}
                    </button>
                </form>
            </div>
        `;
    }
}

customElements.define('ag-highresaudio-connection', AgHighresaudioConnection);
