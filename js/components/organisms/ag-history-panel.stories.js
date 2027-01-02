import { html } from 'lit';
import './ag-history-panel.js';

export default {
    title: 'Organisms/HistoryPanel',
    component: 'ag-history-panel',
    argTypes: {
        items: { control: 'object' }
    },
};

/** As history.js stores them, newest first. */
const itemsMock = [
    { action: 'Failed to save mpd configuration', timestamp: '2026-03-03T19:45:00Z', success: false },
    { action: 'Saved mpd configuration', timestamp: '2026-03-03T19:42:15Z', success: true },
    { action: 'Opened mpd configuration', timestamp: '2026-03-03T19:40:01Z', success: true }
];

const Template = (args) => html`
  <div style="padding: 20px; max-width: 400px; background: var(--bg-primary);">
    <ag-history-panel 
        .items="${args.items}"
        @clear-history="${() => console.log('History clear requested')}">
    </ag-history-panel>
  </div>
`;

export const Default = Template.bind({});
Default.args = {
    items: itemsMock
};

export const Empty = Template.bind({});
Empty.args = {
    items: []
};
