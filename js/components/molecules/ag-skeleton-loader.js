/**
 * @module AgSkeletonLoader
 * @description Lit-based skeleton loader Web Component
 * Replaces the vanilla JS SkeletonLoader with a reactive Web Component.
 * Styles are managed in frontend/css/components/skeleton.css.
 */

import { LitElement, html } from 'lit';

/**
 * Skeleton Loader Web Component: three tiles, in the place of the cards to come.
 * @element ag-skeleton-loader
 *
 * @attr {string} extraClass - Additional CSS class for the tiles
 * 
 * @dependency css/components/skeleton.css - Skeleton animation and layout styles
 */
export class AgSkeletonLoader extends LitElement {
    static properties = {
        extraClass: { type: String }
    };

    constructor() {
        super();
        this.extraClass = '';
    }

    // Désactive Shadow DOM pour utiliser les CSS globaux
    createRenderRoot() {
        return this;
    }

    connectedCallback() {
        super.connectedCallback();
        this.style.display = 'contents';
    }

    render() {
        const tiles = [];
        for (let i = 0; i < 3; i++) {
            tiles.push(html`
                <div class="tile ${this.extraClass}">
                    <div class="tile-header">
                        <div class="skeleton-text skeleton-title"></div>
                    </div>
                    <div class="tile-body">
                        <div class="skeleton-text skeleton-line"></div>
                        <div class="skeleton-text skeleton-line"></div>
                        <div class="skeleton-text skeleton-line short"></div>
                    </div>
                    <div class="tile-footer">
                        <div class="skeleton-button"></div>
                    </div>
                </div>
            `);
        }
        return tiles;
    }
}

// Define the custom element
customElements.define('ag-skeleton-loader', AgSkeletonLoader);
