import { html } from 'lit';
import './ag-validation-results.js';

export default {
    title: 'Molecules/ValidationResults',
    component: 'ag-validation-results'
};

const Template = (args) => html`
  <div style="padding: 20px; max-width: 600px; background: var(--bg-primary);">
    <ag-validation-results .result="${args.result}"></ag-validation-results>
  </div>
`;

export const Valid = Template.bind({});
Valid.args = {
    result: { 
        valid: true, 
        errors: [], 
        warnings: [],
        summary: { services_count: 12, profiles_count: 5, critical_services: 0 },
        properties_preview: { provider: 'alsa', buffer_size: 128, periods: 2 }
    }
};

export const WithWarnings = Template.bind({});
WithWarnings.args = {
    result: { 
        valid: true, 
        errors: [], 
        warnings: ['Interface Ethernet is disconnected', 'CPU scaling is not optimized'],
        summary: { services_count: 8, profiles_count: 2, critical_services: 0 }
    }
};

export const Invalid = Template.bind({});
Invalid.args = {
    result: { 
        valid: false, 
        errors: [
            { location: 'services.mpd', message: 'Missing user field', type: 'SchemaError' },
            'Global buffer_size must be a power of 2'
        ], 
        warnings: [],
        summary: { services_count: 5, profiles_count: 0, critical_services: 2 }
    }
};
