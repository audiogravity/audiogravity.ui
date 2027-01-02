import { html } from 'lit';
import './ag-event-item.js';

export default {
    title: 'Molecules/EventItem',
    component: 'ag-event-item',
};

const Template = (args) => html`
  <div style="padding: 20px; max-width: 400px; background: var(--bg-primary); border: 1px solid var(--border-color);">
    <ag-event-item 
        .payload="${args.payload}"
        @event-click="${(e) => console.log('Event clicked:', e.detail)}">
    </ag-event-item>
  </div>
`;

export const InfoEvent = Template.bind({});
InfoEvent.args = {
    payload: {
        type: 'profile_state',
        data: { profile_id: 'streaming', new_state: 'active' },
        timestamp: '2026-03-03T19:40:01+01:00'
    }
};

export const CriticalEvent = Template.bind({});
CriticalEvent.args = {
    payload: {
        type: 'error',
        data: { message: 'Failed to mount network drive' },
        timestamp: '2026-03-03T19:42:15+01:00'
    }
};
