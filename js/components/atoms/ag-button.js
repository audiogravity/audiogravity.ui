/**
 * @module AgButton
 * @description Atomic button component
 * Standardized action button for the application.
 */

import { LitElement, html } from 'lit';
import { classMap } from 'lit/directives/class-map.js';
import {
    iconSettings, iconKey, iconSave, iconTrash, iconPencil, iconSpinner, iconEye,
    iconEyeOff, iconLayers
} from '../../ag-icons.js';

/** Map from legacy icomoon class name to SVG icon template. */
const ICON_MAP = {
    'icon-cog':              iconSettings,
    'icon-key':              iconKey,
    'icon-floppy-disk':      iconSave,
    'icon-bin':              iconTrash,
    'icon-pencil':           iconPencil,
    'icon-spinner11':        iconSpinner,
    'icon-eye':              iconEye,
    'icon-eye-blocked':      iconEyeOff,
    'icon-stack':            iconLayers,
};

/**
 * Button Web Component
 * @element ag-button
 *
 * @attr {string} type - Variant type: 'primary', 'secondary', 'warning' (default: 'primary')
 * @attr {string} label - Text to display inside the button
 * @attr {string} icon - Optional icon, by its name in ICON_MAP (e.g., 'icon-key')
 * @attr {boolean} compact - If true, renders a smaller button
 *
 * @dependency css/components/button.css - Classes .action-btn, .primary, .secondary, etc.
 * @fires btn-click - Fired when the button is clicked
 *
 * @example
 * <ag-button type="primary" label="Save"></ag-button>
 * <ag-button type="secondary" icon="icon-key" label="Passkeys" compact></ag-button>
 */
export class AgButton extends LitElement {
    static properties = {
        type: { type: String },
        label: { type: String },
        icon: { type: String },
        compact: { type: Boolean }
    };

    constructor() {
        super();
        this.type = 'primary';
        this.label = '';
        this.icon = '';
        this.compact = false;
    }

    // Light DOM to use global existing components/button.css (.action-btn)
    createRenderRoot() {
        return this;
    }

    connectedCallback() {
        super.connectedCallback();
        this.style.display = 'contents';
    }

    _handleClick() {
        // Let natural click event bubble, but we can also fire a custom event
        this.dispatchEvent(new CustomEvent('btn-click', {
            bubbles: true,
            composed: true,
            detail: { action: this.label || this.icon }
        }));
    }

    render() {
        const classes = {
            'action-btn': true,
            [this.type]: true,
            'compact': this.compact
        };

        // The button's name for a screen reader: its label, else its icon's
        const computedAriaLabel = this.label || this.icon || '';

        return html`
            <button 
                class=${classMap(classes)}
                aria-label=${computedAriaLabel}
                @click=${this._handleClick}
            >
                ${ICON_MAP[this.icon]
                    ? html`<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICON_MAP[this.icon]}</svg>`
                    : ''}
                ${this.label ? html`<span class="action-btn-text">${this.label}</span>` : ''}
            </button>
        `;
    }
}

// Define the custom element
customElements.define('ag-button', AgButton);
