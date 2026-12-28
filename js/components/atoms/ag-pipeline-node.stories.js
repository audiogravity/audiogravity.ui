import { html } from 'lit';
import { expect } from 'storybook/test';
import { renderPipelineNode } from './ag-pipeline-node.js';

export default {
    title: 'Atoms/PipelineNode',
    argTypes: {
        status: { 
            control: 'select', 
            options: ['active', 'inactive', 'error'] 
        },
        type: { 
            control: 'select', 
            options: ['service', 'alsa_output', 'device'] 
        },
        device_type: {
            control: 'select',
            options: ['source', 'converter', 'amplifier', 'output', 'endpoint']
        },
        name: { control: 'text' },
        manufacturer: { control: 'text' },
        model: { control: 'text' },
        volume: { control: { type: 'range', min: 0, max: 100 } },
        x: { control: 'number' },
        y: { control: 'number' }
    },
};

const Template = (args) => {
    const node = {
        id: 'test-node',
        name: args.name || 'Test Node',
        status: args.status || 'active',
        type: args.type || 'service',
        device_type: args.device_type || 'source',
        manufacturer: args.manufacturer || 'Manufacturer',
        model: args.model || 'Model X1',
        volume: args.volume,
        x: args.x || 50,
        y: args.y || 50,
        metadata: args.metadata || {
            artist: 'Sample Artist',
            title: 'Sample Track',
            source_format: 'FLAC 24/96',
            playback_status: 'Playing'
        },
        internal_services: args.internal_services || [],
        inputs: args.inputs || [],
        outputs: args.outputs || []
    };

    return html`
        <div style="background: #0f172a; padding: 40px; border-radius: 8px; min-height: 400px;">
            <svg width="800" height="400" viewBox="0 0 800 400" style="overflow: visible;">
                ${renderPipelineNode(node)}
            </svg>
        </div>
    `;
};

export const SoftwareService = Template.bind({});
SoftwareService.args = {
    name: 'MPD Player',
    type: 'service',
    status: 'active',
    volume: 85,
    x: 100,
    y: 100
};

export const DACDevice = Template.bind({});
DACDevice.args = {
    name: 'Heed Abacus',
    type: 'device',
    device_type: 'converter',
    status: 'active',
    manufacturer: 'Heed Audio',
    model: 'Abacus S',
    x: 100,
    y: 50,
    inputs: [
        { id: '1', label: 'USB', connector: 'usb-b', active: true },
        { id: '2', label: 'OPT 1', connector: 'toslink', active: false },
        { id: '3', label: 'COAX', connector: 'rca', active: false }
    ],
    outputs: [
        { id: 'out', label: 'Line Out', connector: 'rca', active: true }
    ]
};

export const StreamerDevice = Template.bind({});
StreamerDevice.args = {
    name: 'Music Streamer',
    type: 'device',
    device_type: 'source',
    status: 'active',
    manufacturer: 'Audiogravity',
    model: 'Streamer Mk2',
    x: 100,
    y: 50,
    inputs: [
        { id: 'wifi', label: 'WiFi', connector: 'antenna', active: true }
    ],
    outputs: [
        { id: 'usb', label: 'USB Out', connector: 'usb-a', active: true },
        { id: 'optical', label: 'Optical Out', connector: 'toslink', active: false }
    ]
};

export const Amplifier = Template.bind({});
Amplifier.args = {
    name: 'Naim NAIT',
    type: 'device',
    device_type: 'amplifier',
    status: 'active',
    manufacturer: 'Naim Audio',
    model: 'NAIT 5si',
    x: 100,
    y: 50,
    inputs: [
        { id: 'cd', label: 'CD', connector: 'rca', active: true },
        { id: 'tuner', label: 'Tuner', connector: 'rca', active: false }
    ],
    outputs: [
        { id: 'spk_l', label: 'Speaker L', connector: 'banana', active: true },
        { id: 'spk_r', label: 'Speaker R', connector: 'banana', active: true }
    ]
};

export const InactiveService = Template.bind({});
InactiveService.args = {
    name: 'AirPlay',
    type: 'service',
    status: 'inactive',
    x: 100,
    y: 100
};

/**
 * Roon's track on the server, with the player's format, as the core composes it
 * (roon_source_format): what Roon's player on the box is sent. Nothing names the codec
 * there, and the one once shown here was a guess.
 */
export const RoonServerTrack = Template.bind({});
RoonServerTrack.args = {
    name: 'Mac mini',
    type: 'device',
    device_type: 'server',
    status: 'active',
    manufacturer: 'Apple',
    model: 'Mac mini',
    x: 100,
    y: 50,
    metadata: {
        now_playing: { title: 'So What', artist: 'Miles Davis', state: 'playing',
                       source_format: '16bit | 44.1kHz', volume: 32 },
    },
    outputs: [{ id: 'eth', label: 'Ethernet', connector: 'rj45', active: true }],
};
RoonServerTrack.play = async ({ canvasElement }) => {
    const texts = [...canvasElement.querySelectorAll('text')].map((t) => t.textContent);
    expect(texts).toContain('So What');
    expect(texts).toContain('16/44.1k  32%');
    expect(texts.join(' ')).not.toContain('FLAC');
};

/** What the box's own Roon Server plays in another room, on its row, with its format. */
export const RoonServerOnTheBox = Template.bind({});
RoonServerOnTheBox.args = {
    name: 'Music Streamer',
    type: 'device',
    device_type: 'streamer',
    status: 'active',
    x: 100,
    y: 50,
    internal_services: [
        { id: 'mpd', label: 'MPD', protocol: 'mpd', status: 'active' },
        { id: 'roonserver', label: 'Roon Server', protocol: 'roon', status: 'active' },
    ],
    metadata: {
        service_now_playing: {
            roonserver: { title: 'So What', artist: 'Miles Davis', state: 'playing',
                          source_format: 'ALAC | 16bit | 44.1kHz', volume: 32 },
        },
    },
    outputs: [{ id: 'usb', label: 'USB Out', connector: 'usb-a', active: false }],
};
RoonServerOnTheBox.play = async ({ canvasElement }) => {
    const texts = [...canvasElement.querySelectorAll('text')].map((t) => t.textContent.trim());
    expect(texts).toContain('ALAC 16/44.1k');
};
