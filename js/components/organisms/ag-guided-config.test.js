/**
 * Unit tests for ag-guided-config.js (logic-only, no DOM mount).
 * Covers the field descriptor, output-change detection, apply (targeted patches)
 * and reset (regenerate + password) contracts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class {},
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn(), handleError: vi.fn(), showConfirm: vi.fn(), showPasswordConfirm: vi.fn() }));
vi.mock('../utils-lit.js', () => ({ svgIcon: vi.fn() }));
// Their own tests cover them; here they would load lit's directives for real.
vi.mock('../molecules/ag-prov-dop-switch.js', () => ({}));
vi.mock('../molecules/ag-prov-dsd-volume-switch.js', () => ({}));
vi.mock('../../ag-icons.js', () => ({
    iconRefresh: '', iconConnectorUsbA: '', iconHardDrive: '', iconRadio: '',
    iconCircle: '', iconStar: '', iconWifi: '', iconFolder: '',
    // Pulled in by library-constants, which names the services for output-switch.js.
    iconMusicNote: '', iconLibrary: '', iconExternalLink: '', iconCast: '',
}));

import { apiPost } from '../../api.js';
import { showConfirm, showToast, handleError, showPasswordConfirm } from '../../ui-helpers.js';
import { AgGuidedConfig, DSD_VOLUME_NOTE, GUIDED_FIELDS } from './ag-guided-config.js';

const OUTPUTS = [
    { hw: 'hw:0,0', card_name: 'Abacus', usb_id: 'dac-a', device_id: 0, recommended: true },
    { hw: 'hw:1,0', card_name: 'Topaz', usb_id: 'dac-b', device_id: 0, recommended: false },
];

function makeEl(overrides = {}) {
    const el = Object.create(AgGuidedConfig.prototype);
    el.serviceId = 'mpd';
    el.outputs = OUTPUTS;
    el.librarySources = [{ kind: 'usb', uuid: 'u-1', fstype: 'ext4', path: '/mnt/lib', label: 'MUSIC' }];
    el.serviceOutput = { usb_id: 'dac-a', card_name: 'Abacus', device_id: 0 };
    el.serviceDop = false;
    el._dop = null;
    el.serviceDsdFullVolume = true;
    el._dsdVolume = null;
    el._selectedOutputId = 'hw:0,0';
    el._libraryChoice = null;
    el._manualPath = '';
    el._busy = false;
    el.dispatchEvent = vi.fn();
    Object.assign(el, overrides);
    return el;
}

beforeEach(() => {
    vi.clearAllMocks();
    apiPost.mockResolvedValue({});
    showPasswordConfirm.mockResolvedValue('pw');
});

describe('descriptor', () => {
    it("mpd has output + DoP + the DAC's volume + library, airplay has output, upmpdcli none", () => {
        expect(GUIDED_FIELDS.mpd).toEqual(['output', 'dop', 'dsd_volume', 'library']);
        expect(GUIDED_FIELDS.airplay).toEqual(['output']);
        expect(GUIDED_FIELDS.upmpdcli).toEqual([]);
    });
});

/** The text of a template as the mocked `html` returns it, nested templates included. */
const textOf = (node) => {
    if (typeof node === 'string') return node;
    if (!node || typeof node !== 'object') return '';
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (node.strings) {
        return node.strings.map((s, i) => s + (i < node.values.length ? textOf(node.values[i]) : '')).join('');
    }
    return '';
};

describe('HQPlayer Embedded — its output alone', () => {
    // Its configuration belongs to its vendor: Audiogravity sets its output there
    // like any player's, and never regenerates the file (decision of 2026-09-22).

    it('has the output as its only guided field', () => {
        expect(GUIDED_FIELDS.hqplayerd).toEqual(['output']);
    });

    it("has its output changed like any player's", async () => {
        const el = makeEl({ serviceId: 'hqplayerd', serviceOutput: null, _selectedOutputId: 'hw:0,0' });
        await el._apply();
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/output', {
            service_id: 'hqplayerd', card_name: 'Abacus', usb_id: 'dac-a', device_id: 0,
        });
    });

    it('is offered no Reset to default', () => {
        const text = textOf(makeEl({ serviceId: 'hqplayerd', regenerable: false }).render());
        expect(text).toContain('Audio output');
        expect(text).toContain('Apply changes');
        expect(text).not.toContain('Reset to default');
    });

    it('leaves Reset to default to the services Audiogravity generates', () => {
        expect(textOf(makeEl({ regenerable: true }).render())).toContain('Reset to default');
    });

    it('keeps Reset to default when nothing says otherwise', () => {
        // A core that predates the field generates every service it lists.
        expect(new AgGuidedConfig().regenerable).toBe(true);
    });
});

describe('_initialOutputId', () => {
    it('is the output in use, the recommended one or not', () => {
        expect(makeEl()._initialOutputId()).toBe('hw:0,0');
        const topaz = { usb_id: 'dac-b', card_name: 'Topaz', device_id: 0 };
        expect(makeEl({ serviceOutput: topaz })._initialOutputId()).toBe('hw:1,0');
    });
    it('falls back to the recommended output when none is known, else to the first', () => {
        expect(makeEl({ serviceOutput: null })._initialOutputId()).toBe('hw:0,0');
        const outputs = OUTPUTS.map(o => ({ ...o, recommended: false })).reverse();
        expect(makeEl({ serviceOutput: null, outputs })._initialOutputId()).toBe('hw:1,0');
    });
    it('tells apart two outputs of one card by their device', () => {
        // An onboard card: the jack on hw:0,0, HDMI on hw:0,3 — one usb_id and card_name.
        const outputs = [
            { hw: 'hw:0,0', card_name: 'PCH', usb_id: null, device_id: 0, recommended: true },
            { hw: 'hw:0,3', card_name: 'PCH', usb_id: null, device_id: 3, recommended: false },
        ];
        const el = makeEl({ outputs, serviceOutput: { usb_id: null, card_name: 'PCH', device_id: 3 } });
        expect(el._initialOutputId()).toBe('hw:0,3');
    });
});

// A DAC switched off: another output ticked in its place would read as the one in use, and a
// reset would move the service there.
describe('an output in use that is not detected', () => {
    const away = (props) => makeEl({ _selectedOutputId: null,
        serviceOutput: { usb_id: 'dac-c', card_name: 'Onyx', device_id: 0 }, ...props });

    it('nothing is ticked nor applied in its place, and the form says why', () => {
        const el = away();
        el.willUpdate(new Map([['outputs', undefined], ['serviceOutput', undefined]]));
        expect(el._selectedOutputId).toBeNull();
        expect(el._canApply).toBe(false);
        expect(textOf(el.render()).replace(/\s+/g, ' ')).toContain(
            'Set to play on Onyx, which is not detected now — switched off or unplugged?');
    });

    it('is named by its USB id when that is all that is known of it', () => {
        expect(away({ serviceOutput: { usb_id: 'dac-c', card_name: null, device_id: 0 } })._outputAway)
            .toBe('dac-c');
    });

    it('is ticked once detected again, and nothing more is said', () => {
        const el = away();
        el.outputs = [...OUTPUTS, { hw: 'hw:2,0', card_name: 'Onyx', usb_id: 'dac-c', device_id: 0 }];
        el.willUpdate(new Map([['outputs', OUTPUTS]]));
        expect(el._selectedOutputId).toBe('hw:2,0');
        expect(textOf(el.render())).not.toContain('not detected');
    });

    it('says nothing of an output that is there, nor when none is known', () => {
        expect(textOf(makeEl().render())).not.toContain('not detected');
        expect(textOf(makeEl({ serviceOutput: null }).render())).not.toContain('not detected');
    });

    it('another one can still be chosen for the service', async () => {
        const el = away({ _selectedOutputId: 'hw:1,0' });
        await el._apply();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/output', {
            service_id: 'mpd', card_name: 'Topaz', usb_id: 'dac-b', device_id: 0 });
    });

    it('a reset waits for one to be chosen, rather than take the first of the list', async () => {
        await away()._reset();
        expect(showToast).toHaveBeenCalledWith('warning', 'No audio output', 'Select an audio output first.');
        expect(showPasswordConfirm).not.toHaveBeenCalled();
        expect(apiPost).not.toHaveBeenCalled();
    });
});

// Left open on a computer while a phone moves the service: the page reads the box again
// after each change applied here, and the form then holds where the service plays now.
describe('the output in use changes while the form is open', () => {
    const ABACUS = { usb_id: 'dac-a', card_name: 'Abacus', device_id: 0 };
    const TOPAZ = { usb_id: 'dac-b', card_name: 'Topaz', device_id: 0 };

    /** Hand the form what the page has read again, as Lit does. */
    const reread = (el, props) => {
        const before = new Map(Object.keys(props).map((name) => [name, el[name]]));
        Object.assign(el, props);
        el.willUpdate(before);
    };
    /** What a press on "Apply changes" sends. */
    const sent = async (el) => {
        await el._apply();
        return apiPost.mock.calls.map(([route]) => route);
    };

    it('the tick follows it: the next change applied does not send the music back', async () => {
        const el = makeEl();
        reread(el, { serviceOutput: TOPAZ });
        expect([el._selectedOutputId, el._canApply]).toEqual(['hw:1,0', false]);
        el._dsdVolume = false;
        expect(await sent(el)).toEqual(['/audio-stack/dsd-full-volume']);
    });

    it('after one was applied here too', () => {
        const el = makeEl();
        el._tickOutput('hw:1,0');
        reread(el, { serviceOutput: TOPAZ });
        expect(el._selectedOutputId).toBe('hw:1,0');
        reread(el, { serviceOutput: ABACUS });
        expect(el._selectedOutputId).toBe('hw:0,0');
    });

    it('an output picked here stays ticked, still to be applied', () => {
        const onyx = { hw: 'hw:2,0', card_name: 'Onyx', usb_id: 'dac-c', device_id: 0 };
        const el = makeEl({ outputs: [...OUTPUTS, onyx] });
        el._tickOutput('hw:2,0');
        reread(el, { serviceOutput: TOPAZ });
        expect([el._selectedOutputId, el._canApply]).toEqual(['hw:2,0', true]);
    });

    it('a switch flipped for the DAC left is not for the next one', () => {
        const el = makeEl({ _dop: true, _dsdVolume: false });
        expect(el._canApply).toBe(true);
        reread(el, { serviceOutput: TOPAZ });
        expect([el._dop, el._dsdVolume, el._canApply]).toEqual([null, null, false]);
    });

    it('the same one read again leaves the form as it is', () => {
        const el = makeEl({ _dop: true });
        reread(el, { outputs: OUTPUTS.map((o) => ({ ...o })), serviceOutput: { ...ABACUS } });
        expect([el._selectedOutputId, el._dop, el._canApply]).toEqual(['hw:0,0', true, true]);
    });

    it('its DAC switched off, then on: nothing ticked, then it again', () => {
        const el = makeEl();
        reread(el, { outputs: OUTPUTS.slice(1) });
        expect(el._selectedOutputId).toBeNull();
        reread(el, { outputs: OUTPUTS });
        expect(el._selectedOutputId).toBe('hw:0,0');
    });

    it.each([null, undefined])('known at last (%s before), it takes the place of the recommended one', (none) => {
        const el = makeEl({ serviceOutput: none, _selectedOutputId: null, outputs: [] });
        reread(el, { outputs: OUTPUTS });
        expect(el._selectedOutputId).toBe('hw:0,0');
        reread(el, { serviceOutput: TOPAZ });
        expect(el._selectedOutputId).toBe('hw:1,0');
    });

    it('the output the user agreed to is the one sent, whatever is read meanwhile', async () => {
        const el = makeEl({ serviceId: 'airplay', serviceStatus: 'active' });
        el._tickOutput('hw:1,0');
        showConfirm.mockImplementation(async () => {
            reread(el, { outputs: OUTPUTS.slice(0, 1) });       // its DAC switched off
            return true;
        });
        await el._apply();
        expect(handleError).not.toHaveBeenCalled();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/output', {
            service_id: 'airplay', card_name: 'Topaz', usb_id: 'dac-b', device_id: 0 });
    });
});

describe('the DoP switch (mpd)', () => {
    it('shows what MPD applies until it is flipped', () => {
        expect(makeEl({ serviceDop: true })._dopValue).toBe(true);
        expect(makeEl({ serviceDop: null })._dopValue).toBeNull();
        expect(makeEl({ serviceDop: true, _dop: false })._dopValue).toBe(false);
    });

    it('a flip back to what MPD applies is no change', () => {
        expect(makeEl({ _dop: false })._canApply).toBe(false);
        expect(makeEl({ _dop: true })._canApply).toBe(true);
    });

    it('is applied on its own route, and forgotten once applied', async () => {
        const el = makeEl({ _dop: true });
        await el._apply();
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/dop', { dop: true });
        expect(el._dop).toBeNull();
        expect(el.dispatchEvent).toHaveBeenCalled();
    });

    it('before the library, whose change restarts MPD', async () => {
        const el = makeEl({ _dop: true, _libraryChoice: 'src:0' });
        await el._apply();
        expect(apiPost.mock.calls.map(c => c[0])).toEqual(['/audio-stack/dop', '/audio-stack/library']);
    });

    it('waits while another output is chosen: what it holds is the other DAC\'s', async () => {
        const el = makeEl({ serviceDop: true, _selectedOutputId: 'hw:1,0', _dop: false });
        expect(el._dopChanged).toBe(false);
        await el._apply();
        expect(apiPost.mock.calls.map(c => c[0])).toEqual(['/audio-stack/output']);
    });

    it('a reset onto another output sends it off', async () => {
        await makeEl({ serviceDop: true, _selectedOutputId: 'hw:1,0' })._reset();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/provision', expect.objectContaining({
            card_name: 'Topaz', dop: false }));
    });

    it('is drawn waiting while another output is chosen', () => {
        // The DSD field's template: .checked, ?pending, ?disabled, @dop-change.
        const dopField = (el) => el.render().values
            .find(v => v?.strings?.join('').includes('ag-prov-dop-switch'));
        expect(dopField(makeEl({ _selectedOutputId: 'hw:1,0' })).values[1]).toBe(true);
        expect(dopField(makeEl()).values[1]).toBe(false);
    });

    it('is not offered to a service other than mpd', async () => {
        const el = makeEl({ serviceId: 'airplay', _dop: true });
        expect(el._canApply).toBe(false);
        await el._reset();
        expect(apiPost.mock.calls[0][1]).not.toHaveProperty('dop');
    });

    it('is kept through a reset, as the output is', async () => {
        await makeEl({ serviceDop: true })._reset();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/provision', expect.objectContaining({ dop: true }));
    });

    it('a reset with MPD silent leaves it off', async () => {
        await makeEl({ serviceDop: null })._reset();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/provision', expect.objectContaining({ dop: false }));
    });

    it('is drawn for mpd under its own heading', () => {
        expect(textOf(makeEl().render())).toContain('<h4>DSD</h4>');
        expect(textOf(makeEl({ serviceId: 'airplay' }).render())).not.toContain('<h4>DSD</h4>');
    });
});

describe("the DAC's volume during DSD (mpd)", () => {
    /** The switch's template, nested in the DSD field's: .checked, ?pending, ?disabled, @…. */
    const volumeSwitch = (el) => el.render().values
        .find(v => v?.strings?.join('').includes('ag-prov-dop-switch'))
        .values.find(v => v?.strings?.join('').includes('ag-prov-dsd-volume-switch'));

    it("shows the DAC's setting until it is flipped", () => {
        expect(makeEl({ serviceDsdFullVolume: true })._dsdVolumeValue).toBe(true);
        expect(makeEl({ serviceDsdFullVolume: null })._dsdVolumeValue).toBeNull();
        expect(makeEl({ serviceDsdFullVolume: true, _dsdVolume: false })._dsdVolumeValue).toBe(false);
    });

    it("a flip back to the DAC's setting is no change", () => {
        expect(makeEl({ _dsdVolume: true })._canApply).toBe(false);
        expect(makeEl({ _dsdVolume: false })._canApply).toBe(true);
    });

    it('is applied on its own route, and forgotten once applied', async () => {
        const el = makeEl({ _dsdVolume: false });
        await el._apply();
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/dsd-full-volume', { enabled: false });
        expect(el._dsdVolume).toBeNull();
        expect(el.dispatchEvent).toHaveBeenCalled();
    });

    it('after DoP and before the library, whose change restarts MPD', async () => {
        const el = makeEl({ _dop: true, _dsdVolume: false, _libraryChoice: 'src:0' });
        await el._apply();
        expect(apiPost.mock.calls.map(c => c[0])).toEqual(
            ['/audio-stack/dop', '/audio-stack/dsd-full-volume', '/audio-stack/library']);
    });

    it("waits while another output is chosen: what it holds is the other DAC's", async () => {
        const el = makeEl({ _selectedOutputId: 'hw:1,0', _dsdVolume: false });
        expect(el._dsdVolumeChanged).toBe(false);
        await el._apply();
        expect(apiPost.mock.calls.map(c => c[0])).toEqual(['/audio-stack/output']);
    });

    it("is not sent by a reset: it is the DAC's, not MPD's configuration", async () => {
        const el = makeEl({ _dsdVolume: false });
        await el._reset();
        expect(apiPost.mock.calls[0][0]).toBe('/audio-stack/provision');
        expect(apiPost.mock.calls[0][1]).not.toHaveProperty('enabled');
        expect(apiPost.mock.calls[0][1]).not.toHaveProperty('dsd_full_volume');
        expect(el._dsdVolume).toBeNull();
    });

    it('is not offered to a service other than mpd', () => {
        expect(makeEl({ serviceId: 'airplay', _dsdVolume: false })._canApply).toBe(false);
    });

    it('is drawn under the DoP switch, waiting while another output is chosen', () => {
        expect(volumeSwitch(makeEl({ _selectedOutputId: 'hw:1,0' })).values[1]).toBe(true);
        const shown = volumeSwitch(makeEl({ serviceDsdFullVolume: false }));
        expect(shown.values[0]).toBe(false);
        expect(shown.values[1]).toBe(false);
    });

    it('is drawn for mpd only', () => {
        expect(textOf(makeEl().render())).toContain('ag-prov-dsd-volume-switch');
        expect(textOf(makeEl({ serviceId: 'airplay' }).render())).not.toContain('ag-prov-dsd-volume-switch');
    });
});

describe('what MPD does with DSD, said under DSD (mpd)', () => {
    // On a box where no output takes DSD as it is, MPD turns DSD into PCM before its
    // volume: the players keep their slider on DSD, and the guided view says why.

    it('says the volume works on DSD when MPD converts it before the volume', () => {
        const text = textOf(makeEl({ serviceVolumeOnDsd: true }).render());
        expect(text).toContain(DSD_VOLUME_NOTE);
        // Under the two switches, in the DSD field.
        expect(text.indexOf(DSD_VOLUME_NOTE)).toBeGreaterThan(text.indexOf('ag-prov-dsd-volume-switch'));
    });

    it('says nothing when MPD does not, or when the status cannot say', () => {
        expect(textOf(makeEl({ serviceVolumeOnDsd: false }).render())).not.toContain(DSD_VOLUME_NOTE);
        expect(textOf(makeEl({ serviceVolumeOnDsd: null }).render())).not.toContain(DSD_VOLUME_NOTE);
    });

    it('is said for mpd only', () => {
        expect(textOf(makeEl({ serviceId: 'airplay', serviceVolumeOnDsd: true }).render()))
            .not.toContain(DSD_VOLUME_NOTE);
    });

    it('says only what holds whoever set the conversion', () => {
        // The status says it for a format written by hand in MPD's configuration too:
        // there no output need lack DSD, and DoP changes nothing — neither is said.
        expect(DSD_VOLUME_NOTE).toMatch(/volume works on DSD/);
        expect(DSD_VOLUME_NOTE).not.toMatch(/DoP|no output/);
    });
});

describe('_outputChanged', () => {
    it('false when the selection is the output in use', () => {
        expect(makeEl()._outputChanged).toBe(false);
    });
    it('true when the selection is another', () => {
        expect(makeEl({ _selectedOutputId: 'hw:1,0' })._outputChanged).toBe(true);
    });
});

describe('_canApply', () => {
    it('false with no changes', () => {
        expect(makeEl()._canApply).toBe(false);
    });
    it('true when the output changed', () => {
        expect(makeEl({ _selectedOutputId: 'hw:1,0' })._canApply).toBe(true);
    });
    it('true when a library is chosen', () => {
        expect(makeEl({ _libraryChoice: 'src:0' })._canApply).toBe(true);
    });
    it('false while busy', () => {
        expect(makeEl({ _selectedOutputId: 'hw:1,0', _busy: true })._canApply).toBe(false);
    });
});

describe('_apply', () => {
    it('patches only the output when only the output changed (airplay)', async () => {
        showConfirm.mockResolvedValue(true);    // it restarts, and is asked first
        const el = makeEl({ serviceId: 'airplay', _selectedOutputId: 'hw:1,0' });
        await el._apply();
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/output', {
            service_id: 'airplay', card_name: 'Topaz', usb_id: 'dac-b', device_id: 0,
        });
        expect(el.dispatchEvent).toHaveBeenCalled();
    });

    it('patches output AND library for mpd, and clears the library choice', async () => {
        const el = makeEl({ _selectedOutputId: 'hw:1,0', _libraryChoice: 'src:0' });
        await el._apply();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/output', expect.objectContaining({ service_id: 'mpd', card_name: 'Topaz' }));
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/library', { library_usb_uuid: 'u-1', library_fstype: 'ext4' });
        expect(el._libraryChoice).toBeNull();
        expect(showToast).toHaveBeenCalledWith('success', 'Applied', expect.any(String));
    });

    it('does nothing when there is no change', async () => {
        await makeEl()._apply();
        expect(apiPost).not.toHaveBeenCalled();
    });

    it('reports an error and does not emit on failure', async () => {
        apiPost.mockRejectedValue(new Error('boom'));
        const el = makeEl({ _selectedOutputId: 'hw:1,0' });
        await el._apply();
        expect(handleError).toHaveBeenCalled();
        expect(el.dispatchEvent).not.toHaveBeenCalled();
    });
});

// AirPlay and the box's own HQPlayer restart to take another output, which cuts the music:
// "Apply changes" asks first, as the Outputs tab and the Pipeline do.
describe('an output changed under the music', () => {
    /** The form of a service that runs, another output chosen. */
    const moved = (serviceId, props) => makeEl({ serviceId, _selectedOutputId: 'hw:1,0',
        serviceStatus: 'active', serviceDevice: 'Abacus - USB Audio', ...props });

    it.each([['airplay', 'Switch AirPlay output?'], ['hqplayerd', 'Switch HQPlayer output?']])(
        'is asked first, then applied once: %s', async (service, title) => {
            let answer;
            showConfirm.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
            const el = moved(service);
            const done = el._apply();
            await el._apply();      // a second press before the dialog covers the page
            expect(showConfirm.mock.calls.map(([asked]) => asked)).toEqual([title]);
            expect(apiPost).not.toHaveBeenCalled();

            answer(true);
            await done;
            expect(apiPost.mock.calls).toEqual([['/audio-stack/output', {
                service_id: service, card_name: 'Topaz', usb_id: 'dac-b', device_id: 0 }]]);
        });

    it('declined: nothing is sent, and the choice is still there to apply', async () => {
        showConfirm.mockResolvedValue(false);
        const el = moved('airplay');
        await el._apply();
        expect(apiPost).not.toHaveBeenCalled();
        expect(showToast).not.toHaveBeenCalled();
        expect(el._canApply).toBe(true);
    });

    it.each([
        ['a service that is stopped', 'airplay', { serviceStatus: 'inactive' }],
        ['one that failed: another output may be what it needs', 'airplay', { serviceStatus: 'failed' }],
        // Switched off as the output or never set up: its file names no sound card.
        ['HQPlayer with no output yet', 'hqplayerd', { serviceDevice: null }],
        ['MPD, which moves without restarting', 'mpd', {}],
    ])('is applied without a question where it cuts nothing: %s', async (_, service, props) => {
        await moved(service, props)._apply();
        expect(showConfirm).not.toHaveBeenCalled();
        expect(apiPost).toHaveBeenCalledOnce();
    });

    it.each([
        ['its state is not known', { serviceStatus: null }],
        ['its file names no device: it plays on the default one', { serviceDevice: null }],
    ])('AirPlay is asked where it may play: %s', async (_, props) => {
        showConfirm.mockResolvedValue(false);
        await moved('airplay', props)._apply();
        expect(showConfirm).toHaveBeenCalledOnce();
    });
});

describe('_reset', () => {
    it('regenerates with the admin password and emits guided-changed', async () => {
        const el = makeEl();
        await el._reset();
        expect(showPasswordConfirm).toHaveBeenCalled();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/provision', expect.objectContaining({
            card_name: 'Abacus', services: ['mpd'], regenerate: true, admin_password: 'pw',
        }));
        expect(el.dispatchEvent).toHaveBeenCalled();
    });

    it('aborts when the password prompt is cancelled', async () => {
        showPasswordConfirm.mockResolvedValue(null);
        await makeEl()._reset();
        expect(apiPost).not.toHaveBeenCalled();
    });

    // The service restarts: the question says which music that cuts.
    /** What the question says of a service, its spaces as shown. */
    const asked = async (serviceId, props) => {
        await makeEl({ serviceId, serviceStatus: 'active', ...props })._reset();
        return showPasswordConfirm.mock.calls.at(-1)[1].replace(/\s+/g, ' ');
    };

    it.each([
        ['mpd', '(the current one is backed up first). It restarts MPD, which interrupts the music it plays. Enter your admin password'],
        ['airplay', '(the current one is backed up first). It restarts the receiver and will interrupt any AirPlay playback in progress — you may need to re-select this device on your phone. The name shown'],
    ])('says what it cuts: %s', async (service, said) => {
        expect(await asked(service)).toContain(said);
        // Its state is not known: it may be playing.
        expect(await asked(service, { serviceStatus: null })).toContain(said);
    });

    it('says nothing is cut where nothing is: a service that is stopped, and UPnP', async () => {
        // UPnP's bridge restarts, and the music it was sent, which MPD plays, goes on.
        for (const [service, props] of [['mpd', { serviceStatus: 'inactive' }],
            ['airplay', { serviceStatus: 'failed' }], ['upmpdcli', {}]]) {
            expect(await asked(service, props)).toMatch(/backed up first\)\. (Enter|The name shown)/);
        }
    });
});

describe('_onMountCreated', () => {
    it('selects the freshly mounted share via the manual path (index-proof)', () => {
        const el = makeEl();
        el._onMountCreated({ mountpoint: '/mnt/nas-salon', label: 'NAS Salon' });
        expect(el._libraryChoice).toBe('manual');
        expect(el._manualPath).toBe('/mnt/nas-salon');
        // The payload resolves to the exact mountpoint regardless of how the
        // parent-owned librarySources array is later re-fetched or re-ordered.
        expect(el._libraryPayload).toEqual({ music_directory: '/mnt/nas-salon' });
    });

    it('ignores a malformed event', () => {
        const el = makeEl();
        el._onMountCreated(undefined);
        expect(el._libraryChoice).toBe(null);
    });
});

describe('_onMountRemoved', () => {
    it('clears the selection when it pointed at the removed share', () => {
        const el = makeEl();
        el._libraryChoice = 'manual';
        el._manualPath = '/mnt/nas-salon';
        el._onMountRemoved({ mountpoint: '/mnt/nas-salon' });
        expect(el._libraryChoice).toBe(null);
        expect(el._manualPath).toBe('');
    });

    it('leaves a selection that pointed elsewhere untouched', () => {
        const el = makeEl();
        el._libraryChoice = 'manual';
        el._manualPath = '/mnt/other';
        el._onMountRemoved({ mountpoint: '/mnt/nas-salon' });
        expect(el._manualPath).toBe('/mnt/other');
    });
});

describe('willUpdate — library selection re-anchor', () => {
    const src = (over) => ({ kind: 'mount', path: '/mnt/x', ...over });
    it('re-anchors a card selection when the parent re-fetches librarySources', () => {
        const older = [src({ path: '/mnt/nas-a' }), src({ path: '/mnt/nas-b' })];
        const el = makeEl({ librarySources: [src({ path: '/mnt/nas-b' })], _libraryChoice: 'src:1' });
        // nas-a dropped → nas-b moved from index 1 to index 0.
        el.willUpdate(new Map([['librarySources', older]]));
        expect(el._libraryChoice).toBe('src:0');
    });
    it('clears a card selection whose source disappeared', () => {
        const older = [src({ path: '/mnt/nas-a' })];
        const el = makeEl({ librarySources: [], _libraryChoice: 'src:0' });
        el.willUpdate(new Map([['librarySources', older]]));
        expect(el._libraryChoice).toBe(null);
    });
    it('leaves a manual selection untouched', () => {
        const el = makeEl({ librarySources: [], _libraryChoice: 'manual', _manualPath: '/mnt/x' });
        el.willUpdate(new Map([['librarySources', [src()]]]));
        expect(el._libraryChoice).toBe('manual');
    });
});


describe('removing the music library from the guided editor', () => {
    // The picker is shared with the provisioning panel, so the new "No music
    // library" card appears here too — where Apply changes is one click, with no
    // password and no summary of what it does. Every other library choice points
    // MPD somewhere else and is undone by pointing it back; this one TAKES the
    // collection away and restarts MPD.

    beforeEach(() => {
        // clearAllMocks() forgets the CALLS but keeps an implementation set
        // earlier, so a preceding test leaving apiPost rejecting would make every
        // assertion here depend on file order.
        apiPost.mockResolvedValue({});
    });

    it('asks before detaching', async () => {
        showConfirm.mockResolvedValue(true);
        const el = makeEl({ _libraryChoice: 'none' });

        await el._apply();

        expect(showConfirm).toHaveBeenCalledTimes(1);
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/library', { music_directory: '' });
    });

    it('does nothing when the question is declined', async () => {
        showConfirm.mockResolvedValue(false);
        const el = makeEl({ _libraryChoice: 'none' });

        await el._apply();

        expect(apiPost).not.toHaveBeenCalled();
    });

    it('does not ask when a library is being SET', async () => {
        // Confirming every library change would train the reader to dismiss it.
        const el = makeEl({ _libraryChoice: 'src:0' });

        await el._apply();

        expect(showConfirm).not.toHaveBeenCalled();
        expect(apiPost).toHaveBeenCalledWith('/audio-stack/library', { library_usb_uuid: 'u-1', library_fstype: 'ext4' });
    });

    it('does not announce an indexing run that will not happen', async () => {
        // The core skips the rescan with no library — there is nothing to walk —
        // so the indicator would show "Indexing library…" and poll for a job
        // that was never started.
        showConfirm.mockResolvedValue(true);
        const started = vi.fn();
        const el = makeEl({ _libraryChoice: 'none' });
        el.querySelector = () => ({ start: started });

        await el._apply();

        expect(started).not.toHaveBeenCalled();
    });

    it('still announces one when a library IS set', async () => {
        const started = vi.fn();
        const el = makeEl({ _libraryChoice: 'src:0' });
        el.querySelector = () => ({ start: started });

        await el._apply();

        expect(started).toHaveBeenCalled();
    });
});
