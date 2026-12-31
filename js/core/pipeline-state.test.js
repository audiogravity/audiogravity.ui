/**
 * Unit tests for pipeline-state.js — the newest pipeline the page knows.
 *
 * The diagram and the list beside it each kept their own copy, and either could go back
 * in time: a reading of the core that came back after a live update, the offline replay
 * of a pipeline saved up to 5 s earlier, a component opened again after updates it had
 * not been there to hear. The diagram's Audio events wrote such steps back as playbacks.
 *
 * Covers:
 * 1. which of two pipelines is the newer, by the time the core computed it
 * 2. the core is read once for the callers of the moment, and not at all once a live
 *    update is held
 * 3. an older pipeline, from either side, never replaces a newer one
 * 4. a failed reading is not kept
 * 5. an output switched, by whoever did it, is told — once, and from no older pipeline
 * 6. the output a service plays on, told apart from none and from a service nobody names
 * 7. a reading asked for again reaches every component, whatever is held
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiGet = vi.fn();
vi.mock('../api.js', () => ({ apiGet: (...args) => apiGet(...args) }));

/** A fresh copy of the module: what it holds is held per page. */
async function fresh() {
    vi.resetModules();
    return import('./pipeline-state.js');
}

/** A live update from the core. */
function live(pipeline) {
    window.dispatchEvent(new CustomEvent('audio-pipeline-update', { detail: pipeline }));
}

const AT = (time) => ({ timestamp: `2026-10-04T13:${time}`, nodes: [] });

beforeEach(() => {
    apiGet.mockReset();
});

describe('the newer of two pipelines', () => {
    it('is the one the core computed later', async () => {
        const { isNewerPipeline } = await fresh();
        expect(isNewerPipeline(AT('39:36.252100'), AT('39:36.146661'))).toBe(true);
        expect(isNewerPipeline(AT('39:36.146661'), AT('39:36.252100'))).toBe(false);
    });

    it('is not the same pipeline come again', async () => {
        const { isNewerPipeline } = await fresh();
        expect(isNewerPipeline(AT('39:36.146661'), AT('39:36.146661'))).toBe(false);
    });

    it('orders a time whose fraction the core left out, at zero, as its value', async () => {
        const { isNewerPipeline } = await fresh();
        expect(isNewerPipeline(AT('39:37'), AT('39:36.999999'))).toBe(true);
        expect(isNewerPipeline(AT('39:36.000001'), AT('39:36'))).toBe(true);
    });

    it('is any pipeline when none is held, or when one has no time to order by', async () => {
        const { isNewerPipeline } = await fresh();
        expect(isNewerPipeline(AT('39:36'), null)).toBe(true);
        expect(isNewerPipeline({ nodes: [] }, AT('39:36'))).toBe(true);
        expect(isNewerPipeline({ timestamp: 'soon', nodes: [] }, AT('39:36'))).toBe(true);
        expect(isNewerPipeline(null, AT('39:36'))).toBe(false);
    });

    it('reads the two ways the core writes universal time as one instant', async () => {
        // "…Z" over REST, "…+00:00" over the stream (read on the dev instance, 2026-10-04).
        const { isNewerPipeline } = await fresh();
        const rest = { timestamp: '2026-10-04T20:14:05.106461Z' };
        const stream = { timestamp: '2026-10-04T20:14:05.106461+00:00' };
        expect(isNewerPipeline(rest, stream)).toBe(false);
        expect(isNewerPipeline(stream, rest)).toBe(false);
        expect(isNewerPipeline({ timestamp: '2026-10-04T20:14:05.106462+00:00' }, rest)).toBe(true);
    });

    it('orders the hour repeated when the clocks go back by when it was', async () => {
        // 25/10 in Paris: 02:55 summer time comes before 02:10 winter time. As text,
        // the second sorted first, and the page held on to the older pipeline.
        const { isNewerPipeline } = await fresh();
        const summer = { timestamp: '2026-10-25T02:55:00.000000+02:00' };
        const winter = { timestamp: '2026-10-25T02:10:00.000000+01:00' };
        expect(isNewerPipeline(winter, summer)).toBe(true);
        expect(isNewerPipeline(summer, winter)).toBe(false);
        // As the core stamps them now, in universal time.
        expect(isNewerPipeline({ timestamp: '2026-10-25T01:10:00Z' },
            { timestamp: '2026-10-25T00:55:00Z' })).toBe(true);
    });
});

describe('the pipeline now', () => {
    it('reads the core once for the callers of the moment', async () => {
        const { currentPipeline } = await fresh();
        let answer;
        apiGet.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));

        const diagram = currentPipeline();
        const list = currentPipeline();
        answer(AT('39:36'));

        expect(await diagram).toEqual(AT('39:36'));
        expect(await list).toBe(await diagram);
        expect(apiGet).toHaveBeenCalledExactlyOnceWith('/audio_pipeline/current');
    });

    it('asks the core nothing once it holds a live update', async () => {
        const { currentPipeline } = await fresh();
        live(AT('40:06'));

        expect(await currentPipeline()).toEqual(AT('40:06'));
        expect(apiGet).not.toHaveBeenCalled();
    });

    it('keeps the live update that arrived while the reading was on its way, if newer', async () => {
        const { currentPipeline } = await fresh();
        let answer;
        apiGet.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));

        const reading = currentPipeline();
        live(AT('40:06'));
        answer(AT('39:36'));

        expect(await reading).toEqual(AT('40:06'));
    });

    it('keeps the reading when it is the newer of the two', async () => {
        // Measured on the dev instance: a reading of 13:39:36.252 against a live update
        // of 13:39:36.146 — two computations overlapping.
        const { currentPipeline } = await fresh();
        let answer;
        apiGet.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));

        const reading = currentPipeline();
        live(AT('39:36.146661'));
        answer(AT('39:36.252100'));

        expect(await reading).toEqual(AT('39:36.252100'));
    });

    it('sets aside an older live update — the offline replay of a saved pipeline', async () => {
        const { currentPipeline } = await fresh();
        live(AT('40:06'));
        live(AT('39:58'));

        expect(await currentPipeline()).toEqual(AT('40:06'));
    });

    it('keeps no failure: the next caller reads the core again', async () => {
        const { currentPipeline } = await fresh();
        apiGet.mockRejectedValueOnce(new Error('offline'));
        await expect(currentPipeline()).rejects.toThrow('offline');

        apiGet.mockResolvedValueOnce(AT('39:36'));
        expect(await currentPipeline()).toEqual(AT('39:36'));
        expect(apiGet).toHaveBeenCalledTimes(2);
    });
});

describe('where the services play', () => {
    it('changes with a service\'s output, on any device', async () => {
        const { outputsSignature } = await fresh();
        const pipeline = (output) => ({ nodes: [
            { id: 'streamer_01', internal_services: [{ id: 'mpd', current_output: output }, { id: 'airplay', current_output: 'usb' }] },
            { id: 'dac_01' },
        ] });
        expect(outputsSignature(pipeline('usb'))).not.toBe(outputsSignature(pipeline('toslink')));
        expect(outputsSignature(pipeline('usb'))).toBe(outputsSignature(pipeline('usb')));
    });

    it('changes between two outputs the audio chain does not describe, which no port names', async () => {
        const { outputsSignature } = await fresh();
        const pipeline = (device) => ({ nodes: [
            { id: 'streamer_01', internal_services: [{ id: 'mpd', current_output: null, current_device: device }] }] });
        expect(outputsSignature(pipeline('hw:CARD=PCH,DEV=0')))
            .not.toBe(outputsSignature(pipeline('hw:CARD=HDMI,DEV=3')));
    });

    it('does not depend on the order the core lists them in', async () => {
        const { outputsSignature } = await fresh();
        const a = { id: 'streamer_01', internal_services: [{ id: 'mpd', current_output: 'usb' }] };
        const b = { id: 'server_01', internal_services: [{ id: 'roon', current_output: 'net' }] };
        expect(outputsSignature({ nodes: [a, b] })).toBe(outputsSignature({ nodes: [b, a] }));
    });

    it('is empty for a pipeline without services, or none', async () => {
        const { outputsSignature } = await fresh();
        expect(outputsSignature({ nodes: [{ id: 'dac_01' }] })).toBe('');
        expect(outputsSignature(null)).toBe('');
    });
});

describe('the output a service plays on', () => {
    const naaOn = (device, time) => ({ ...AT(time), nodes: [{ id: 'dac_01' },
        { id: 'streamer_01', internal_services: [{ id: 'mpd', current_device: 'hw:CARD=PCH,DEV=0' }, device] }] });

    it('is the one the newest pipeline names, null for a service at rest', async () => {
        const { serviceDevice } = await fresh();
        live(naaOn({ id: 'networkaudiod', current_device: 'hw:CARD=PCH,DEV=1' }, '40:01'));
        expect(serviceDevice('networkaudiod')).toBe('hw:CARD=PCH,DEV=1');
        live(naaOn({ id: 'networkaudiod', current_device: null }, '40:02'));
        expect(serviceDevice('networkaudiod')).toBeNull();
        live(naaOn({ id: 'networkaudiod' }, '40:03'));
        expect(serviceDevice('networkaudiod')).toBeNull();
    });

    it('is unknown before the first pipeline, and for a service the chain does not have', async () => {
        const { serviceDevice } = await fresh();
        expect(serviceDevice('networkaudiod')).toBeUndefined();
        live(naaOn({ id: 'roon' }, '40:01'));
        expect(serviceDevice('networkaudiod')).toBeUndefined();
    });
});

describe('an output switched', () => {
    /** The pipeline of a moment, MPD set on an output. */
    const mpdOn = (output, time) => ({
        ...AT(time),
        nodes: [{ id: 'streamer_01', internal_services: [{ id: 'mpd', current_output: output }] }],
    });

    it('is told, and nothing else is: not the first pipeline, nor one published again', async () => {
        const { onOutputsMoved, currentPipeline } = await fresh();
        const held = [];
        onOutputsMoved(async () => held.push(await currentPipeline()));
        live(mpdOn('usb', '40:01'));
        live(mpdOn('usb', '40:31'));
        await Promise.resolve();
        expect(held).toEqual([]);

        live(mpdOn('toslink', '40:35'));
        await vi.waitFor(() => expect(held).toEqual([mpdOn('toslink', '40:35')]));
    });

    it('is not told from an older pipeline: the offline replay puts nothing back', async () => {
        const { onOutputsMoved } = await fresh();
        live(mpdOn('toslink', '40:35'));
        const told = vi.fn();
        onOutputsMoved(told);
        live(mpdOn('usb', '40:31'));
        live(mpdOn('toslink', '40:36'));
        expect(told).not.toHaveBeenCalled();
    });

    it('is told to everyone who asked, until they ask no more', async () => {
        const { onOutputsMoved } = await fresh();
        live(mpdOn('usb', '40:01'));
        const [list, tab] = [vi.fn(), vi.fn()];
        const leave = onOutputsMoved(list);
        onOutputsMoved(tab);
        live(mpdOn('toslink', '40:35'));
        leave();
        live(mpdOn('usb', '40:41'));
        expect([list.mock.calls.length, tab.mock.calls.length]).toEqual([1, 2]);
    });
});

describe('the pipeline read again', () => {
    it('is told to every component, though one is held already', async () => {
        const { currentPipeline, readPipelineAgain } = await fresh();
        live(AT('40:06'));
        apiGet.mockResolvedValueOnce(AT('41:12'));
        const heard = vi.fn();
        window.addEventListener('audio-pipeline-update', heard);

        await readPipelineAgain();

        window.removeEventListener('audio-pipeline-update', heard);
        expect(heard.mock.calls.map(([event]) => event.detail)).toEqual([AT('41:12')]);
        expect(await currentPipeline()).toEqual(AT('41:12'));
        expect(apiGet).toHaveBeenCalledExactlyOnceWith('/audio_pipeline/current');
    });

    it('is one reading for the callers of the moment, told once, and another one later', async () => {
        const { readPipelineAgain } = await fresh();
        const heard = vi.fn();
        window.addEventListener('audio-pipeline-update', heard);
        apiGet.mockResolvedValueOnce(AT('41:12')).mockResolvedValueOnce(AT('42:30'));

        await Promise.all([readPipelineAgain(), readPipelineAgain()]);
        expect([apiGet.mock.calls.length, heard.mock.calls.length]).toEqual([1, 1]);
        await readPipelineAgain();

        window.removeEventListener('audio-pipeline-update', heard);
        expect([apiGet.mock.calls.length, heard.mock.calls.length]).toEqual([2, 2]);
    });

    it('rejects when the core cannot be read, and tells nothing', async () => {
        const { currentPipeline, readPipelineAgain } = await fresh();
        live(AT('40:06'));
        apiGet.mockRejectedValueOnce(new Error('unreachable'));

        await expect(readPipelineAgain()).rejects.toThrow('unreachable');
        expect(await currentPipeline()).toEqual(AT('40:06'));
    });
});
