import { expect } from 'storybook/test';
import './ag-format-strip.js';

export default {
    title: 'Molecules/AgFormatStrip',
    tags: ['autodocs'],
    argTypes: {
        format: { control: 'object' },
        source: { control: 'text' },
    },
};

const Template = ({ format, source }) => {
    const el = document.createElement('ag-format-strip');
    el.format = format;
    el.source = source ?? null;
    el.style.cssText = 'display:block;max-width:500px;padding:16px;';
    return el;
};

export const PCM = Template.bind({});
PCM.args = { format: { format: '16bit', sample_rate: '44.1kHz', bitrate: null, codec: 'FLAC' } };

export const HiRes = Template.bind({});
HiRes.args = { format: { format: '24bit', sample_rate: '96kHz', bitrate: null, codec: 'FLAC' } };

export const DSD = Template.bind({});
DSD.args = { format: { format: 'DSD128', sample_rate: '5.6MHz', bitrate: '11.3Mbps', codec: 'DSD' } };

export const Lossy = Template.bind({});
Lossy.args = { format: { format: '16bit', sample_rate: '44.1kHz', bitrate: '256kbps', codec: 'AAC' } };

export const Empty = Template.bind({});
Empty.args = { format: null };

/**
 * A track whose format is not known yet, after one of the same source whose was: Roon's
 * comes a few seconds into each track. The strip keeps its place.
 */
export const NextTrack = Template.bind({});
NextTrack.args = { ...PCM.args, source: 'src_mono-sgen z-salon' };
NextTrack.play = async ({ canvasElement }) => {
    const el = canvasElement.querySelector('ag-format-strip');
    await el.updateComplete;
    el.format = null;
    await el.updateComplete;
    expect([...el.querySelectorAll('.ag-fms-value')].map((v) => v.textContent)).toEqual(['—', '—', '—', '—']);
};
