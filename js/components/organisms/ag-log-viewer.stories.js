import { html } from 'lit';
import './ag-log-viewer.js';

/** As GET /sysinfo/logs answers them. */
const entries = [
    { timestamp: '2026-03-03T19:40:01+0100', level: 'info', message: 'System starting up...' },
    { timestamp: '2026-03-03T19:40:05+0100', level: 'info', message: 'Audio interface detected: ALSA Loopback' },
    { timestamp: '2026-03-03T19:40:12+0100', level: 'warning', message: 'High jitter detected on eth0' },
    { timestamp: '2026-03-03T19:40:15+0100', level: 'error', message: 'Failed to mount /mnt/music: connection timed out' },
    { timestamp: '2026-03-03T19:40:20+0100', level: 'info', message: 'Service mpd restarted' },
    { timestamp: '2026-03-03T19:40:25+0100', level: 'info', message: 'New SSE client connected' }
];

export default {
    title: 'Organisms/LogViewer',
    component: 'ag-log-viewer',
    argTypes: {
        autoRefresh: { control: 'boolean' },
        reverse: { control: 'boolean' },
        activeLevels: { control: 'object' }
    },
    // The viewer reads its entries itself: that request is answered here, the others as
    // usual. preview.js gives the page's own fetch back after the story.
    beforeEach() {
        const otherwise = window.fetch;
        window.fetch = (url, options) => (String(url).includes('/sysinfo/logs?')
            ? Promise.resolve(new Response(JSON.stringify({ entries }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
            : otherwise(url, options));
    },
};

const Template = (args) => html`
  <div style="padding: 20px; background: var(--bg-primary); height: 500px;">
    <ag-log-viewer 
        .autoRefresh="${args.autoRefresh}"
        .reverse="${args.reverse}"
        .activeLevels="${args.activeLevels}">
    </ag-log-viewer>
  </div>
`;

export const Default = Template.bind({});
Default.args = {
    autoRefresh: true,
    reverse: false,
    activeLevels: ['info', 'warning', 'error']
};

export const FilteredError = Template.bind({});
FilteredError.args = {
    autoRefresh: false,
    reverse: false,
    activeLevels: ['error']
};
