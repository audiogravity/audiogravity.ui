/**
 * @module AgAirPlayAccessDialog
 * @description The dialog that gives the box what an AirPlay speaker asks for before
 * anything plays there: the code it shows (an Apple TV), or the password set on it.
 *
 * - **Code** (`access` = `pin`): opening the dialog asks the speaker to show a code —
 *   POST /airplay-renderer/{id}/pairing, answered once the code is on its screen —
 *   then the code typed is sent (POST …/pairing/submit). The speaker accepts it once
 *   and the box keeps the pairing. A wrong code ends that pairing: "Try again" asks
 *   for a new one. Dismissed before the end, the pairing under way is ended
 *   (DELETE …/pairing), so that the code leaves the speaker's screen.
 * - **Password** (`access` = `password`): PUT /airplay-renderer/{id}/password. The box
 *   keeps it and presents it each time it plays there; it is never sent back.
 *
 * Neither request is retried by the API helper: a second pairing would show a second
 * code, and the speaker accepts only the last.
 *
 * The parent owns whether the dialog is open (`show`): it closes it on `access-close`
 * and on `access-granted`. Rendered on <body> by its parent (BodyPortalController):
 * inside a tab, `.main-content` keeps a modal under the bars. A parent may clear
 * `speaker` as it closes the dialog: the last one stays drawn, so that the modal closes
 * — and gives the focus back to what opened it — instead of being removed.
 *
 * @element ag-airplay-access-dialog
 *
 * @attr {boolean} show - Whether the dialog is open.
 * @prop {{id: string, friendly_name?: string, access: string}|null} speaker - The
 *   AirPlay speaker, as GET /player/outputs or the search lists it.
 *
 * @fires access-granted - Bubbles. detail: `{ id }` — the box now holds what the
 *   speaker asks for.
 * @fires access-close   - Bubbles. Dismissed without it.
 *
 * @dependency ag-modal
 * @dependency css/components/library-sources.css (.ag-apd-*), css/components/forms.css,
 *             css/components/modal.css, css/components/button.css
 */
import { LitElement, html, nothing } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { apiDelete, apiPost, apiPut } from '../../api.js';
import '../organisms/ag-modal.js';

/** The core's longest password (modules/airplay_renderer/models.py, PASSWORD_MAX). */
const PASSWORD_MAX = 128;

/** Numbers the instances, so two dialogs on one screen never share a field id. */
let instances = 0;

export class AgAirPlayAccessDialog extends LitElement {
    static properties = {
        show:    { type: Boolean },
        speaker: { type: Object },
        _step:   { state: true },  // 'asking' | 'code' | 'sending' | 'failed' | 'password' | 'saving'
        _value:  { state: true },  // the code or the password typed
        _error:  { state: true },  // why the last step failed, as the box says it
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.show = false;
        this.speaker = null;
        // The speaker it was last opened for, kept once the parent clears `speaker`.
        this._shown = null;
        this._step = null;
        this._value = '';
        this._error = '';
        this._uid = ++instances;
        // Counts the openings and the dismissals: an answer that comes back for an
        // earlier one is not this one's.
        this._turn = 0;
        // A pairing was started on the speaker and has not ended: dismissing ends it.
        this._pairing = false;
    }

    /** @returns {object|null} The speaker the dialog is for — the last one, once cleared. */
    get _subject() { return this.speaker ?? this._shown; }

    /** @returns {boolean} Whether the speaker asks for the code it shows. */
    get _byCode() { return this._subject?.access === 'pin'; }

    /** @returns {string} The speaker, as the card names it. */
    get _name() { return this._subject?.friendly_name || this._subject?.id || 'the speaker'; }

    /** @returns {string} The id of the field. */
    get _fieldId() { return `ag-apd-field-${this._uid}`; }

    /** @returns {string} The speaker's routes. */
    get _route() { return `/airplay-renderer/${this._subject?.id}`; }

    /**
     * Each opening starts from nothing: what was typed and dismissed last time is not
     * this speaker's code or password. A code is asked for as the dialog opens.
     * @param {Map} changed - Properties Lit reports as changed.
     */
    willUpdate(changed) {
        if (this.speaker) this._shown = this.speaker;
        if (!changed.has('show')) return;
        this._value = '';
        this._error = '';
        if (!this.show) { this._step = null; return; }
        this._turn += 1;
        if (this._byCode) this._askForCode();
        else this._step = 'password';
    }

    async updated(changed) {
        if (!changed.has('show') && !changed.has('_step')) return;
        if (this._step !== 'code' && this._step !== 'password') return;
        // The field is drawn by the modal, which renders after this element does.
        await this.querySelector('ag-modal')?.updateComplete;
        this.querySelector(`#${this._fieldId}`)?.focus();
    }

    /**
     * @private
     * @param {string} type
     * @param {object} [detail]
     */
    _emit(type, detail) {
        this.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }));
    }

    /** @private Ask the speaker to show a code: the field opens once it is on its screen. */
    async _askForCode() {
        const turn = this._turn;
        this._step = 'asking';
        this._error = '';
        this._value = '';
        this._pairing = true;
        try {
            await apiPost(`${this._route}/pairing`, {}, false);
            if (turn !== this._turn) return;
            this._step = 'code';
        } catch (e) {
            if (turn !== this._turn) return;
            this._pairing = false;
            this._fail(e);
        }
    }

    /** @private Send the code typed. Wrong or late, the pairing has ended: a new one is offered. */
    async _sendCode() {
        if (this._step !== 'code' || !this._value.trim()) return;
        const turn = this._turn;
        this._step = 'sending';
        this._error = '';
        try {
            await apiPost(`${this._route}/pairing/submit`, { code: this._value }, false);
            if (turn !== this._turn) return;
            this._pairing = false;
            this._emit('access-granted', { id: this._subject.id });
        } catch (e) {
            if (turn !== this._turn) return;
            // Refused before it reached the speaker — not a code: the pairing still
            // waits for one, the field stays.
            if (e?.validationErrors) {
                this._step = 'code';
                this._error = `Type the code ${this._name} shows.`;
                return;
            }
            this._pairing = false;
            this._fail(e);
        }
    }

    /** @private Keep the password typed. */
    async _savePassword() {
        if (this._step !== 'password' || !this._value) return;
        const turn = this._turn;
        this._step = 'saving';
        this._error = '';
        try {
            await apiPut(`${this._route}/password`, { password: this._value }, false);
            if (turn !== this._turn) return;
            this._emit('access-granted', { id: this._subject.id });
        } catch (e) {
            if (turn !== this._turn) return;
            this._step = 'password';
            this._error = e?.validationErrors
                ? 'A password holds no line break or tab.'
                : (e?.detail || e?.message || 'The password could not be kept.');
        }
    }

    /**
     * @private
     * @param {{detail?: string, message?: string}} e - The failure, as api.js throws it.
     */
    _fail(e) {
        this._step = 'failed';
        this._error = e?.detail || e?.message || `${this._name} could not be paired.`;
    }

    /**
     * @private Dismiss — an answer still on its way is dropped, and a pairing under way
     * is ended, so that the code leaves the speaker's screen (a code sent meanwhile and
     * accepted is forgotten with it: dismissed, the box keeps nothing). A password on
     * its way is waited for: the box would keep it, unannounced.
     */
    _cancel = () => {
        if (this._step === 'saving') return;
        this._turn += 1;
        if (this._pairing) {
            this._pairing = false;
            apiDelete(`${this._route}/pairing`, false).catch((e) => {
                console.warn('[airplay] Ending the pairing failed:', e?.message);
            });
        }
        this._emit('access-close');
    };

    /**
     * @private Enter sends, as the dialog's main button does: the buttons live in the
     * modal's footer, outside the form.
     * @param {KeyboardEvent} e
     */
    _onKeydown = (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        this._submit();
    };

    /** @private What the main button does at this step. */
    _submit() {
        if (this._step === 'failed') this._askForCode();
        else if (this._byCode) this._sendCode();
        else this._savePassword();
    }

    /** @private The field, for the code or the password. */
    _renderField() {
        const busy = this._step === 'sending' || this._step === 'saving';
        const field = this._byCode
            ? html`<input id=${this._fieldId} class="form-control form-control--raised" type="text"
                    inputmode="numeric" autocomplete="off" spellcheck="false"
                    .value=${this._value} ?disabled=${busy}
                    @input=${(e) => { this._value = e.target.value; }}>`
            // new-password: the one value browsers honour not to fill in the box's own
            // sign-in password — which the speaker would turn away.
            : html`<input id=${this._fieldId} class="form-control form-control--raised" type="password"
                    maxlength=${PASSWORD_MAX} autocomplete="new-password"
                    .value=${this._value} ?disabled=${busy}
                    @input=${(e) => { this._value = e.target.value; }}>`;
        return html`
            <div class="form-field">
                <label class="form-label" for=${this._fieldId}>
                    ${this._byCode ? `Code shown on ${this._name}` : `Password set on ${this._name}`}
                </label>
                ${field}
            </div>
        `;
    }

    _renderBody() {
        const step = this._step;
        const note = this._byCode
            ? 'The speaker asks for it once: the box keeps the pairing.'
            : 'The box keeps it, and gives it to the speaker each time it plays there.';
        return html`
            <form class="ag-apd-form" @submit=${(e) => { e.preventDefault(); this._submit(); }}
                @keydown=${this._onKeydown}>
                ${step === 'asking' ? html`
                    <p class="ag-apd-note">Asking ${this._name} to show a code…</p>
                ` : nothing}
                ${step === 'failed' || step === 'asking' ? nothing : html`
                    ${this._renderField()}
                    <p class="ag-apd-note">${note}</p>
                `}
                ${this._error ? html`<p class="ag-apd-note ag-apd-error" role="alert">${this._error}</p>` : nothing}
            </form>
        `;
    }

    _renderFooter() {
        const step = this._step;
        const [label, working] = step === 'failed' ? ['Try again', '']
            : this._byCode ? ['Pair', 'Pairing…'] : ['Save', 'Saving…'];
        // While the speaker is asked for its code, nothing is sent yet: Pair waits, greyed.
        const sending = step === 'sending' || step === 'saving';
        const busy = sending || step === 'asking';
        const empty = (step === 'code' && !this._value.trim()) || (step === 'password' && !this._value);
        return html`
            <button class="action-btn secondary" ?disabled=${step === 'saving'}
                @click=${this._cancel}>Cancel</button>
            <button class="action-btn primary" ?disabled=${busy || empty}
                @click=${() => this._submit()}>${sending ? working : label}</button>
        `;
    }

    render() {
        if (!this._subject) return nothing;
        return html`
            <ag-modal
                class="ag-apd"
                heading=${this._byCode ? `Pair with ${this._name}` : `Password for ${this._name}`}
                ?show=${this.show}
                .bodyTemplate=${html`${keyed(this._turn, this._renderBody())}`}
                .footerTemplate=${this._renderFooter()}
                @modal-close=${this._cancel}>
            </ag-modal>
        `;
    }
}

customElements.define('ag-airplay-access-dialog', AgAirPlayAccessDialog);
