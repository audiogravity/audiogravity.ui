/**
 * Unit tests for js/core/box-notice.js — what the box has to say on its own, as a toast.
 *
 * The events are the core's (`usb_drive`: modules/audio_app_config/usb_drives.py;
 * `hqplayer_queue`: modules/hqplayer/service.py), words included: the app shows them as
 * they come, and only guards against an event it cannot show.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../ui-helpers.js', () => ({ showToast: vi.fn() }));

import { showToast } from '../ui-helpers.js';
import { showBoxNotice } from './box-notice.js';

/** One `usb_drive` event as the core sends it: the library's drive, mounted and read. */
function notice(overrides = {}) {
    return {
        event: 'added',
        level: 'success',
        title: 'USB drive mounted',
        message: 'Micron CT2000X6SSD9 is mounted — your music library is available.',
        url: '/index.html#library',
        drive: 'Micron CT2000X6SSD9',
        ...overrides,
    };
}

beforeEach(() => { showToast.mockClear(); localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('a notice of the box', () => {
    it('is shown as the core words it', () => {
        expect(showBoxNotice(notice(), 'USB drive')).toBe(true);
        expect(showToast).toHaveBeenCalledWith('success', 'USB drive mounted',
            'Micron CT2000X6SSD9 is mounted — your music library is available.');
    });

    it.each(['success', 'info', 'warning', 'error'])('keeps the kind %s', (level) => {
        showBoxNotice(notice({ level }), 'USB drive');
        expect(showToast.mock.calls[0][0]).toBe(level);
    });

    it('shows an unknown kind as info rather than not at all', () => {
        showBoxNotice(notice({ level: 'critical' }), 'USB drive');
        expect(showToast.mock.calls[0][0]).toBe('info');
    });

    it('has a title even when the core sent none', () => {
        showBoxNotice(notice({ title: '' }), 'USB drive');
        expect(showToast.mock.calls[0][1]).toBe('USB drive');
    });

    it.each([
        ['nothing', undefined],
        ['null', null],
        ['a string', 'USB drive mounted'],
        ['no words at all', { level: 'info', title: ' ', message: '' }],
        ['words that are not text', { level: 'info', title: 42, message: {} }],
    ])('shows nothing for %s', (_, data) => {
        expect(showBoxNotice(data, 'USB drive')).toBe(false);
        expect(showToast).not.toHaveBeenCalled();
    });
});

describe('a notice the core sends again to every stream that opens', () => {
    /** One `hqplayer_queue` event as the core sends it. */
    const missing = (id, titles = 'A, B') => ({
        id, level: 'warning', title: 'HQPlayer queue',
        message: `HQPlayer could not open 2 of 60 tracks: ${titles}.`,
    });

    it('is shown once, and the next one too', () => {
        expect(showBoxNotice(missing('1798300000000000001'), 'HQPlayer queue')).toBe(true);
        expect(showBoxNotice(missing('1798300000000000001'), 'HQPlayer queue')).toBe(false);
        // Too close for two numbers that long to differ in JavaScript: they are strings.
        expect(showBoxNotice(missing('1798300000000000002', 'C, D'), 'HQPlayer queue')).toBe(true);
        expect(showToast).toHaveBeenCalledTimes(2);
    });

    it('is not shown again by a page opened later, nor by another tab', async () => {
        showBoxNotice(missing('1798300000000000003'), 'HQPlayer queue');
        vi.resetModules();
        const reopened = await import('./box-notice.js');
        expect(reopened.showBoxNotice).not.toBe(showBoxNotice);
        expect(reopened.showBoxNotice(missing('1798300000000000003'), 'HQPlayer queue')).toBe(false);
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(reopened.showBoxNotice(missing('1798300000000000004'), 'HQPlayer queue')).toBe(true);
        // Back on the first page, which was hidden while the other one showed it.
        expect(showBoxNotice(missing('1798300000000000004'), 'HQPlayer queue')).toBe(false);
    });

    it('is shown once by a browser that stores nothing', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
        expect(showBoxNotice(missing('1798300000000000005'), 'HQPlayer queue')).toBe(true);
        expect(showBoxNotice(missing('1798300000000000005'), 'HQPlayer queue')).toBe(false);
    });

    it('leaves one without a name shown each time: a drive plugged in again', () => {
        expect(showBoxNotice(notice(), 'USB drive')).toBe(true);
        expect(showBoxNotice(notice(), 'USB drive')).toBe(true);
    });
});
