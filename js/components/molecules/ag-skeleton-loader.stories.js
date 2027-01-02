import { html } from 'lit';
import './ag-skeleton-loader.js';

export default {
    title: 'Molecules/SkeletonLoader',
    component: 'ag-skeleton-loader',
};

export const GridTiles = () => html`
  <div style="padding: 20px; background: var(--bg-primary);">
    <ag-skeleton-loader></ag-skeleton-loader>
  </div>
`;
