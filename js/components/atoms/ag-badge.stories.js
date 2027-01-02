import { html } from 'lit';
import './ag-badge.js';

export default {
    title: 'Atoms/Badge',
    component: 'ag-badge',
    argTypes: {
        type: {
            control: 'select',
            options: ['info', 'success', 'warning', 'error', 'neutral', 'critical']
        },
        label: { control: 'text' },
        pulse: { control: 'boolean' },
        clickable: { control: 'boolean' }
    },
};

const Template = (args) => html`
  <ag-badge 
    type="${args.type || 'info'}"
    label="${args.label}"
    ?pulse="${args.pulse}"
    ?clickable="${args.clickable}">
  </ag-badge>
`;

export const Info = Template.bind({});
Info.args = {
    type: 'info',
    label: 'Beta',
    pulse: false,
    clickable: false
};

export const SuccessPulsing = Template.bind({});
SuccessPulsing.args = {
    type: 'success',
    label: 'LIVE',
    pulse: true,
    clickable: false
};

export const Warning = Template.bind({});
Warning.args = {
    type: 'warning',
    label: 'UPDATE',
    pulse: false,
    clickable: true
};
