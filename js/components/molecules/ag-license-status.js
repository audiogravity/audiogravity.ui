/**
 * @module AgLicenseStatus
 * @description Molecule displaying the full license status panel with device ID and upload CTA.
 * Fetches GET /license/status on mount and exposes device_id for copy.
 * Provides .lic file upload to activate a lifetime license, deletion with password confirmation,
 * and the way back after it: the license tied to this box, asked of the license server.
 */

import { LitElement, html, nothing } from 'lit';
import { apiGet, apiCall, apiPost, apiUpload } from '../../api.js';
import { showPasswordConfirm, showToast, copyToClipboard, getUserFriendlyError } from '../../ui-helpers.js';
import '../atoms/ag-license-badge.js';
import { iconTrash, iconCreditCard, iconExternalLink, iconDownload, iconUpload, iconCopy, iconHistory } from '../../ag-icons.js';
import { fmtIsoDate, isPast, planLabel } from '../utils-lit.js';

/**
 * Statuses whose order id, activation date and plan are worth showing.
 *
 * An ended term keeps them: that is exactly when the customer needs his order id to renew,
 * and hiding the panel's contents the day a licence lapses reads as the licence having
 * vanished rather than run out. `version_expired` likewise — the core populates the same
 * fields for it, and the upgrade portal flow needs that order id.
 * A frozen array, not a frozen Set: `Object.freeze` does not stop `Set.prototype.add`.
 * @type {ReadonlyArray<string>}
 */
const LICENSED_OR_ENDED = Object.freeze(['lifetime', 'expired', 'version_expired']);

/**
 * License status panel molecule.
 * Shows badge, message, device ID (copyable), days remaining, upload, restore and delete actions.
 *
 * @element ag-license-status
 *
 * @example
 * <ag-license-status></ag-license-status>
 */
export class AgLicenseStatus extends LitElement {
    static properties = {
        _status:        { state: true },
        _loading:       { state: true },
        _error:         { state: true },
        _copied:        { state: true },
        _uploading:     { state: true },
        _restoring:     { state: true },
        _deleting:      { state: true },
        _onlineStatus:  { state: true },
        _paypalUrl:     { state: true },
        _price:         { state: true },
        _upgradePrice:  { state: true },
        _portalUrl:     { state: true },
        _contactEmail:  { state: true },
    };

    constructor() {
        super();
        this._status       = null;
        this._loading      = true;
        this._error        = null;
        this._copied       = false;
        this._uploading    = false;
        this._restoring    = false;
        this._deleting     = false;
        this._onlineStatus = null;
        this._paypalUrl    = '';
        this._price        = '';
        this._upgradePrice = '';
        this._portalUrl    = '';
        this._contactEmail = '';
        this._onLicenseChanged = () => { this._fetchStatus(); this._fetchOnlineStatus(); };
    }

    createRenderRoot() {
        return this;
    }

    async connectedCallback() {
        super.connectedCallback();
        await Promise.all([this._fetchStatus(), this._fetchPublicConfig()]);
        this._fetchOnlineStatus();
        window.addEventListener('ag:license-changed', this._onLicenseChanged);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener('ag:license-changed', this._onLicenseChanged);
    }

    /**
     * Fetch PayPal URL and license price from the license server (via backend proxy).
     * Keeps the values it already holds on failure.
     * @returns {Promise<void>}
     */
    async _fetchPublicConfig() {
        try {
            const data = await apiGet('/license/public-config');
            if (data?.paypal_url)    this._paypalUrl    = data.paypal_url;
            if (data?.license_price) this._price        = data.license_price;
            if (data?.upgrade_price) this._upgradePrice = data.upgrade_price;
            // Checked where it arrives, so that every link built from it is safe: an
            // attribute binding does not stop a javascript: URL from running on click.
            if (/^https?:\/\//i.test(data?.portal_url || '')) this._portalUrl = data.portal_url;
            if (data?.contact_email) this._contactEmail = data.contact_email;
        } catch {
            // Non-blocking — component renders without portal/contact info if unreachable
        }
    }

    /**
     * Fetch the online license status from the backend (cached remote check).
     * Silently ignored on failure or when the checker is unconfigured.
     * @returns {Promise<void>}
     */
    async _fetchOnlineStatus() {
        try {
            const data = await apiGet('/license/online-status');
            if (data?.status !== 'unconfigured') {
                this._onlineStatus = data;
            }
        } catch {
            // Non-blocking — online status is best-effort
        }
    }

    /**
     * Fetch the license status from the backend API.
     * @returns {Promise<void>}
     */
    async _fetchStatus() {
        this._loading = true;
        this._error   = null;
        try {
            this._status = await apiGet('/license/status');
        } catch (err) {
            this._error = getUserFriendlyError(err);
            showToast('error', 'License error', this._error);
        } finally {
            this._loading = false;
        }
    }

    /**
     * Copy the device_id to the clipboard.
     * @returns {Promise<void>}
     */
    async _copyDeviceId() {
        if (!this._status?.device_id) return;
        try {
            await copyToClipboard(this._status.device_id);
            this._copied = true;
            setTimeout(() => { this._copied = false; }, 2000);
        } catch {
            showToast('error', 'Copy failed', 'Could not access clipboard.');
        }
    }

    /** Build a PayPal payment URL from the base URL and a price string. */
    _buildPaypalUrl(price) {
        if (!this._paypalUrl || !price) return null;
        const amount = parseFloat(price);
        return isNaN(amount)
            ? this._paypalUrl
            : `${this._paypalUrl.replace(/\/$/, '')}/${amount}EUR`;
    }

    /** Format a price string for display (e.g. "29" → "€29"). */
    _formatPrice(price) {
        const amount = parseFloat(price);
        return isNaN(amount) ? price : `€${amount}`;
    }

    get _paypalPaymentUrl() { return this._buildPaypalUrl(this._price); }
    get _paypalUpgradeUrl()  { return this._buildPaypalUrl(this._upgradePrice); }
    get _priceDisplay()      { return this._formatPrice(this._price); }
    get _upgradePriceDisplay() { return this._formatPrice(this._upgradePrice); }

    /**
     * Open the PayPal payment page directly.
     * @returns {void}
     */
    _handlePayPal() {
        window.open(this._paypalPaymentUrl, '_blank', 'noopener,noreferrer');
    }

    /** Trigger the hidden file input. */
    _triggerFileInput() {
        this.querySelector('#lic-file-input')?.click();
    }

    /**
     * Upload the selected .lic file to POST /license/upload.
     * @param {Event} e
     * @returns {Promise<void>}
     */
    async _handleFileSelected(e) {
        const file = e.target.files?.[0];
        if (!file) return;

        this._uploading = true;
        try {
            // apiUpload, not a raw fetch: this was the one upload in the interface built on its
            // own fetch call, so it sat outside the boundary that tags a transport failure —
            // and an iPad in front of a switched-off box read WebKit's raw "Load failed" here,
            // the very sentence the sign-in fix had just retired.
            this._takeLicense(await apiUpload('/license/upload', file), 'License activated');
        } catch (err) {
            showToast('error', 'Activation failed', getUserFriendlyError(err));
        } finally {
            this._uploading = false;
            e.target.value = '';
        }
    }

    /**
     * Bring back the license tied to this box, with neither its key nor its file: the
     * license server knows it by the Device ID.
     * @returns {Promise<void>}
     */
    async _handleRestore() {
        this._restoring = true;
        try {
            this._takeLicense(await apiPost('/license/restore'), 'License restored');
        } catch (err) {
            // The core words each refusal for the reader. getUserFriendlyError answers every
            // 403 and 404 with one line, which would hide the two that matter here: a license
            // that has ended, and no license tied to this box.
            showToast('error', 'License not restored', err?.detail || getUserFriendlyError(err));
        } finally {
            this._restoring = false;
        }
    }

    /**
     * Show the license the core has just installed, and say until when it runs.
     * @param {Object} status - The license status the core answered with.
     * @param {string} title - Heading of the toast.
     * @returns {void}
     */
    _takeLicense(status, title) {
        this._status = status;
        // What is locked changes with it: the tab bar reads the licence again, and with
        // it every padlock — as after an activation or a removal.
        window.dispatchEvent(new CustomEvent('ag:license-changed'));
        // Wording follows what was actually installed. Hardcoded "lifetime", it told a
        // customer renewing a one-year licence that he had just bought a perpetual one.
        const ends = status?.expires_at;
        showToast('success', title,
            ends ? `Your license is active until ${fmtIsoDate(ends)}.`
                 : 'Your lifetime license is now active.');
    }

    /**
     * What deleting the license does, for the window that asks for the password.
     *
     * It frees nothing: the license server keeps the key tied to this box, and only support
     * moves it. The key is named because this is the last place that shows it — once the
     * license is gone, the panel no longer does.
     * @returns {import('lit').TemplateResult}
     */
    _deleteMessage() {
        const { status, order_id } = this._status || {};
        const id = html`<code style="white-space: nowrap;">${order_id}</code>`;
        // An ended license does not come back: what is left to say is what renewing it takes.
        const after = status === 'expired'
            ? html`You need its Order ID ${id} to renew it.`
            : html`Your key ${id} stays tied to this box unless support has moved or revoked it.
                To bring Pro back, click <strong>Restore license</strong> on this page or enter
                the key again. To use it on another machine, write to
                ${this._contactEmail || 'support'}.`;
        return html`
            This removes the license from this box, which goes back to your trial if it is still
            running, or to the Starter Edition.<br><br>${after}<br><br>Enter your password to confirm.`;
    }

    /**
     * Delete the active license after password confirmation.
     * The box goes back to its trial if that is still running, to the Starter Edition otherwise.
     * @returns {Promise<void>}
     */
    async _handleDeleteLicense() {
        const password = await showPasswordConfirm(
            'Delete License', this._deleteMessage(), { destructive: true });
        if (!password) return;

        this._deleting = true;
        try {
            this._status = await apiCall('/license/license', {
                method: 'DELETE',
                body: JSON.stringify({ password }),
            });
            window.dispatchEvent(new CustomEvent('ag:license-changed'));
            showToast('success', 'License removed', this._status?.status === 'trial'
                ? 'Your trial is running again.'
                : 'Audiogravity now runs in Starter Edition.');
        } catch (err) {
            showToast('error', 'License not removed', getUserFriendlyError(err));
        } finally {
            this._deleting = false;
        }
    }

    /**
     * Render the online verification badge (server-side revocation check).
     * @returns {TemplateResult|nothing}
     */
    _renderOnlineBadge() {
        const s = this._onlineStatus;
        if (!s) return nothing;

        const MAP = {
            valid:             { cls: 'success', label: 'Server: Active' },
            revoked:           { cls: 'error',   label: 'Server: Revoked' },
            expired:           { cls: 'warning', label: 'Server: Expired' },
            not_found:         { cls: 'error',   label: 'Server: Not found' },
            invalid_signature: { cls: 'error',   label: 'Server: Invalid' },
            invalid_json:      { cls: 'error',   label: 'Server: Invalid' },
            unreachable:       { cls: 'info',    label: 'Server: Offline' },
            no_license:        { cls: 'info',    label: 'Server: No license' },
            pending:           { cls: 'info',    label: 'Server: Checking…' },
        };
        const { cls, label } = MAP[s.status] ?? { cls: 'info', label: `Server: ${s.status}` };

        return html`<span class="badge ${cls}" style="font-size:var(--font-size-xs)">${label}</span>`;
    }

    _renderProgress() {
        if (this._status?.status !== 'trial') return nothing;
        const days  = this._status.days_remaining ?? 0;
        // Total comes from the core (built-in floor, or a longer server-signed override).
        // Fall back to 30 for an older core that does not report it.
        const total = this._status.trial_days_total ?? 30;
        const pct   = total > 0 ? Math.round((days / total) * 100) : 0;
        return html`
            <div class="license-trial-progress">
                <div class="license-trial-bar" style="width: ${pct}%"></div>
            </div>
            <p class="license-days">${days} of ${total} trial days left</p>
        `;
    }

    /**
     * The three steps to owning a licence, shown in the purchase panel. The price is a
     * parameter rather than a removal: the panel states it in the sentence right above
     * these steps, so repeating it there is noise — except on a starter box, whose
     * sentence is about the trial having ended and names no figure.
     * @param {boolean} [withPrice=true] - State the amount in the payment step.
     * @returns {import('lit').TemplateResult}
     */
    _renderAcquisitionSteps(withPrice = true) {
        return html`
            <ol style="margin:0;padding-left:1.4em;display:flex;flex-direction:column;gap:.4em">
                ${this._paypalPaymentUrl ? html`
                    <li>Click <strong>Pay with PayPal</strong>${withPrice && this._priceDisplay
                        ? html` — one-time payment of ${this._priceDisplay}` : ''}.</li>
                ` : ''}
                <li>You will receive your license key <strong>by email</strong> within seconds.</li>
                <li>Click <strong>License Key</strong>, enter your key and click <strong>Activate this machine</strong> — no restart required.</li>
            </ol>`;
    }

    /** Render a "Need help?" contact line, or nothing if no contact email is configured. */
    _renderContactHelp() {
        if (!this._contactEmail) return nothing;
        return html`
            <span style="color:var(--text-tertiary);font-size:var(--font-size-xs)">
                Need help? <a href="mailto:${this._contactEmail}" style="color:var(--text-secondary)">${this._contactEmail}</a>
            </span>`;
    }

    /**
     * Render in-tile actions: upload/delete buttons and the hidden file input.
     * @returns {TemplateResult}
     */
    _renderActions() {
        const { status } = this._status || {};

        if (status === 'lifetime') {
            return html`
                <div style="margin-top: var(--spacing-lg); display: flex; flex-direction: column; gap: var(--spacing-sm);">
                    <div>
                        <button class="btn-action warning compact"
                                ?disabled=${this._deleting}
                                @click=${this._handleDeleteLicense}>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconTrash}</svg>
                            ${this._deleting ? 'Deleting…' : 'Delete license'}
                        </button>
                    </div>
                </div>
            `;
        }

        if (status === 'expired') {
            return html`
                <div style="margin-top: var(--spacing-lg); display: flex; flex-direction: column; gap: var(--spacing-sm);">
                    <span style="color: var(--text-secondary); font-size: var(--font-size-sm);">
                        Your license ran to
                        ${fmtIsoDate(this._status?.expires_at) || 'its end date'}
                        and has ended. Audiogravi<sup>ty</sup> keeps running in Starter Edition —
                        renew to restore the Pro features.
                    </span>
                    <div style="display: flex; gap: var(--spacing-sm); flex-wrap: wrap; align-items: flex-start;">
                        ${this._paypalUrl ? html`
                        <button class="btn-action btn-action--ghost compact"
                                @click=${() => window.open(this._paypalUrl, '_blank', 'noopener,noreferrer')}>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconCreditCard}</svg>
                            Renew${this._priceDisplay ? ` — ${this._priceDisplay}` : ''}
                        </button>` : nothing}
                        ${this._portalUrl ? html`
                        <a class="btn-action btn-action--ghost compact"
                           href="${this._portalUrl}"
                           target="_blank"
                           rel="noopener noreferrer"
>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconExternalLink}</svg>
                            License portal
                        </a>` : nothing}
                        <button class="btn-action btn-action--ghost compact"
                                ?disabled=${this._uploading}
                                @click=${this._triggerFileInput}>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconUpload}</svg>
                            ${this._uploading ? 'Uploading…' : 'Upload new license'}
                        </button>
                        <div style="margin-left: auto;">
                            <button class="btn-action warning compact"
                                    ?disabled=${this._deleting}
                                    @click=${this._handleDeleteLicense}>
                                <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconTrash}</svg>
                                ${this._deleting ? 'Deleting…' : 'Delete license'}
                            </button>
                        </div>
                    </div>
                    <!-- The button above is inert without this: _triggerFileInput uses
                         ?.click(), so a missing input fails silently — and renewing is the
                         one action this branch exists to offer. -->
                    <input id="lic-file-input" type="file" accept=".lic"
                           style="display: none;"
                           @change=${this._handleFileSelected}>
                    ${this._renderContactHelp()}
                </div>
            `;
        }

        if (status === 'version_expired') {
            return html`
                <div style="margin-top: var(--spacing-lg); display: flex; flex-direction: column; gap: var(--spacing-sm);">
                    <span style="color: var(--text-secondary); font-size: var(--font-size-sm);">
                        Your license is for a previous major version and is not compatible with this release.
                        Upgrade at a preferential rate${this._upgradePriceDisplay ? ` (${this._upgradePriceDisplay})` : ''}.
                    </span>
                    <div style="display: flex; gap: var(--spacing-sm); flex-wrap: wrap; align-items: flex-start;">
                        ${this._paypalUpgradeUrl ? html`
                        <button class="btn-action btn-action--ghost compact"
                                @click=${() => window.open(this._paypalUpgradeUrl, '_blank', 'noopener,noreferrer')}>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconCreditCard}</svg>
                            Upgrade — ${this._upgradePriceDisplay || 'Pay with PayPal'}
                        </button>` : nothing}
                        <div style="margin-left: auto; display: flex; gap: var(--spacing-sm); flex-wrap: wrap;">
                            ${this._portalUrl ? html`
                            <a class="btn-action btn-action--ghost compact"
                               href="${this._portalUrl}#upgrade"
                               target="_blank"
                               rel="noopener noreferrer"
>
                                <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconExternalLink}</svg>
                                Upgrade portal
                            </a>` : nothing}
                            <button class="btn-action btn-action--ghost compact"
                                    ?disabled=${this._uploading}
                                    @click=${this._triggerFileInput}>
                                <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconUpload}</svg>
                                ${this._uploading ? 'Activating…' : 'Import .lic'}
                            </button>
                        </div>
                    </div>
                    <input id="lic-file-input" type="file" accept=".lic"
                           style="display: none;"
                           @change=${this._handleFileSelected}>
                    ${this._renderContactHelp()}
                </div>
            `;
        }

        return html`
            <div style="margin-top: var(--spacing-lg); display: flex; flex-direction: column; gap: var(--spacing-sm);">
                <span style="color: var(--text-secondary); font-size: var(--font-size-sm);">
                    ${status === 'starter'
                        // Not "to continue": the box carries on in the Starter Edition, for free.
                        ? 'Your trial has ended. A lifetime license brings the Pro features back.'
                        : this._priceDisplay
                            // The price arrives from the licence server, so it is empty until the
                            // first fetch lands — and stays empty if none is configured. Dropping
                            // the clause keeps a whole sentence; interpolating left "payment of ,".
                            ? `Lifetime license — one-time payment of ${this._priceDisplay}, no subscription.`
                            : 'Lifetime license — one-time payment, no subscription.'}
                </span>
                <div style="color: var(--text-secondary); font-size: var(--font-size-sm); margin: var(--spacing-xs) 0 0;">
                    <!-- The sentence above states the price for every status but starter,
                         whose wording is about the trial having ended — so there, and only
                         there, the steps carry it. -->
                    ${this._renderAcquisitionSteps(status === 'starter')}
                </div>
                <div style="display: flex; gap: var(--spacing-sm); flex-wrap: wrap; align-items: flex-start;">
                    ${this._paypalPaymentUrl ? html`
                    <button class="btn-action btn-action--ghost compact"
                            @click=${this._handlePayPal}>
                        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconCreditCard}</svg>
                        Pay with PayPal
                    </button>` : nothing}
                    <button class="btn-action btn-action--ghost compact"
                            ?disabled=${this._restoring}
                            @click=${this._handleRestore}>
                        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconHistory}</svg>
                        ${this._restoring ? 'Restoring…' : 'Restore license'}
                    </button>
                    <div style="margin-left: auto; display: flex; gap: var(--spacing-sm); flex-wrap: wrap;">
                        ${this._portalUrl ? html`
                        <a class="btn-action btn-action--ghost compact"
                           href="${this._portalUrl}"
                           target="_blank"
                           rel="noopener noreferrer"
>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconDownload}</svg>
                            Download .lic
                        </a>` : nothing}
                        <button class="btn-action btn-action--ghost compact"
                                ?disabled=${this._uploading}
                                @click=${this._triggerFileInput}>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconUpload}</svg>
                            ${this._uploading ? 'Activating…' : 'Import .lic'}
                        </button>
                    </div>
                    <input id="lic-file-input" type="file" accept=".lic"
                           style="display: none;"
                           @change=${this._handleFileSelected}>
                </div>
                ${this._renderContactHelp()}
            </div>
        `;
    }

    /** @private */
    _renderHeader() {
        return html`
            <div class="tab-title-container">
                <h2>LICENSE</h2>
                <button class="btn-action compact" style="margin-left:auto"
                        @click=${() => this.dispatchEvent(new CustomEvent('license-key-click', { bubbles: true }))}>
                    LICENSE KEY
                </button>
            </div>
        `;
    }

    render() {
        if (this._loading) {
            return html`
                ${this._renderHeader()}
                <div class="system-tile" style="margin-bottom: var(--spacing-xl); max-width: 100%;">
                    <p style="color: var(--text-secondary); margin: 0;">Loading license…</p>
                </div>
            `;
        }
        if (this._error) {
            return html`
                ${this._renderHeader()}
                <div class="system-tile" style="margin-bottom: var(--spacing-xl); max-width: 100%;">
                    <p style="color: var(--color-error-text); margin: 0;">${this._error}</p>
                </div>
            `;
        }

        const { status, device_id, message, order_id, plan, activated_at, expires_at } = this._status || {};
        const shortId = device_id
            ? `${device_id.slice(0, 10)}…${device_id.slice(-8)}`
            : '—';

        return html`
            ${this._renderHeader()}

            <div class="system-tile" style="margin-bottom: var(--spacing-xl); max-width: 100%;">
                <!-- flex-start, against .profile-info-row's space-between: this row holds
                     badges that belong together on the left, not a label/value pair. With
                     only two of them — a trial states its days in the bar below, so no
                     sentence follows — space-between threw one to each edge. -->
                <div class="profile-info-row"
                     style="margin-bottom: var(--spacing-md); justify-content: flex-start;">
                    <ag-license-badge
                        status="${status}"
                        days-remaining="${this._status?.days_remaining ?? ''}"
                        expires-at="${this._status?.expires_at ?? ''}"
                        pill>
                    </ag-license-badge>
                    ${this._renderOnlineBadge()}
                    ${status === 'trial' ? nothing : html`
                        <span style="color: var(--text-secondary); font-size: var(--font-size-sm);">${message}</span>`}
                </div>

                ${this._renderProgress()}

                <div class="profile-info-row" style="margin-top: var(--spacing-sm); align-items: center;">
                    <span class="info-label" style="flex-shrink: 0;">Device ID</span>
                    <span style="display: flex; align-items: center; gap: var(--spacing-sm);">
                        <code style="font-size: var(--font-size-xs);"
>${shortId}</code>
                        <button class="btn-action btn-action--ghost compact"
                                @click=${this._copyDeviceId}
>
                            <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconCopy}</svg>
                            ${this._copied ? 'Copied' : 'Copy'}
                        </button>
                    </span>
                </div>

                ${LICENSED_OR_ENDED.includes(status) && order_id ? html`
                    <div class="profile-info-row" style="margin-top: var(--spacing-xs); align-items: center;">
                        <span class="info-label" style="flex-shrink: 0;">Order ID</span>
                        <span style="display: flex; align-items: center; gap: var(--spacing-sm); margin-left: auto;">
                            <code style="font-size: var(--font-size-xs);">${order_id}</code>
                            <button class="btn-action btn-action--ghost compact"
                                    @click=${() => copyToClipboard(order_id)}
>
                                <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${iconCopy}</svg>
                                Copy
                            </button>
                        </span>
                    </div>
                ` : nothing}
                ${LICENSED_OR_ENDED.includes(status) && activated_at ? html`
                    <div class="profile-info-row" style="margin-top: var(--spacing-xs); align-items: center;">
                        <span class="info-label" style="flex-shrink: 0;">Activated</span>
                        <span style="font-size: var(--font-size-xs); color: var(--text-secondary); margin-left: auto;">
                            ${new Date(activated_at).toLocaleDateString()}
                        </span>
                    </div>
                ` : nothing}
                ${expires_at ? html`
                    <div class="profile-info-row" style="margin-top: var(--spacing-xs); align-items: center;">
                        <span class="info-label" style="flex-shrink: 0;">${isPast(expires_at) ? 'Ended' : 'Expires'}</span>
                        <span style="font-size: var(--font-size-xs); color: ${isPast(expires_at) ? 'var(--color-warning-text)' : 'var(--text-secondary)'}; margin-left: auto;">
                            ${fmtIsoDate(expires_at)}
                        </span>
                    </div>
                ` : nothing}
                ${LICENSED_OR_ENDED.includes(status) && plan ? html`
                    <div class="profile-info-row" style="margin-top: var(--spacing-xs); align-items: center;">
                        <span class="info-label" style="flex-shrink: 0;">Plan</span>
                        <span style="font-size: var(--font-size-xs); color: var(--text-secondary); margin-left: auto;">
                            ${planLabel(plan, expires_at, this._status?.version_scope ?? '1')}
                        </span>
                    </div>
                ` : nothing}

                ${this._renderActions()}
            </div>
        `;
    }
}

customElements.define('ag-license-status', AgLicenseStatus);
