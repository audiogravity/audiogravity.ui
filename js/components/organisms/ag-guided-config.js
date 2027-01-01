/**
 * @module AgGuidedConfig
 * @description Guided ("zero-conf") editor for a provisionable audio service,
 * shown as the default mode of ag-config-editor. Presents package-specific,
 * hardware-aware fields (audio output, DoP, the DAC's volume during DSD, music library)
 * driven by a per-service descriptor, and applies them as TARGETED patches (POST
 * /audio-stack/output, /audio-stack/dop, /audio-stack/dsd-full-volume, /audio-stack/library)
 * that preserve the rest of the config. Also offers a
 * "Reset to default" action that regenerates a minimal working config
 * (POST /audio-stack/provision, admin password required) — for the services
 * whose config Audiogravity generates only: HQPlayer Embedded's belongs to its
 * vendor, and only its output is set here.
 *
 * The descriptor (GUIDED_FIELDS) is intentionally data-driven so new fields can
 * be added per package without reworking the component.
 *
 * @element ag-guided-config
 * @prop {string} serviceId - Provisionable service id (mpd | airplay | upmpdcli | hqplayerd).
 * @prop {boolean} regenerable - Whether Audiogravity generates this service's config,
 *   which offers "Reset to default" (from /audio-stack/status; true when unknown).
 * @prop {Array} outputs - Detected output candidates (from /audio-stack/status).
 * @prop {Array} librarySources - Detected library sources.
 * @prop {Object} serviceOutput - The output the service plays on, or would while it is stopped
 *   (from /audio-stack/status); null when none is known.
 * @prop {string|null} serviceStatus - The service's systemd state, as its tile shows it
 *   (active, inactive, failed…); null when unknown.
 * @prop {string|null} serviceDevice - The device its configuration names, as its tile shows
 *   it; null when it names none.
 * @prop {boolean|null} serviceDop - Whether MPD sends DSD as DoP to the output it plays
 *   on, as MPD says it (from /audio-stack/status); null when it cannot say.
 * @prop {boolean|null} serviceDsdFullVolume - Whether the DAC MPD plays on has its own
 *   volume brought to full while it receives DSD (from /audio-stack/status); null when
 *   it cannot be read.
 * @prop {boolean|null} serviceVolumeOnDsd - Whether MPD's own volume acts on DSD: MPD turns
 *   DSD into PCM before its volume, as AG has it do on a box where no output takes DSD as
 *   it is (from /audio-stack/status); null when its configuration cannot be read. Said
 *   under DSD.
 * @fires guided-changed - Bubbles, after a successful apply or reset (parent refreshes).
 * @dependency js/api.js
 * @dependency js/output-switch.js
 * @dependency js/ui-helpers.js
 * @dependency js/components/utils-lit.js
 * @dependency js/components/molecules/ag-prov-output-picker.js
 * @dependency js/components/molecules/ag-prov-dop-switch.js
 * @dependency js/components/molecules/ag-prov-dsd-volume-switch.js
 * @dependency js/components/molecules/ag-prov-library-picker.js
 * @dependency css/audio-stack.css
 */
import { LitElement, html, nothing } from 'lit';
import { apiPost } from '../../api.js';
import { AIRPLAY_RESTARTS, confirmOutputSwitch, mayBePlaying } from '../../output-switch.js';
import { showToast, handleError, showConfirm, showPasswordConfirm } from '../../ui-helpers.js';
import { svgIcon } from '../utils-lit.js';
import { iconRefresh } from '../../ag-icons.js';
import '../molecules/ag-prov-output-picker.js';
import '../molecules/ag-prov-dop-switch.js';
import '../molecules/ag-prov-dsd-volume-switch.js';
import '../molecules/ag-prov-library-picker.js';
import '../molecules/ag-library-scan-indicator.js';
import { AgProvLibraryPicker } from '../molecules/ag-prov-library-picker.js';

/** Said under DSD when MPD turns DSD into PCM before its volume (serviceVolumeOnDsd) —
 * only what holds whoever set it: AG on a box where no output takes DSD as it is, or a
 * format written by hand in MPD's configuration. */
export const DSD_VOLUME_NOTE = 'The volume works on DSD too: MPD converts it to PCM before the volume.';

/**
 * What "Reset to default" cuts, by service: the one it resets is restarted. Nothing for the
 * UPnP bridge: the music it was sent is played by MPD, and goes on (upmpdcli 1.10.1 with
 * MPD 0.24.5, tried 2026-12-31).
 */
const RESET_CUTS = {
    mpd: 'It restarts MPD, which interrupts the music it plays.',
    airplay: `It ${AIRPLAY_RESTARTS}`,
};

/**
 * Guided fields per provisionable service. Data-driven so it can grow (a future
 * "name" field for airplay/upmpdcli lands here once a targeted patch exists).
 */
export const GUIDED_FIELDS = {
    // DoP is MPD's alone: AirPlay carries no DSD, and HQPlayer Embedded sets its DSD
    // in its own web page. The DAC's volume during DSD is a setting of the DAC MPD
    // plays on, which every player that sends it DSD follows: set here, beside DoP.
    mpd: ['output', 'dop', 'dsd_volume', 'library'],
    airplay: ['output'],
    upmpdcli: [],
    hqplayerd: ['output'],
};

export class AgGuidedConfig extends LitElement {
    static properties = {
        serviceId: { type: String },
        outputs: { type: Array },
        librarySources: { type: Array },
        serviceOutput: { type: Object },
        serviceStatus: { type: String },
        serviceDevice: { type: String },
        serviceDop: { type: Object },
        serviceDsdFullVolume: { type: Object },
        serviceVolumeOnDsd: { type: Object },
        regenerable: { type: Boolean },
        _selectedOutputId: { state: true },
        _dop: { state: true },
        _dsdVolume: { state: true },
        _libraryChoice: { state: true },
        _manualPath: { state: true },
        _busy: { state: true },
    };

    constructor() {
        super();
        this.serviceId = null;
        this.outputs = [];
        this.librarySources = [];
        this.serviceOutput = null;
        this.serviceStatus = null;
        this.serviceDevice = null;
        this.serviceDop = null;
        this.serviceDsdFullVolume = null;
        this.serviceVolumeOnDsd = null;
        // True unless the status says otherwise: a core that predates the field
        // generates every service it lists.
        this.regenerable = true;
        this._selectedOutputId = null;
        // The DoP switch as the user left it; null until flipped (serviceDop shows).
        this._dop = null;
        // The DAC volume switch as the user left it; null until flipped.
        this._dsdVolume = null;
        this._libraryChoice = null;
        this._manualPath = '';
        this._busy = false;
    }

    createRenderRoot() {
        return this; // Light DOM (global theme + audio-stack.css)
    }

    /** Fields configured for the current service. */
    get _fields() {
        return GUIDED_FIELDS[this.serviceId] || [];
    }

    /** Tick the output in use, and re-anchor the library selection when
     * the parent re-fetches the sources under us. */
    willUpdate(changed) {
        if (changed.has('outputs') || changed.has('serviceOutput')) this._followOutputInUse(changed);
        // librarySources is parent-owned; when it is re-fetched (e.g. after a
        // share is removed) a positional `src:<idx>` selection would silently
        // shift onto a different source. Re-anchor it by identity.
        if (changed.has('librarySources') && this._libraryChoice?.startsWith('src:')) {
            this._libraryChoice = AgProvLibraryPicker.reindexChoice(
                this._libraryChoice, changed.get('librarySources') || [], this.librarySources);
        }
    }

    /**
     * Keep the tick on the output in use, which another screen can change while this form is
     * open — left behind, it would send the music back there with the next change applied. An
     * output the user picked here stays ticked.
     *
     * @param {Map<string, any>} changed - What the update changes, with the values before it.
     * @returns {void}
     */
    _followOutputInUse(changed) {
        const before = (name) => (changed.has(name) ? changed.get(name) : this[name]);
        const ticked = this._selectedOutputId;
        if (ticked == null
            || ticked === this._initialOutputId(before('outputs') ?? [], before('serviceOutput') ?? null)) {
            this._tickOutput(this._initialOutputId());
        }
    }

    /**
     * Tick an output. The switches set by hand under it, not applied yet, were for the DAC
     * ticked until then.
     *
     * @param {string|null} hw - The `hw` of a detected output, null for none.
     * @returns {void}
     */
    _tickOutput(hw) {
        if (hw === this._selectedOutputId) return;
        this._selectedOutputId = hw;
        this._dop = null;
        this._dsdVolume = null;
    }

    /**
     * The output ticked while the user has picked none: the one in use. None while that one is
     * not detected — another would read as the one in use, and a reset would move the service
     * to it. The recommended one, else the first, only for a service whose output is not known.
     *
     * @param {Array} [outputs] - The detected outputs.
     * @param {Object|null} [used] - The output in use.
     * @returns {string|null} The `hw` of a detected output.
     */
    _initialOutputId(outputs = this.outputs, used = this.serviceOutput) {
        if (used) return outputs.find(o => this._isInUse(o, used))?.hw ?? null;
        return outputs.find(o => o.recommended)?.hw || outputs[0]?.hw || null;
    }

    /**
     * Whether a detected output is the one the service plays on. The device too: a card with
     * several outputs (HDMI's hw:0,3 beside the jack's hw:0,0) shares its usb_id and card_name.
     *
     * @param {Object} output - A detected output.
     * @param {Object|null} [used] - The output in use.
     * @returns {boolean}
     */
    _isInUse(output, used = this.serviceOutput) {
        return Boolean(used)
            && output.usb_id === used.usb_id
            && output.card_name === used.card_name
            && (output.device_id ?? 0) === (used.device_id ?? 0);
    }

    /** The name of the output in use while it is not detected, null otherwise: nothing is
     * ticked then, and why is said above the outputs. */
    get _outputAway() {
        const used = this.serviceOutput;
        if (!used || this.outputs.some(o => this._isInUse(o))) return null;
        return used.card_name ?? used.usb_id;
    }

    /** The DoP switch as shown: the user's flip, else what MPD applies. */
    get _dopValue() {
        return this._dop ?? this.serviceDop;
    }

    /** True when the user flipped the DoP switch away from what MPD applies — never while
     * another output is chosen: DoP is set on the output MPD plays on, one DAC's own. */
    get _dopChanged() {
        return !this._outputChanged && this._dop !== null && this._dop !== this.serviceDop;
    }

    /** The DAC volume switch as shown: the user's flip, else the DAC's setting. */
    get _dsdVolumeValue() {
        return this._dsdVolume ?? this.serviceDsdFullVolume;
    }

    /** True when the user flipped the DAC volume switch away from the DAC's setting —
     * never while another output is chosen: the setting is the DAC's MPD plays on. */
    get _dsdVolumeChanged() {
        return !this._outputChanged && this._dsdVolume !== null
            && this._dsdVolume !== this.serviceDsdFullVolume;
    }

    get _selectedOutput() {
        return this.outputs.find(o => o.hw === this._selectedOutputId) || null;
    }

    /** True when the selected output is not the one the service plays on. */
    get _outputChanged() {
        const o = this._selectedOutput;
        return Boolean(o) && !this._isInUse(o);
    }

    /** Whether a change could cut music (js/output-switch.js). */
    get _mayBePlaying() {
        return mayBePlaying(this.serviceId, this.serviceStatus, this.serviceDevice);
    }

    get _libraryPayload() {
        return AgProvLibraryPicker.payloadFor(this._libraryChoice, this._manualPath, this.librarySources);
    }

    /**
     * A share was just mounted from the embedded form: select it via the
     * manual-path choice. `librarySources` is parent-owned (a later parent
     * render would clobber a local append, stranding a `src:<idx>` choice on
     * the wrong entry) — the manual path lives in this component's own state
     * and resolves to the exact mountpoint whatever the array does.
     * @param {{mountpoint: string}} mount - The created mount (already live).
     */
    _onMountCreated(mount) {
        if (!mount?.mountpoint) return;
        this._libraryChoice = 'manual';
        this._manualPath = mount.mountpoint;
    }

    /**
     * A share was just removed from the embedded form: drop a manual selection
     * pointing at it. A card (`src:<idx>`) selection is re-anchored in
     * willUpdate once the owner (ag-config-page) reloads and re-passes the
     * detected sources.
     * @param {{mountpoint?: string}} detail - The removed mount's mountpoint.
     */
    _onMountRemoved({ mountpoint } = {}) {
        ({ choice: this._libraryChoice, manualPath: this._manualPath } =
            AgProvLibraryPicker.clearRemovedManual(this._libraryChoice, this._manualPath, mountpoint));
    }

    get _canApply() {
        if (this._busy) return false;
        const outChange = this._fields.includes('output') && this._outputChanged;
        const libChange = this._fields.includes('library') && !!this._libraryPayload;
        const dopChange = this._fields.includes('dop') && this._dopChanged;
        const volumeChange = this._fields.includes('dsd_volume') && this._dsdVolumeChanged;
        return outChange || libChange || dopChange || volumeChange;
    }

    /** Apply the changed fields as targeted patches (preserves the rest of the config). */
    async _apply() {
        if (!this._canApply) return;
        this._busy = true;
        try {
            if (this._fields.includes('output') && this._outputChanged) {
                const o = this._selectedOutput;
                if (this._mayBePlaying && !await confirmOutputSwitch(this.serviceId)) return;
                await apiPost('/audio-stack/output', {
                    service_id: this.serviceId,
                    card_name: o.card_name,
                    usb_id: o.usb_id ?? null,
                    device_id: o.device_id ?? 0,
                });
            }
            // Captured once: `_libraryPayload` is a getter over `_libraryChoice`,
            // which is reset to null a few lines below — reading it again after
            // that yields null, and every use of it here would throw.
            const libPayload = this._libraryPayload;
            const libraryChanged = this._fields.includes('library') && !!libPayload;
            // Detaching is the one library change that TAKES something away: it
            // removes the directive and restarts MPD, so a box with a working
            // collection loses it. The other choices point MPD somewhere else and
            // are recoverable by pointing it back; this one is confirmed.
            if (libraryChanged && libPayload.music_directory === '') {
                const ok = await showConfirm(
                    'Remove the music library?',
                    `${this.serviceId} will no longer index or play local files. `
                    + 'Streaming services, AirPlay and the UPnP bridge are unaffected, '
                    + 'and nothing on disk is deleted — you can point it back at a '
                    + 'library later.',
                    { okLabel: 'Remove', destructive: true },
                );
                if (!ok) return;
            }
            // After the output — DoP is set on the output MPD plays on, the one just
            // chosen — and before the library, whose change restarts MPD.
            if (this._fields.includes('dop') && this._dopChanged) {
                await apiPost('/audio-stack/dop', { dop: this._dop });
            }
            // Kept for the DAC MPD plays on: the output first, like DoP.
            if (this._fields.includes('dsd_volume') && this._dsdVolumeChanged) {
                await apiPost('/audio-stack/dsd-full-volume', { enabled: this._dsdVolume });
            }
            if (libraryChanged) {
                await apiPost('/audio-stack/library', libPayload);
            }
            showToast('success', 'Applied', `${this.serviceId} configuration updated.`);
            this._libraryChoice = null;
            this._manualPath = '';
            this._dop = null;
            this._dsdVolume = null;
            this._emitChanged();
            // A library change triggers an MPD rescan server-side — surface it.
            // Not when the library was removed: the core skips the rescan there
            // (there is nothing to walk), so the indicator would announce an
            // indexing run that never happens and poll for its status.
            const rescanned = libraryChanged && libPayload.music_directory !== '';
            if (rescanned && typeof this.querySelector === 'function') {
                this.querySelector('ag-library-scan-indicator')?.start();
            }
        } catch (e) {
            handleError(e, `Failed to update ${this.serviceId}`);
        } finally {
            this._busy = false;
        }
    }

    /** Regenerate a minimal working config for this service (full overwrite + password). */
    async _reset() {
        const o = this._selectedOutput;
        if (!o) {
            showToast('warning', 'No audio output', 'Select an audio output first.');
            return;
        }
        // AirPlay and UPnP publish a name on the network; a reset returns it to
        // its default, which deserves a heads-up (saved entries in control apps
        // go stale). MPD publishes no name, so no note there.
        const nameNote = this.serviceId === 'mpd'
            ? ''
            : 'The name shown to control apps returns to its default. ';
        const cuts = this._mayBePlaying ? RESET_CUTS[this.serviceId] : null;
        const password = await showPasswordConfirm(
            `Reset ${this.serviceId} to a working default?`,
            'This regenerates a minimal working configuration (the current one is backed up first). '
            + (cuts ? `${cuts} ` : '')
            + nameNote
            + 'Enter your admin password to confirm.'
        );
        if (!password) return;
        this._busy = true;
        try {
            await apiPost('/audio-stack/provision', {
                card_name: o.card_name,
                usb_id: o.usb_id ?? null,
                device_id: o.device_id ?? 0,
                services: [this.serviceId],
                regenerate: true,
                ...(this._libraryPayload || {}),
                // Kept through the reset, as the output is — but off for another output
                // chosen in the same gesture: what the switch holds is the other DAC's.
                ...(this._fields.includes('dop')
                    ? { dop: !this._outputChanged && this._dopValue === true } : {}),
                admin_password: password,
            });
            showToast('success', 'Reset', `${this.serviceId} reset to a working default.`);
            this._dop = null;
            // Not sent: it is the DAC's setting, not MPD's configuration — a reset
            // leaves it as it is, and the switch shows it again.
            this._dsdVolume = null;
            this._emitChanged();
        } catch (e) {
            handleError(e, `Failed to reset ${this.serviceId}`);
        } finally {
            this._busy = false;
        }
    }

    _emitChanged() {
        this.dispatchEvent(new CustomEvent('guided-changed', { bubbles: true, composed: true }));
    }

    render() {
        const fields = this._fields;
        return html`
            <div class="ag-guided">
                ${fields.includes('output') ? html`
                    <div class="ag-guided-field">
                        <h4>Audio output</h4>
                        ${this._outputAway ? html`
                            <p class="ag-guided-note ag-guided-output-note">Set to play on ${this._outputAway},
                                which is not detected now — switched off or unplugged?</p>` : nothing}
                        <ag-prov-output-picker .outputs=${this.outputs} .selected=${this._selectedOutputId}
                            @output-select=${(e) => this._tickOutput(e.detail.output.hw)}></ag-prov-output-picker>
                    </div>` : nothing}

                ${fields.includes('dop') ? html`
                    <div class="ag-guided-field">
                        <h4>DSD</h4>
                        <ag-prov-dop-switch .checked=${this._dopValue} ?pending=${this._outputChanged}
                            ?disabled=${this._busy}
                            @dop-change=${(e) => { this._dop = e.detail.checked; }}></ag-prov-dop-switch>
                        ${fields.includes('dsd_volume') ? html`
                            <ag-prov-dsd-volume-switch .checked=${this._dsdVolumeValue}
                                ?pending=${this._outputChanged} ?disabled=${this._busy}
                                @dsd-volume-change=${(e) => { this._dsdVolume = e.detail.checked; }}></ag-prov-dsd-volume-switch>`
                            : nothing}
                        ${this.serviceVolumeOnDsd === true ? html`
                            <p class="ag-guided-note ag-guided-dsd-note">${DSD_VOLUME_NOTE}</p>` : nothing}
                    </div>` : nothing}

                ${fields.includes('library') ? html`
                    <div class="ag-guided-field">
                        <h4>Music library</h4>
                        <ag-prov-library-picker .sources=${this.librarySources} .choice=${this._libraryChoice}
                            .manualPath=${this._manualPath}
                            @library-change=${(e) => { this._libraryChoice = e.detail.choice; this._manualPath = e.detail.manualPath; }}
                            @mount-created=${(e) => this._onMountCreated(e.detail.mount)}
                            @mount-removed=${(e) => this._onMountRemoved(e.detail)}></ag-prov-library-picker>
                    </div>` : nothing}

                ${!fields.length ? html`
                    <p class="ag-guided-note">No guided settings for this service yet — it renders via MPD.
                        You can still reset it to a working default below.</p>` : nothing}

                <div class="ag-guided-actions">
                    ${fields.length ? html`
                        <button class="action-btn primary compact" ?disabled=${!this._canApply}
                                @click=${this._apply}>Apply changes</button>` : nothing}
                    ${this.regenerable ? html`
                        <button class="action-btn secondary compact" ?disabled=${this._busy} @click=${this._reset}>
                            ${svgIcon(iconRefresh)} Reset to default
                        </button>` : nothing}
                </div>

                ${fields.includes('library')
                    ? html`<ag-library-scan-indicator></ag-library-scan-indicator>` : nothing}
            </div>`;
    }
}

customElements.define('ag-guided-config', AgGuidedConfig);
