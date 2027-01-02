import { html } from 'lit';
import './ag-button.js';

export default {
    title: 'Atoms/Button',
    component: 'ag-button',
    argTypes: {
        type: {
            control: 'select',
            options: ['primary', 'secondary', 'warning']
        },
        label: { control: 'text' },
        icon: { control: 'text' },
        compact: { control: 'boolean' }
    },
};

const Template = (args) => html`
  <ag-button 
    .type="${args.type}"
    .label="${args.label}"
    .icon="${args.icon}"
    ?compact="${args.compact}"
    @btn-click="${(e) => console.log('Button clicked:', e.detail)}">
  </ag-button>
`;

export const Primary = Template.bind({});
Primary.args = {
    type: 'primary',
    label: 'Primary Action',
};

export const WithIcon = Template.bind({});
WithIcon.args = {
    type: 'secondary',
    label: 'Passkeys',
    icon: 'icon-key'
};

export const Compact = Template.bind({});
Compact.args = {
    type: 'warning',
    label: 'Delete',
    compact: true
};
