import { html } from 'lit';
import './ag-stat-box.js';
import './ag-sparkline.js';

export default {
    title: 'Atoms/StatBox',
    component: 'ag-stat-box',
    argTypes: {
        label: { control: 'text' },
        value: { control: 'text' },
        unit: { control: 'text' },
        variant: {
            control: 'select',
            options: ['primary', 'secondary', 'tertiary']
        }
    },
};

const Template = (args) => html`
  <div style="padding: 20px; background: var(--bg-primary); display: flex; gap: 1rem;">
    <ag-stat-box 
        .label="${args.label}" 
        .value="${args.value}" 
        .unit="${args.unit}" 
        .variant="${args.variant}">
    </ag-stat-box>
  </div>
`;

export const Default = Template.bind({});
Default.args = {
    label: 'CPU Usage',
    value: '45.2',
    unit: '%',
    variant: 'primary'
};

export const WithSparkline = (args) => {
    const data = Array.from({length: 20}, () => Math.random() * 100);
    return html`
    <div style="padding: 20px; background: var(--bg-primary); display: flex; gap: 1rem;">
        <ag-stat-box 
            .label="${args.label}" 
            .value="${args.value}" 
            .unit="${args.unit}">
            <ag-sparkline 
                slot="chart" 
                .data=${data}
                line-color="var(--chart-cpu)" 
                auto-scale 
                min-value="0" 
                max-value="100">
            </ag-sparkline>
        </ag-stat-box>
    </div>
    `;
};
WithSparkline.args = {
    label: 'Network Load',
    value: '1.2',
    unit: 'MB/s'
};
