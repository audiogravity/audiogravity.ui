import { html } from 'lit';
import './ag-status-indicator.js';

export default {
    title: 'Atoms/StatusIndicator',
    component: 'ag-status-indicator',
    argTypes: {
        state: {
            control: 'select',
            options: ['up', 'down', 'off', 'pending', 'warning', 'error', 'active', 'inactive']
        },
        type: {
            control: 'select',
            options: ['service', 'profile']
        },
        label: { control: 'text' }
    },
};

const Template = (args) => html`
  <div style="display: flex; align-items: center; gap: 10px; padding: 24px; background: var(--bg-primary);">
    <ag-status-indicator 
        state="${args.state}"
        type="${args.type}"
        label="${args.label}">
    </ag-status-indicator>
  </div>
`;

export const ServiceUp = Template.bind({});
ServiceUp.args = {
    state: 'up',
    type: 'service',
    label: 'RUNNING'
};

export const ServiceDown = Template.bind({});
ServiceDown.args = {
    state: 'down',
    type: 'service',
    label: 'STOPPED'
};

/* Installed and stopped: an empty ring, told from ServiceDown's filled dot by its shape. */
export const ServiceOff = Template.bind({});
ServiceOff.args = {
    state: 'off',
    type: 'service',
    label: 'Off'
};

/* What was chosen does not answer: steady orange — the blinking one is work under way. */
export const ServiceWarning = Template.bind({});
ServiceWarning.args = {
    state: 'warning',
    type: 'service',
    label: 'Unreachable'
};

export const ProfileActive = Template.bind({});
ProfileActive.args = {
    state: 'active',
    type: 'profile',
    label: 'ACTIVE'
};
