/**
 * Unit tests for output-switch.js — what is said around the move of an output.
 *
 * Moving AirPlay restarts its receiver and cuts the phone that plays to it; the box's own
 * HQPlayer restarts too. The library's Outputs tab, the audio pipeline's diagram, the list
 * beside it, which a phone shows alone, and the Guided view of the Config tab ask the same
 * question first, and tell a move the box refused. Both live in one place, and the last
 * tests hold every file that moves an output to them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('./ui-helpers.js', () => ({ showConfirm: vi.fn(), showToast: vi.fn() }));
vi.mock('./api.js', () => ({ apiGet: vi.fn() }));   // library-constants loads it

import { showConfirm, showToast } from './ui-helpers.js';
import {
    confirmOutputSwitch, mayBePlaying, restartsToMove, tellSwitchFailed,
} from './output-switch.js';

const JS = path.dirname(fileURLToPath(import.meta.url));

describe('confirmOutputSwitch', () => {
    beforeEach(() => vi.clearAllMocks());

    it.each(['airplay', 'shairport-sync', 'shairport_sync', 'hqplayerd'])(
        'asks before a service that restarts is moved, whichever name it goes by: %s', async (service) => {
            showConfirm.mockResolvedValueOnce(true);
            expect(await confirmOutputSwitch(service)).toBe(true);
            showConfirm.mockResolvedValueOnce(false);
            expect(await confirmOutputSwitch(service)).toBe(false);
            expect(showConfirm).toHaveBeenCalledTimes(2);
            expect(restartsToMove(service)).toBe(true);
        });

    // Restarted, HQPlayer has lost its playlist: Play alone brings nothing back.
    it.each([
        ['airplay', 'Switch AirPlay output?', /restarts the receiver and will interrupt any AirPlay playback/],
        ['hqplayerd', 'Switch HQPlayer output?', /restarts .* will stop, and you will need to start the music again/],
    ])('says what is cut, and names the move on its button: %s', async (service, title, message) => {
        showConfirm.mockResolvedValue(true);
        await confirmOutputSwitch(service);
        expect(showConfirm.mock.calls).toEqual([
            [title, expect.stringMatching(message), { okLabel: 'Switch', cancelLabel: 'Cancel' }]]);
    });

    // `hqplayer`: the output AG's queue goes to, which the tab names `hqplayerd` when it is
    // the box's own. One on the network restarts nothing.
    it.each(['mpd', 'upmpdcli', 'roonbridge', 'mono-sgen', 'hqplayer'])(
        'lets %s move without a question', async (service) => {
            expect(await confirmOutputSwitch(service)).toBe(true);
            expect(showConfirm).not.toHaveBeenCalled();
            expect(restartsToMove(service)).toBe(false);
        });
});

describe('mayBePlaying', () => {
    const CARD = 'hw:CARD=Abacus,DEV=0';

    it.each([
        ['a service that runs', 'airplay', 'active', CARD, true],
        ['under its other name', 'shairport-sync', 'active', CARD, true],
        ['its state not known', 'airplay', null, CARD, true],
        ['its file naming no device: it plays on the default one', 'airplay', 'active', null, true],
        ['stopped', 'shairport-sync', 'inactive', CARD, false],
        ['failed', 'airplay', 'failed', CARD, false],
        ['HQPlayer on a sound card', 'hqplayerd', 'active', CARD, true],
        // Never set up, or switched off as the output: it is given the one chosen later.
        ['HQPlayer on none', 'hqplayerd', 'active', null, false],
        ['HQPlayer stopped', 'hqplayerd', 'inactive', CARD, false],
    ])('%s', (_, service, status, device, may) => {
        expect(mayBePlaying(service, status, device)).toBe(may);
    });
});

describe('tellSwitchFailed', () => {
    beforeEach(() => vi.clearAllMocks());

    it.each([
        [new Error('ALSA device not detected by system'), 'ALSA device not detected by system'],
        [new Error(), 'Could not switch output'],
    ])('says why, when the box gives a reason: %s', (error, message) => {
        const told = vi.spyOn(console, 'error').mockImplementation(() => {});
        tellSwitchFailed(error);
        expect(showToast.mock.calls).toEqual([['error', 'Output switch failed', message]]);
        expect(told).toHaveBeenCalledOnce();
        told.mockRestore();
    });
});

describe('every place that moves an output', () => {
    /** The two routes in the code: the comments write them without quotes. */
    const ROUTE = /['"`]\/(?:steering\/switch-output|audio-stack\/output)\b/g;
    const sources = fs.readdirSync(JS, { recursive: true })
        .filter((file) => file.endsWith('.js') && !/\.(test|stories)\.js$/.test(file))
        .map((file) => [file, fs.readFileSync(path.join(JS, file), 'utf8')]);
    const movers = sources.filter(([, code]) => code.search(ROUTE) > -1);

    it('is found: the Outputs tab, the diagram, the list beside it and the Guided view', () => {
        expect(movers.map(([file]) => path.basename(file)).sort()).toEqual([
            'ag-audio-pipeline.js', 'ag-guided-config.js', 'ag-library-outputs.js',
            'ag-mobile-pipeline.js']);
    });

    // The Guided view applies other settings in the same press, and tells their failures.
    it.each(movers)('%s says so when it was not moved', (file, code) => {
        expect(code).toContain(file.endsWith('ag-guided-config.js') ? 'handleError(e' : 'tellSwitchFailed(');
    });

    it.each(movers)('%s asks first', (_, code) => {
        expect(code.match(ROUTE), 'one request, so that one question covers it').toHaveLength(1);
        const asked = code.indexOf('await confirmOutputSwitch(');
        expect(asked, 'confirmOutputSwitch is never awaited').toBeGreaterThan(-1);
        expect(asked).toBeLessThan(code.search(ROUTE));
    });
});
