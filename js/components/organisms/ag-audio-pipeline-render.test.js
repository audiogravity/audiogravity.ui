/**
 * The pipeline's pop-ups render without throwing.
 *
 * Two of them did not. A colour pass renamed a handful of variables that were doing two
 * jobs at once — a stroke and a fill, a border and a label — and in this file the rename
 * landed on one side only: `_renderSteeringPopover` declared `dotColor` and interpolated
 * `${dotFill}`, `_renderNodeDetailPanel` declared `statusFill` and still read
 * `statusColor` in its box-shadow branch.
 *
 * Both are ReferenceErrors thrown out of render(). Neither is survivable in the way a
 * mistaken colour is: `this._steeringPopover` and `this._selectedNode` stay set, so every
 * subsequent render throws too — the whole component stops drawing until the page is
 * reloaded. Opening the steering pop-up, or clicking any active node, was enough.
 *
 * Nothing caught them. The suite mounts nothing, and these branches only run when a
 * pop-up is open; the code reads correctly, which is exactly what a rename that misses one
 * side looks like. So this file does the one thing that finds them: it calls the render
 * methods. Interpolations in a tagged template are evaluated before the tag function runs,
 * so a mocked `html` is enough to make an undefined name throw.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cssRuleBody, cssRules, flat, readStylesheet } from '../../test-utils.js';

vi.mock('lit', () => ({
    LitElement: class {},
    html: (strings, ...values) => ({ strings, values }),
    css: (strings, ...values) => ({ strings, values }),
    svg: (strings, ...values) => ({ strings, values }),
    unsafeCSS: (cssText) => ({ cssText }),
    nothing: null,
}));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock('../../ui-helpers.js', () => ({ showToast: vi.fn(), showConfirm: vi.fn() }));
vi.mock('../../ag-icons.js', () => ({
    iconMusicNote: '', iconCrosshair: '', iconZoomIn: '', iconZoomOut: '',
    // Pulled in by library-constants, which names the services for output-switch.js.
    iconRadio: '', iconHardDrive: '', iconWifi: '', iconLibrary: '',
    iconExternalLink: '', iconCast: '',
}));
vi.mock('../atoms/ag-pipeline-node.js', () => ({ renderPipelineNode: () => '' }));
vi.mock('../atoms/ag-pipeline-link.js', () => ({ renderPipelineLink: () => '' }));

const { AgAudioPipeline, steerableServices, isAddedOutputNode } = await import('./ag-audio-pipeline.js');
const { apiGet, apiPost } = await import('../../api.js');
const { showToast, showConfirm } = await import('../../ui-helpers.js');

/**
 * A bare instance — no constructor, no lifecycle, no DOM.
 * @param {object} state
 * @returns {AgAudioPipeline}
 */
const el = (state) => Object.assign(Object.create(AgAudioPipeline.prototype), state);

/** A device node carrying one internal service, which is what the pop-up lists. */
const NODE = {
    id: 'dev1',
    name: 'DAC',
    status: 'active',
    type: 'device',
    manufacturer: 'Acme',
    model: 'X1',
    internal_services: [{ id: 'svc1', label: 'MPD', current_output: 'p1', flow_color: '#10b981' }],
};

describe('the steering pop-up renders', () => {
    const open = (overrides = {}) => el({
        pipeline: { nodes: [NODE] },
        _steeringPopover: {
            portId: 'p1', portLabel: 'Port 1', screenX: 100, screenY: 100,
            deviceId: 'dev1', loading: null, result: null, node: NODE, ...overrides,
        },
        _closeSteeringPopover() {},
        _steerService() {},
    });

    it('with a service on this port — the branch that threw', () => {
        // The dot is green here, which is the interpolation that was reading an undefined
        // name. It has to be a real call: reading the source would only prove the source.
        expect(() => open()._renderSteeringPopover()).not.toThrow();
    });

    it('with a service on another port', () => {
        const host = open();
        host.pipeline.nodes[0].internal_services[0].current_output = 'other';
        expect(() => host._renderSteeringPopover()).not.toThrow();
    });

    it('while a service is being steered', () => {
        expect(() => open({ loading: 'svc1' })._renderSteeringPopover()).not.toThrow();
    });

    it('with no service at all', () => {
        const host = open();
        host.pipeline.nodes[0].internal_services = [];
        expect(() => host._renderSteeringPopover()).not.toThrow();
    });

    it('when the node has gone from the pipeline since the pop-up opened', () => {
        // It falls back to the snapshot taken when it opened; that path has to hold too.
        const host = open();
        host.pipeline.nodes = [];
        expect(() => host._renderSteeringPopover()).not.toThrow();
    });
});

describe('the steering pop-up moves a service', () => {
    beforeEach(() => vi.clearAllMocks());

    it('back on the box from a speaker: the tracks that did not follow are told', async () => {
        apiPost.mockResolvedValue({ success: true,
            left_behind: { moved: 100, left: 40, in_box_queue: false } });
        const host = el({ _steeringPopover: { portId: 'toslink' } });
        await host._callSteeringSwitch('mpd', 'toslink');
        // Sent once: a switch not answered is not sent again from here.
        expect(apiPost).toHaveBeenCalledWith('/steering/switch-output', { service: 'mpd', output: 'toslink' }, false);
        expect(host._steeringPopover.result.success).toBe(true);
        expect(showToast.mock.calls).toEqual([
            ['warning', 'Only 100 tracks moved', '40 more did not follow.']]);
        expect(showConfirm).not.toHaveBeenCalled();
    });

    const POPOVER = { portId: 'usb', portLabel: 'USB', loading: null, result: null };

    it('refused by the box: the pop-up says why, and nothing else does', async () => {
        apiPost.mockRejectedValue(new Error('ALSA device not detected by system'));
        const host = el({ _steeringPopover: POPOVER });
        await host._callSteeringSwitch('mpd', 'usb');
        expect(host._steeringPopover).toEqual({ ...POPOVER,
            result: { success: false, message: 'ALSA device not detected by system' } });
        expect(showToast).not.toHaveBeenCalled();
    });

    // The answer is written into the pop-up that asked, not into the one on screen by then.
    describe('left while the box answers', () => {
        const ANOTHER = { ...POPOVER, portId: 'toslink', portLabel: 'Optical' };

        it.each([
            ['closed, it stays closed', null],
            ['opened for another output, it is not touched', ANOTHER],
        ])('%s', async (_, now) => {
            for (const [send, told] of [
                [() => Promise.resolve({ success: true }), []],
                [() => Promise.reject(new Error('Busy')), [['error', 'Output switch failed', 'Busy']]],
            ]) {
                vi.clearAllMocks();
                let sent;
                apiPost.mockReturnValue(new Promise((resolve) => { sent = resolve; }).then(send));
                const host = el({ _steeringPopover: POPOVER });
                const done = host._callSteeringSwitch('mpd', 'usb');
                await vi.waitFor(() => expect(apiPost).toHaveBeenCalled());
                host._steeringPopover = now;
                sent();
                await done;
                expect(host._steeringPopover).toBe(now);
                expect(showToast.mock.calls).toEqual(told);     // a refusal is not lost with the pop-up
            }
        });
    });

    // Moved, the AirPlay receiver restarts: the diagram asks first, as the Outputs tab does.
    // It is `shairport-sync` here.
    describe('AirPlay, asked first', () => {
        it('says nothing to the core until the answer, then moves it once', async () => {
            let answer;
            showConfirm.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
            apiPost.mockResolvedValue({ success: true });
            const host = el({ _steeringPopover: POPOVER });
            const done = host._callSteeringSwitch('shairport-sync', 'usb');
            // The buttons of the pop-up are held meanwhile.
            expect(host._steeringPopover.loading).toBe('shairport-sync');
            await Promise.resolve();
            expect(showConfirm).toHaveBeenCalledTimes(1);
            expect(apiPost).not.toHaveBeenCalled();

            answer(true);
            await done;
            expect(apiPost.mock.calls).toEqual([
                ['/steering/switch-output', { service: 'shairport-sync', output: 'usb' }, false]]);
            expect(host._steeringPopover).toMatchObject({ loading: null, result: { success: true } });
        });

        it('declined: nothing is sent, and the pop-up is as it was', async () => {
            showConfirm.mockResolvedValue(false);
            const host = el({ _steeringPopover: POPOVER });
            await host._callSteeringSwitch('shairport-sync', 'usb');
            expect(apiPost).not.toHaveBeenCalled();
            expect(host._steeringPopover).toEqual(POPOVER);
        });
    });

    /** Press a service's button in the pop-up of the USB output: MPD and AirPlay play on
     * it, HQPlayer on another — unless told otherwise of the one pressed. */
    const press = async (service, told) => {
        const onUsb = { status: 'active', current_output: 'usb', current_device: 'hw:CARD=DAC,DEV=0' };
        const elsewhere = { status: 'active', current_output: 'toslink', current_device: 'hw:CARD=PCH,DEV=1' };
        const services = [
            { id: 'mpd', label: 'MPD', ...onUsb },
            { id: 'shairport-sync', label: 'AirPlay', ...onUsb },
            { id: 'hqplayerd', label: 'HQPlayer Embedded', ...elsewhere },
        ].map((listed) => (listed.id === service ? { ...listed, ...told } : listed));
        const popover = { ...POPOVER, screenX: 0, screenY: 0, deviceId: 'dev1' };
        const host = el({ _steeringPopover: popover, _closeSteeringPopover() {},
            pipeline: { nodes: [{ id: 'dev1', internal_services: services }] } });
        const rows = host._renderSteeringPopover().values.find(Array.isArray);
        const button = rows[services.findIndex(({ id }) => id === service)].values
            .find((value) => value?.strings?.[0].includes('steering-svc-btn'));
        await button.values.find((value) => typeof value === 'function')();
        return { before: popover, now: host._steeringPopover };
    };

    // Nothing plays through it: there is no music to cut, and nothing to ask.
    it.each([
        ['AirPlay stopped', 'shairport-sync', { status: 'inactive', current_output: 'toslink' }],
        ['HQPlayer stopped', 'hqplayerd', { status: 'inactive' }],
        ['HQPlayer off as the output: its file names no sound card', 'hqplayerd',
            { current_output: null, current_device: null }],
    ])('without a question where it cuts nothing: %s', async (_, service, told) => {
        apiPost.mockResolvedValue({ success: true });
        const { now } = await press(service, told);
        expect(showConfirm).not.toHaveBeenCalled();
        expect(apiPost.mock.calls).toEqual([
            ['/steering/switch-output', { service, output: 'usb' }, false]]);
        expect(now).toMatchObject({ loading: null, result: { success: true } });
    });

    it('HQPlayer on a sound card no port of the chain stands for is asked first', async () => {
        showConfirm.mockResolvedValue(false);
        await press('hqplayerd', { current_output: null });
        expect(showConfirm).toHaveBeenCalledOnce();
        expect(apiPost).not.toHaveBeenCalled();
    });

    // Sent there again, AirPlay or HQPlayer would restart all the same, and the music be cut
    // for nothing.
    describe('onto the output it is on already', () => {
        it('nothing is asked nor sent, and the pop-up says why', async () => {
            const { before, now } = await press('shairport-sync');
            expect(showConfirm).not.toHaveBeenCalled();
            expect(apiPost).not.toHaveBeenCalled();
            expect(now).toEqual({ ...before,
                result: { success: true, message: 'Already on this output' } });
        });

        it('one that is on another is asked, and sent', async () => {
            showConfirm.mockResolvedValue(true);
            apiPost.mockResolvedValue({ success: true });
            await press('hqplayerd');
            expect(showConfirm).toHaveBeenCalledOnce();
            expect(apiPost.mock.calls).toEqual([
                ['/steering/switch-output', { service: 'hqplayerd', output: 'usb' }, false]]);
        });

        it('MPD is sent all the same: it takes the music back from a network speaker', async () => {
            apiPost.mockResolvedValue({ success: true });
            await press('mpd');
            expect(apiPost).toHaveBeenCalledOnce();
        });
    });
});

describe('the steering pop-up lists the services the core can move', () => {
    const SERVICES = [
        { id: 'mpd', label: 'MPD', steerable: true },
        { id: 'networkaudiod', label: 'HQPlayer NAA', steerable: false },
        { id: 'roonbridge', label: 'Roon Bridge', steerable: true },
    ];

    it('leaves out a service whose output AG cannot change — the NAA', () => {
        expect(steerableServices(SERVICES).map(s => s.id)).toEqual(['mpd', 'roonbridge']);
    });

    it('lists every service when the core does not say (an older core)', () => {
        const unsaid = SERVICES.map(({ steerable, ...rest }) => rest);
        expect(steerableServices(unsaid)).toHaveLength(3);
        expect(steerableServices(undefined)).toEqual([]);
    });

    it('renders without the NAA', () => {
        const node = { ...NODE, internal_services: SERVICES };
        const host = el({
            pipeline: { nodes: [node] },
            _steeringPopover: {
                portId: 'p1', portLabel: 'Port 1', screenX: 100, screenY: 100,
                deviceId: 'dev1', loading: null, result: null, node,
            },
            _closeSteeringPopover() {},
        });
        const rendered = JSON.stringify(host._renderSteeringPopover());
        expect(rendered).toContain('Roon Bridge');
        expect(rendered).not.toContain('HQPlayer NAA');
    });
});

describe('the node detail panel renders', () => {
    const open = (node) => el({
        pipeline: { nodes: [node] },
        _selectedNode: node,
        _closeNodeDetail() {},
    });

    it('for an active node — the branch that threw', () => {
        // Active is the case that carries the box-shadow, and the box-shadow held the
        // undefined name. An inactive node never reached it, which is why clicking around
        // could look fine right up until it did not.
        expect(() => open(NODE)._renderNodeDetailPanel()).not.toThrow();
    });

    it('for an inactive node', () => {
        expect(() => open({ ...NODE, status: 'idle' })._renderNodeDetailPanel()).not.toThrow();
    });

    it('for a node with no manufacturer or model', () => {
        expect(() => open({ id: 'n', name: 'n', status: 'active', type: 'sink' })._renderNodeDetailPanel())
            .not.toThrow();
    });

    it("writes Roon's track on the server in the player's own words", () => {
        const server = (nowPlaying) => JSON.stringify(open({
            id: 'music_server_01', name: 'Mac mini', status: 'active', type: 'device',
            device_type: 'server', metadata: { now_playing: { title: 'So What', ...nowPlaying } },
        })._renderNodeDetailPanel());
        expect(server({ source_format: '44.1kHz' })).toContain('44.1kHz');
        // The codec it once showed there was a guess: no field of the block stands for it.
        expect(server({ format: 'FLAC' })).not.toContain('FLAC');
    });

    /** The panel of a streamer one of whose services plays this. */
    const streamer = (playing) => JSON.stringify(open({
        id: 'streamer_01', name: 'Music Streamer', status: 'active', type: 'device',
        device_type: 'streamer',
        internal_services: [{ id: 'roonserver', label: 'Roon Server', status: 'active' }],
        metadata: { service_now_playing: { roonserver: { title: 'Seul', artist: '-M-', ...playing } } },
    })._renderNodeDetailPanel());

    it("writes the format of what the box's Roon Server plays in another room beside its track", () => {
        expect(streamer({ source_format: 'ALAC | 16bit | 44.1kHz' })).toContain('ALAC | 16bit | 44.1kHz');
    });

    it('writes a resolution as the signal path does, its decimal kept', () => {
        // It read "16bit/44kHz".
        expect(streamer({ sample_bits: 16, sample_rate: 44100 })).toContain('"16bit / 44.1kHz"');
        expect(streamer({ sample_bits: 16 })).not.toContain('16bit');
    });
});

describe('a network connection\'s figures, at the click', () => {
    const WIFI = { id: 'wifi', label: 'Wi-Fi', connector: 'antenna', active: true, wifi_ssid: 'Home',
        wifi_rssi: -58, speed_mbps: 90 };
    const WIRED = { id: 'ethernet', label: 'Ethernet', connector: 'rj45', active: true, speed_mbps: 1000 };
    /** The pipeline of a box with these connections, as the core sends it. */
    const box = (second, ...interfaces) => ({
        timestamp: `2026-12-31T15:30:${second}Z`,
        nodes: [{ id: 'streamer_01', name: 'Streamer', status: 'active', type: 'device', network_interfaces: interfaces }],
    });
    const shown = (...interfaces) => el({ pipeline: box('01', ...interfaces), _selectedNode: null });
    const click = (diagram, ni) => diagram._openNetworkPopover(
        { ni, nodeId: 'streamer_01', nodeName: 'Streamer', screenX: 10, screenY: 10 });
    /** What the core answers to the next reading; the diagram takes it as a live update. */
    const coreSays = (diagram, pipeline) => {
        apiGet.mockResolvedValueOnce(pipeline);
        window.addEventListener('audio-pipeline-update',
            (event) => { diagram.pipeline = event.detail; }, { once: true });
    };

    beforeEach(() => apiGet.mockReset());

    it('are read again over Wi-Fi: the core sends no pipeline for a rate that fell', async () => {
        const diagram = shown(WIFI);
        coreSays(diagram, box('09', { ...WIFI, wifi_rssi: -60, speed_mbps: 24 }));
        click(diagram, WIFI);
        expect(flat(diagram._renderNetworkPopover())).toContain('90 Mbps');
        await vi.waitFor(() => expect(flat(diagram._renderNetworkPopover())).toContain('24 Mbps'));
        expect(flat(diagram._renderNetworkPopover())).toContain('-60 dBm');
        expect(apiGet).toHaveBeenCalledExactlyOnceWith('/audio_pipeline/current');
    });

    it('are read again for the device\'s panel too, as it opens and not as it closes', async () => {
        const diagram = shown(WIRED, WIFI);
        coreSays(diagram, box('09', WIRED, { ...WIFI, speed_mbps: 24 }));
        diagram._toggleNodeDetail('streamer_01');
        await vi.waitFor(() => expect(flat(diagram._renderNodeDetailPanel())).toContain('24 Mbps'));
        diagram._toggleNodeDetail('streamer_01');
        expect(apiGet).toHaveBeenCalledTimes(1);
    });

    it('are those held for a wired one: the core sends the pipeline when its speed changes', () => {
        const diagram = shown(WIRED, WIFI);
        click(diagram, WIRED);
        expect(flat(diagram._renderNetworkPopover())).toContain('1000 Mbps');
        expect(apiGet).not.toHaveBeenCalled();
    });

    it('stay as clicked when the connection has gone since', async () => {
        const diagram = shown(WIFI);
        coreSays(diagram, box('09'));
        click(diagram, WIFI);
        await vi.waitFor(() => expect(diagram.pipeline).toEqual(box('09')));
        expect(flat(diagram._renderNetworkPopover())).toContain('-58 dBm');
    });

    it('stay as they were when the core cannot be read', async () => {
        const said = vi.spyOn(console, 'error').mockImplementation(() => {});
        const diagram = shown(WIFI);
        apiGet.mockRejectedValueOnce(new Error('unreachable'));
        click(diagram, WIFI);
        await vi.waitFor(() => expect(said).toHaveBeenCalledOnce());
        said.mockRestore();
        expect(flat(diagram._renderNetworkPopover())).toContain('90 Mbps');
    });
});

describe('the window that moves a service can be read in every theme', () => {
    // Its colours are the theme's, whose text colours are held to 4.5:1 (colors.test.js).
    const own = AgAudioPipeline.styles.map((s) => s.cssText ?? s.strings.join('')).join('\n');

    it('takes every one of its colours from the theme', () => {
        const rules = cssRules(own).filter(({ selectors }) => selectors.some((s) => s.includes('.steering-')));
        expect(rules.length).toBeGreaterThan(12);
        for (const { selectors, body } of rules) {
            expect(body, selectors[0]).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i);
        }
        for (const selector of ['.steering-popover-header', '.steering-svc-btn']) {
            expect(cssRuleBody(own, selector)).toMatch(/(?<![-\w])color: var\(--accent-primary-text\);/);
        }
    });

    it('and the dot of a service, but for the colour of its own that the core gives it', () => {
        const service = { id: 'svc1', label: 'MPD', current_output: 'p1', flow_color: '#10b981' };
        const dot = (listed, portId) => flat(el({
            pipeline: { nodes: [{ ...NODE, internal_services: [listed] }] },
            _steeringPopover: { portId, portLabel: 'Port', deviceId: 'dev1', loading: null, result: null,
                node: NODE, screenX: 0, screenY: 0 },
            _closeSteeringPopover() {},
        })._renderSteeringPopover()).match(/steering-svc-dot" style="background: ([^;]+);/)[1];
        expect(dot(service, 'p1')).toBe('#10b981');
        expect(dot({ ...service, flow_color: null }, 'p1')).toBe('var(--color-success)');
        expect(dot(service, 'another')).toBe('var(--text-tertiary)');
    });

    it.each(['success', 'error'])('says how it went in the app\'s own colours: %s', (state) => {
        const body = cssRuleBody(own, `.steering-result.${state}`);
        expect(body).toMatch(new RegExp(`\\bcolor: var\\(--color-${state}-text\\);`));
        expect(body).toMatch(new RegExp(`background: var\\(--color-${state}-bg\\);`));
    });
});

describe('the press on a touch screen reaches the diagram\'s buttons', () => {
    // Its zoom, FIT, RESET, LEGEND, MINIMAP and NETWORK buttons showed nothing under the
    // finger: the page's sheets do not reach a shadow root. It adopts the rule's one file.
    it('carries css/components/press.css as is', () => {
        const file = readStylesheet('css', 'components', 'press.css');
        const adopted = AgAudioPipeline.styles.map((s) => s.cssText).filter(Boolean);
        expect(adopted).toContain(file);
        expect(file).toMatch(/@media \(hover: none\) and \(pointer: coarse\)/);
    });
});

describe('the small buttons\' box reaches the diagram\'s buttons', () => {
    // It restated the box in its own rules until 2026-10-14: a change of the shared size
    // would have left the diagram behind. It adopts the rule's one file instead.
    it('carries css/components/compact-box.css as is, before its own rules, so its corners win', () => {
        const file = readStylesheet('css', 'components', 'compact-box.css');
        // An adopted file is unsafeCSS text; the component's own block, a css`` template.
        const sheets = AgAudioPipeline.styles.map((s) => s.cssText ?? s.strings.join(''));
        const at = sheets.indexOf(file);
        expect(at).toBeGreaterThanOrEqual(0);
        expect(file).toMatch(/\.zoom-btn\s*\{/);
        expect(sheets.findIndex((text) => /\.zoom-btn\s*\{[^}]*--radius-pipeline/.test(text))).toBeGreaterThan(at);
    });
});

describe('an output outside your chain in the diagram: a network speaker, a Roon zone', () => {
    const device = (id, device_type, extra = {}) => ({
        id, name: id, type: 'device', device_type, status: 'active', ...extra,
    });
    const pipeline = (...added) => ({
        nodes: [
            device('streamer_01', 'streamer'),
            device('dac_01', 'converter'),
            device('speakers_01', 'output'),
            ...added.map(type => device(type, 'output', { metadata: { topology_type: type } })),
        ],
        links: [],
    });
    const positionsOf = (p) => {
        const diagram = el({ pipeline: p, nodePositions: {}, showAnalogSources: true,
                             showControllers: true });
        diagram.render();
        return diagram._currentAutoPositions;
    };

    it('is told apart by the mark the core puts on it', () => {
        expect(isAddedOutputNode({ metadata: { topology_type: 'network_speaker' } })).toBe(true);
        expect(isAddedOutputNode({ metadata: { topology_type: 'roon_zone' } })).toBe(true);
        expect(isAddedOutputNode({ metadata: { topology_type: 'output' } })).toBe(false);
        expect(isAddedOutputNode(null)).toBe(false);
    });

    it.each(['network_speaker', 'roon_zone'])(
        'sits under the converters, apart from the chain you described (%s)', (added) => {
            const without = positionsOf(pipeline());
            const withIt = positionsOf(pipeline(added));
            // Your speakers keep their place: what is added is not in their column.
            expect(withIt.speakers_01).toEqual(without.speakers_01);
            expect(withIt.dac_01).toEqual(without.dac_01);
            // Under the converter, at the foot of the canvas: its link goes down from the
            // streamer, not across the converter and the amplifier.
            expect(withIt[added].x).toBe(withIt.dac_01.x);
            expect(withIt[added].y).toBeGreaterThan(withIt.dac_01.y);
        });

    it('leaves room for both: Roon in another room, a speaker chosen for the queue', () => {
        const at = positionsOf(pipeline('network_speaker', 'roon_zone'));
        // A device without services is 83 high (its header and one port).
        expect(Math.abs(at.network_speaker.y - at.roon_zone.y)).toBeGreaterThan(83);
    });
});
