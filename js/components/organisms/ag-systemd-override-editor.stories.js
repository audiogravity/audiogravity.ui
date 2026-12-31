import { html } from 'lit';
import { expect } from 'storybook/test';
import './ag-systemd-override-editor.js';
import './ag-modal.js';

export default {
    title: 'Organisms/SystemdOverrideEditor',
    component: 'ag-systemd-override-editor',
};

// As the Systemd page hands a service over: its label as `name`, its unit beside it.
const serviceMock = {
    name: 'Music Player Daemon',
    systemd_unit: 'mpd.service',
    // What the core says with MPD's properties: it gives its own sound threads 40.
    own_sound_rt_priority: 40,
    properties: {
        cpu_affinity: '0,1',
        cpu_scheduling_policy: 'fifo',
        cpu_scheduling_priority: 30,
        nice: -10,
        io_scheduling_class: 'realtime',
        io_scheduling_priority: 4,
        memory_max: '2G',
        io_accounting: true,
        ip_accounting: true
    }
};

const Template = (args) => html`
  <div style="height: 600px; background: var(--bg-primary);">
    <button class="action-btn" @click=${() => {
        const editor = document.querySelector('ag-systemd-override-editor');
        editor.isOpen = true;
    }}>Open Editor</button>
    
    <ag-systemd-override-editor 
        ?is-open="${args.isOpen}"
        .service="${args.service}"
        ?is-saving="${args.isSaving}"
        @save="${(e) => console.log('SAVE', e.detail)}">
    </ag-systemd-override-editor>
  </div>
`;

export const Default = Template.bind({});
Default.args = {
    isOpen: true,
    service: serviceMock,
    isSaving: false
};

export const Saving = Template.bind({});
Saving.args = {
    isOpen: true,
    service: serviceMock,
    isSaving: true
};

/**
 * MPD set above its own sound threads — the old Audio Optimized preset's FIFO 80. The
 * warning under the priority says why the sound can drop out.
 */
export const MpdAboveItsSound = Template.bind({});
MpdAboveItsSound.args = {
    isOpen: true,
    service: { ...serviceMock, properties: { ...serviceMock.properties, cpu_scheduling_priority: 80 } },
    isSaving: false
};

/**
 * The settings changed on another device while the window was open, and the save was not made:
 * the window shows the ones in place now, CPU 2 and 3, with the user's own changes on top —
 * nice -5, and the service left running as it is.
 */
export const ChangedElsewhere = Template.bind({});
ChangedElsewhere.args = {
    isOpen: true,
    service: serviceMock,
    isSaving: false
};
ChangedElsewhere.play = async ({ canvasElement }) => {
    const editor = canvasElement.querySelector('ag-systemd-override-editor');
    const fields = async () => {
        await editor.updateComplete;
        await editor.querySelector('ag-modal').updateComplete;
        return editor.querySelector('#propertiesForm').elements;
    };
    const opened = await fields();
    opened.nice.value = '-5';
    opened.apply_immediately.checked = false;
    editor.drawOver({ ...serviceMock, properties: { ...serviceMock.properties, cpu_affinity: '2,3' } });
    const { cpu_affinity, nice, apply_immediately } = await fields();
    await expect(cpu_affinity.value).toBe('2,3');
    await expect(nice.value).toBe('-5');
    await expect(apply_immediately.checked).toBe(false);
};
