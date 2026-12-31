import { LitElement, html } from 'lit';
import { validationField } from '../../net-errors.js';
import {
    apiGet,
    apiPost,
    apiCall,
    apiCallWithRetry,
    showToast,
    showConfirm,
    AppState,
    EventEmitter,
    addToHistory,
    handleError,
    getUserFriendlyError,
} from '../../common.js';
import { FetchController } from '../../core/FetchController.js';
import { servicesHere } from '../../core/services-here.js';
import { sameSettings } from '../../core/systemd-settings.js';
import { ContextConsumer } from '@lit/context';
import { appContext } from '../../core/app-context.js';
import './ag-card-grid.js';
import '../molecules/ag-systemd-card.js';
import '../molecules/ag-validation-results.js';

/**
 * @module AgSystemdPage
 * @description Page component for tuning SystemD unit properties via overrides.
 * 
 * @element ag-systemd-page
 * 
 * @property {Array} services - List of available systemd services
 * @property {boolean} loading - Data loading state
 * @property {string} error - Loading error message
 * 
 * @dependency ag-card-grid
 * @dependency ag-systemd-card
 * @dependency ag-systemd-override-editor (via ID)
 */
export class AgSystemdPage extends LitElement {
    static properties = {
        services: { type: Array }
    };

    constructor() {
        super();
        this.services = [];
        /** The tab last heard of: the page is told again on a change of theme or connection. */
        this._tab = null;
        /** The id of the service being read for its window, null when none is. */
        this._reading = null;
        /** The notice of a save that was not made: it leaves when the save is sent again. */
        this._notSaved = null;
        this._bindAppVisible = this._handleAppVisible.bind(this);

        this.servicesFetch = new FetchController(this, {
            autoFetch: false,
            fetchFn: async () => {
                const config = await apiGet('/profiles/configuration');

                const servicesList = [];
                // Not a card for software this box cannot run (services-here.js).
                for (const [serviceId, serviceConfig] of servicesHere(config)) {
                    try {
                        servicesList.push(await this._readService({
                            id: serviceId,
                            name: serviceConfig.label,
                            systemd_unit: serviceConfig.systemd_unit,
                            critical: serviceConfig.critical,
                        }));
                    } catch (error) {
                        console.error(`Failed to load properties for ${serviceId}:`, error);
                    }
                }
                return servicesList;
            },
            onSuccess: (data) => {
                this.services = data;
            }
        });

        // Subscribe to Global App Context for Tab Changes
        new ContextConsumer(this, {
            context: appContext,
            subscribe: true,
            callback: (state) => {
                if (state && state.currentTab) {
                    this._handleTabChanged({ active: state.currentTab });
                }
            }
        });
    }

    createRenderRoot() {
        return this; // Light DOM
    }

    connectedCallback() {
        super.connectedCallback();
        EventEmitter.on('app-visible', this._bindAppVisible);

        // The context tells which tab is shown and starts the reading (_handleTabChanged):
        // an app opened on this tab read every service twice.
        if (this._tab === null && (AppState.currentTab === 'systemd' || window.location.hash === '#systemd')) {
            this.updateComplete.then(() => this._loadServices());
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        EventEmitter.off('app-visible', this._bindAppVisible);
    }

    /**
     * Read the settings again each time the tab is shown.
     * @param {{active: string}} data - The tab now shown, the same one on other changes.
     */
    _handleTabChanged({ active }) {
        if (active === this._tab) return;
        this._tab = active;
        this._reading = null;   // no window opening over another tab
        if (active === 'systemd') this._readAgain();
    }

    /**
     * Read the settings again when the app comes back on screen, on this tab.
     * @param {string} currentTab
     */
    _handleAppVisible(currentTab) {
        if (currentTab === 'systemd') this._readAgain();
    }

    _loadServices() {
        return this.servicesFetch.fetch();
    }

    /**
     * Read a service's settings as the box has them now.
     *
     * @param {{id: string, name: string, systemd_unit: string, critical: boolean}} service
     * @returns {Promise<Object>} The service, as its card and the editor take it.
     */
    async _readService({ id, name, systemd_unit, critical }) {
        const props = await apiGet(`/services/${systemd_unit}/properties`);
        return {
            id,
            name,
            systemd_unit,
            critical,
            properties: props.properties,
            has_override: props.has_override,
            override_path: props.override_path,
            has_backup: props.has_backup,
            backup_path: props.backup_path,
            is_installed: props.is_installed !== false,
            // The priority the program gives its own sound threads (40 for MPD), null for
            // the others: the editor keeps the service below it.
            own_sound_rt_priority: props.own_sound_rt_priority ?? null,
        };
    }

    /**
     * Read the listed services again: another device may have changed their settings since.
     *
     * The cards stay as they are until every service is read, and if one cannot be: no
     * flash, and no page emptied by a phone whose Wi-Fi is not back yet.
     *
     * @returns {Promise<void>}
     */
    async _readAgain() {
        const listed = this.services;
        // The grid shows an error in the place of the cards, until a full reading goes through.
        if (!listed.length || this.servicesFetch.error) return this._loadServices();
        try {
            const read = [];
            for (const service of listed) read.push(await this._readService(service));
            // A save, or a window opened meanwhile, has read them later than this.
            if (this.services === listed) this.services = read;
        } catch (error) {
            console.warn('[Systemd] The settings could not be read again:', error);
        }
    }

    /**
     * Put a service just read in the place of its card.
     * @param {Object} service - As _readService gives it.
     */
    _updateCard(service) {
        this.services = this.services.map(s => (s.id === service.id ? service : s));
    }

    /**
     * Open the editor on the settings in place now, not on those the page read earlier: the
     * editor sends every field, so a page left open put back what another device had changed.
     * @param {CustomEvent<{serviceId: string}>} e
     */
    async _handleEditService(e) {
        const { serviceId } = e.detail;
        const listed = this.services.find(s => s.id === serviceId);
        const editor = document.getElementById('agSystemdOverrideEditor');
        if (!listed || !editor || this._reading === serviceId) return;

        this._reading = serviceId;
        let service = null;
        try {
            service = await this._readService(listed);
        } catch (error) {
            if (this._reading === serviceId) handleError(error, 'Settings not read');
        }
        // Another card was asked for, or the tab left, meanwhile.
        if (this._reading !== serviceId) return;
        this._reading = null;
        if (!service) return;
        this._updateCard(service);

        // Clean up previous event listener if it exists
        if (editor._saveHandler) {
            editor.removeEventListener('save', editor._saveHandler);
        }

        const saveHandler = async (ev) => {
            const success = await this._saveProperties(ev.detail.service, ev.detail.properties, ev.detail.apply_immediately);
            if (success) {
                editor.close();
            }
        };

        // For as long as the window is open: a refused save is corrected and sent again
        // from it. Heard once only, the second one did nothing, without a word.
        editor._saveHandler = saveHandler;
        editor.addEventListener('save', saveHandler);
        editor.open(service);
    }

    /**
     * Save a service's settings: checked by the core, then written — unless they changed
     * elsewhere since the window opened.
     *
     * @param {Object} service - The service, with the settings the window opened on.
     * @param {Object} properties - Every field of the form.
     * @param {boolean} apply_immediately - Restart the service on them now.
     * @returns {Promise<boolean>} True once they are written.
     */
    async _saveProperties(service, properties, apply_immediately) {
        if (!service || !properties) return false;

        const editor = document.getElementById('agSystemdOverrideEditor');
        if (editor) editor.isSaving = true;
        this._notSaved?.close();
        this._notSaved = null;

        // What the save comes to takes this notice's place: one toast for one save. A
        // dialog that answers instead — values refused, warnings to accept — closes it.
        const checking = showToast('info', 'Checking the settings', `Before they are applied to ${service.name}…`, 0);
        try {

            let validation;
            try {
                validation = await apiPost(`/services/${service.systemd_unit}/properties/validate`, properties);
            } catch (validationError) {
                // A Lit template: the markup is ours, and Lit renders the field names and
                // the core's messages as text.
                let errorContent;
                if (validationError.status === 422 && validationError.validationErrors) {
                    errorContent = html`<div class="validation-section validation-errors"><h4 class="validation-section-title">❌ Invalid Input Values</h4><ul class="validation-list">${
                        validationError.validationErrors.map(err => {
                            const fieldName = validationField(err).replace('properties.', '').replace(/_/g, ' ').toUpperCase();
                            return html`<li class="validation-error"><strong>${fieldName}:</strong> ${err.msg || 'Invalid value'}</li>`;
                        })
                    }</ul></div>`;
                } else {
                    const errorMsg = validationError.detail || validationError.message || 'Unknown validation error';
                    errorContent = html`<div class="validation-section validation-errors"><h4 class="validation-section-title">❌ Validation Failed</h4><p class="validation-error"><strong>${errorMsg}</strong></p></div>`;
                }

                checking.close();
                if (showConfirm) showConfirm('❌ Validation Error', html`<div class="validation-results">${errorContent}</div>`, { isInfo: true });
                return false;
            }

            if (!validation.valid) {
                const content = html`<ag-validation-results .result=${validation}></ag-validation-results>`;
                checking.close();
                if (showConfirm) showConfirm('Invalid Configuration', content, { isInfo: true });
                return false;
            }

            if (validation.warnings && validation.warnings.length > 0) {
                checking.close();
                const content = html`<ag-validation-results .result=${validation}></ag-validation-results><p><strong>Continue with these warnings?</strong></p>`;
                const confirmed = await showConfirm('Validation Warnings', content, 'Apply anyway', 'Cancel');
                if (!confirmed) return false;
            }

            // Read last, right before the write: the save carries every field, and would put
            // back the ones changed elsewhere since the window opened.
            const inPlace = await this._readService(service);
            if (!sameSettings(service.properties, inPlace.properties)) {
                this._updateCard(inPlace);
                editor?.drawOver(inPlace);
                const notice = checking.update('warning', 'Settings not applied',
                    `The settings of ${service.name} changed elsewhere while this window was open. It now shows the new ones, with your changes kept: check, then save again.`);
                this._notSaved = notice;
                // It speaks of the window, and leaves with it.
                editor?.addEventListener('editor-closed', () => notice.close(), { once: true });
                return false;
            }

            // Apply properties
            const result = await apiPost(`/services/${service.systemd_unit}/properties`, {
                properties: properties,
                apply_immediately: apply_immediately,
                skip_validation: true
            });

            checking.update('success', 'Settings applied', result.message || `${service.name} runs with its new settings.`);
            if (addToHistory) addToHistory('systemd', `Updated: ${service.name}`, true);

            await this._loadServices();
            return true;
        } catch (error) {
            console.error('Failed to apply properties:', error);
            this._notSaved = checking.update('error', 'Settings not applied', getUserFriendlyError(error));
            // A refused save may have been applied and undone meanwhile: the core puts
            // the previous settings back when the service does not start on the new
            // ones, so the listed settings are read again.
            await this._loadServices();
            // And it keeps them when the service did not start before either: the window
            // starts from what is in place, or the next save would take the user's own
            // settings for a change made elsewhere.
            const inPlace = this.services.find(s => s.id === service.id);
            if (inPlace && !sameSettings(service.properties, inPlace.properties)) editor?.drawOver(inPlace);
            return false;
        } finally {
            if (editor) editor.isSaving = false;
        }
    }

    async _handleRemoveOverride(e) {
        const serviceId = e.detail.serviceId;
        const service = this.services.find(s => s.id === serviceId);
        if (!service) return;

        const confirmed = await showConfirm('Remove Override', html`Restore default settings for "<strong>${service.name}</strong>"? If it is running, it is restarted.`, { destructive: true });
        if (!confirmed) return;

        try {
            // The core says whether the service was restarted on its own settings.
            const result = await apiCall(`/services/${service.systemd_unit}/properties/override`, { method: 'DELETE' });
            if (showToast) showToast('success', 'Default settings restored', result?.message || `${service.name} is back on its default settings.`);
            if (addToHistory) addToHistory('systemd', `Removed override: ${service.name}`, true);
            await this._loadServices();
        } catch (error) {
            handleError(error, 'Failed to remove override');
        }
    }

    async _handleRestoreBackup(e) {
        const serviceId = e.detail.serviceId;
        const service = this.services.find(s => s.id === serviceId);
        if (!service) return;

        const confirmed = await showConfirm('Restore Backup', html`Restore previous configuration for "<strong>${service.name}</strong>"? If it is running, it is restarted.`,
            // Destructive: the backup replaces the current override, then is deleted —
            // the settings in place are gone (core services/service.py, restore_service_backup).
            { destructive: true });
        if (!confirmed) return;

        try {
            // The core says whether the service was restarted on the restored settings.
            const result = await apiCallWithRetry(`/services/${service.systemd_unit}/properties/restore`, { method: 'POST' });
            if (showToast) showToast('success', 'Previous settings restored', result?.message || `${service.name} is back on its previous settings.`);
            if (addToHistory) addToHistory('systemd', `Restored backup: ${service.name}`, true);
            await this._loadServices();
        } catch (error) {
            handleError(error, 'Failed to restore backup');
        }
    }

    render() {
        return html`
            <div class="systemd-zone tab-zone">
                <div class="tab-title-container">
                    <h2>SYSTEMD CONFIGURATION</h2>
                </div>
                
                <ag-card-grid 
                    id="systemdGrid" 
                    class="systemd-grid" 
                    grid-class="systemd-grid-container"
                    skeleton-class="systemd-tile" 
                    empty-message="No services available"
                    .items=${this.services}
                    ?loading=${this.servicesFetch.loading}
                    error=${this.servicesFetch.error || ''}
                    .renderItem=${(service, index) => html`
                        <ag-systemd-card
                            .service=${service}
                            .delayIndex=${index}>
                        </ag-systemd-card>
                    `}
                    @edit-service=${this._handleEditService}
                    @remove-override=${this._handleRemoveOverride}
                    @restore-backup=${this._handleRestoreBackup}>
                </ag-card-grid>
            </div>
        `;
    }
}

customElements.define('ag-systemd-page', AgSystemdPage);
