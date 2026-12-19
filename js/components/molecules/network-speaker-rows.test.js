/**
 * Unit tests for network-speaker-rows.js — the rows the network speakers' cards share.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('lit', () => ({
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../ag-icons.js', () => ({ iconWifi: 'WIFI' }));
vi.mock('../atoms/ag-status-indicator.js', () => ({}));
vi.mock('./ag-volume-popover.js', () => ({}));

import {
    AUDIO_OUTPUT_CHANGED, announceOutputChange, speakerRowState, speakerHeader,
    activeSpeakerCard, inUseSpeakerCard, idleSpeakerCard, scanButton, noneFound,
} from './network-speaker-rows.js';

/** Whether a template binds anything a tap would call. */
const tappable = tpl => tpl.values.some(v => typeof v === 'function');

function str(tpl) {
    if (tpl == null) return '';
    if (Array.isArray(tpl)) return tpl.map(str).join('');
    if (typeof tpl !== 'object') return String(tpl);
    const parts = tpl.strings ?? [];
    const vals  = tpl.values ?? [];
    let out = '';
    parts.forEach((s, i) => { out += s; if (i < vals.length) out += str(vals[i]); });
    return out;
}

describe('speakerRowState', () => {
    it.each([
        [{ active: true, reachable: true, transportState: 'PAUSED_PLAYBACK' },
         { desc: 'paused playback', state: 'up', label: 'Active' }],
        [{ active: true, reachable: true, transportState: null },
         { desc: 'idle', state: 'up', label: 'Active' }],
        [{ active: true, reachable: false, transportState: 'PLAYING' },
         { desc: 'reconnecting…', state: 'pending', label: 'Reconnecting' }],
        // Not selected: nothing said of it. The core reports every speaker but the selected
        // one unreachable, on or not — "offline" was said of speakers playing next door.
        [{ active: false, reachable: true, transportState: null },
         { desc: '', state: 'down', label: 'Idle' }],
        [{ active: false, reachable: false, transportState: 'PLAYING' },
         { desc: '', state: 'down', label: 'Idle' }],
    ])('%o reads as %o', (speaker, expected) => {
        expect(speakerRowState(speaker)).toEqual(expected);
    });
});

describe('the rows', () => {
    it('a header names the speaker, or says it is switching', () => {
        const row = { icon: '', name: 'Salon', desc: 'playing', state: 'up', label: 'Active' };
        expect(str(speakerHeader({ ...row, switching: false }))).toContain('Salon');
        expect(str(speakerHeader({ ...row, switching: true }))).toContain('Switching…');
    });

    it('a header has the line under the name only when there is something to say', () => {
        const row = { icon: '', name: 'Salon', state: 'down', label: 'Idle', switching: false };
        expect(str(speakerHeader({ ...row, desc: 'playing' }))).toContain('<div class="lib-hqp-desc">playing</div>');
        expect(str(speakerHeader({ ...row, desc: '' }))).not.toContain('<div class="lib-hqp-desc">');
    });

    it('the volume shows only for a reachable speaker that has one', () => {
        const base = { header: '', onDisconnect: () => {}, onVolumeChange: () => {} };
        expect(str(activeSpeakerCard({ ...base, reachable: true, volume: 20 }))).toContain('ag-volume-popover');
        expect(str(activeSpeakerCard({ ...base, reachable: false, volume: 20 }))).not.toContain('ag-volume-popover');
        expect(str(activeSpeakerCard({ ...base, reachable: true, volume: null }))).not.toContain('ag-volume-popover');
    });

    it('Disconnect does not reach the card under it', () => {
        const onDisconnect = vi.fn();
        const tpl = activeSpeakerCard({ header: '', onDisconnect, reachable: false, volume: null,
                                        onVolumeChange: () => {} });
        const click = str(tpl) && tpl.values.find(v => typeof v === 'function');
        const event = { stopPropagation: vi.fn() };
        click(event);
        expect(event.stopPropagation).toHaveBeenCalled();
        expect(onDisconnect).toHaveBeenCalled();
    });

    it('the selected speaker in Manage is shown, and offers nothing: Disconnect is the Outputs tab\'s', () => {
        const tpl = inUseSpeakerCard('HEADER');
        const out = str(tpl);
        expect(out).toContain('HEADER');
        expect(out).toContain('lib-hqp-card connected');
        expect(out).not.toContain('Disconnect');
        expect(tappable(tpl)).toBe(false);
    });

    it('a known speaker in the Outputs tab is a row a tap selects, with nothing to swipe', () => {
        const onSelect = vi.fn();
        const tpl = idleSpeakerCard({ header: 'HEADER', id: 'cast-1', switching: false, onSelect });
        const out = str(tpl);
        expect(out).toContain('HEADER');
        expect(out).toContain('lib-rdr-row');
        expect(out).not.toContain('ag-swipe-wrap');
        tpl.values.find(v => typeof v === 'function')();
        expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('a speaker being switched to takes no second tap', () => {
        const tpl = idleSpeakerCard({ header: '', id: 'cast-1', switching: true, onSelect: vi.fn() });
        expect(tappable(tpl)).toBe(false);
    });

    it('a known speaker in Manage is swiped away, and a tap sends nothing there', () => {
        const swipe = { swiping: false, styleFor: () => '' };
        const tpl = idleSpeakerCard({ header: 'HEADER', swipe, id: 'cast-1', switching: false });
        const out = str(tpl);
        expect(out).toContain('HEADER');
        expect(out).toContain('ag-swipe-wrap');
        expect(out).not.toContain('lib-rdr-row');
        expect(tappable(tpl)).toBe(false);
    });

    it('the end of a swipe is not taken for a tap', () => {
        const onSelect = vi.fn();
        const tpl = idleSpeakerCard({ header: '', swipe: { swiping: true }, id: 'x', switching: false, onSelect });
        tpl.values.find(v => typeof v === 'function')();
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('the search button says what it searches, or that it is searching', () => {
        expect(str(scanButton({ scanning: false, label: 'Scan Cast speakers', onScan: () => {} })))
            .toContain('Scan Cast speakers');
        expect(str(scanButton({ scanning: true, label: 'Scan Cast speakers', onScan: () => {} })))
            .toContain('Scanning…');
    });

    it('nothing found is one line', () => {
        expect(str(noneFound('No Cast speaker found'))).toContain('No Cast speaker found');
    });
});

describe('announceOutputChange', () => {
    it('dispatches the event both cards listen to', () => {
        const heard = vi.fn();
        window.addEventListener(AUDIO_OUTPUT_CHANGED, heard);
        announceOutputChange();
        window.removeEventListener(AUDIO_OUTPUT_CHANGED, heard);
        expect(heard).toHaveBeenCalledTimes(1);
    });
});
