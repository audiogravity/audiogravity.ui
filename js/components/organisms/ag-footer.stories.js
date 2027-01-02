import { html } from 'lit';
import './ag-footer.js';

export default {
    title: 'Organisms/Footer',
    component: 'ag-footer',
    argTypes: {
        apiUrl: { control: 'text' },
        docsUrl: { control: 'text' },
    },
};

// The footer sets both itself: the address from the app's connection ("Connecting..."
// without one), the API reference from the core's own entry point — a setting on the box,
// off by default. Kept from it (willUpdate), they are given by hand to render both states.
const Template = (args) => {
    const el = document.createElement('ag-footer');
    el.willUpdate = () => {};
    el.apiUrl = args.apiUrl;
    el._docsUrl = args.docsUrl ?? null;
    return html`
  <div style="background: var(--bg-primary); padding-top: 100px; display: flex; flex-direction: column; height: 300px; justify-content: flex-end;">
    ${el}
  </div>
`;
};

/** A deployed box: the API reference is off, so no button sits beside the address. */
export const Default = Template.bind({});
Default.args = {
    apiUrl: 'http://audiogravity.local/api',
    docsUrl: null,
};

/** A box whose owner switched the reference on — the only state that shows the button. */
export const WithApiReference = Template.bind({});
WithApiReference.args = {
    apiUrl: 'http://audiogravity.local/api',
    docsUrl: 'http://audiogravity.local/api/docs',
};

/** The one state the icon's dark rule exists for: a near-black square on a dark footer,
 *  where it needs its hairline to keep its edges. The class goes on <html>, which is what
 *  theme-boot.js stamps before the first paint — a story that only set it on the wrapper
 *  would render the light icon and show nothing of what was added. */
export const DarkTheme = () => {
    document.documentElement.classList.add('dark-mode');
    document.body.classList.add('dark-mode');
    return Template({ apiUrl: 'http://audiogravity.local/api', docsUrl: null });
};
