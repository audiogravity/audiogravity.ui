import { html } from 'lit';
import './ag-library-add-btn.js';

export default {
    title: 'Atoms/LibraryAddBtn',
    component: 'ag-library-add-btn',
    argTypes: {
        variant: { control: 'select', options: ['row', 'card'] },
    },
};

const Template = (args) => html`
  <ag-library-add-btn
    variant="${args.variant}"
    @click=${() => console.log('add clicked')}>
  </ag-library-add-btn>
`;

export const Row = Template.bind({});
Row.args = { variant: 'row' };

export const CardOverlay = () => html`
  <div class="lib-ac-wrap" style="position:relative;display:inline-block;width:120px;height:120px;background:#ccc">
    <ag-library-add-btn variant="card"></ag-library-add-btn>
  </div>
`;
