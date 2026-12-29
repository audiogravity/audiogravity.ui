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
    AUDIO_OUTPUT_CHANGED, announceOutputChange, speakerRowState, speakerHeader, speakerLine,
    activeSpeakerCard, inUseSpeakerCard, idleSpeakerCard, scanButton, searchOutcome, discoveredSpeakerCard,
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
    // The library's rule: a word only when something happens, or something stands in
    // the way. The row said "Active" of the selected speaker, playing or not, its
    // transport again in lowercase under the name, and "Idle" of every other.
    it.each([
        [{ active: true, reachable: true, transportState: 'PLAYING' },
         { state: 'up', label: 'Playing' }],
        [{ active: true, reachable: true, transportState: 'PAUSED_PLAYBACK' },
         { state: 'down', label: 'Paused' }],
        // A change of track keeps the word: without one there, "Playing" blinked off at
        // every new track.
        [{ active: true, reachable: true, transportState: 'TRANSITIONING' },
         { state: 'up', label: 'Playing' }],
        // At rest: the frame says it is the one chosen.
        [{ active: true, reachable: true, transportState: 'STOPPED' }, { state: '', label: '' }],
        [{ active: true, reachable: true, transportState: 'NO_MEDIA_PRESENT' }, { state: '', label: '' }],
        [{ active: true, reachable: true, transportState: null }, { state: '', label: '' }],
        // The full-screen player's word for a selected speaker the box no longer joins,
        // in steady orange: nothing is under way, as the blinking orange would say.
        [{ active: true, reachable: false, transportState: 'PLAYING' },
         { state: 'warning', label: 'Unreachable' }],
        // Not selected: nothing said of it. The core reports every speaker but the selected
        // one unreachable, on or not — "offline" was said of speakers playing next door.
        [{ active: false, reachable: true, transportState: null }, { state: '', label: '' }],
        [{ active: false, reachable: false, transportState: 'PLAYING' }, { state: '', label: '' }],
    ])('%o reads as %o', (speaker, expected) => {
        expect(speakerRowState(speaker)).toEqual(expected);
    });
});

describe('speakerLine', () => {
    // One line for every card: the UPnP and Cast rows said nothing under the name, and
    // the AirPlay card gave an address only to tell two speakers of one name apart.
    it('says what the speaker is, then its address', () => {
        expect(speakerLine('UPnP', '192.0.2.10')).toBe('UPnP\u00A0· 192.0.2.10');
        expect(speakerLine('Google Cast', '192.0.2.11')).toBe('Google Cast\u00A0· 192.0.2.11');
    });

    it('puts what a card adds between the two', () => {
        expect(speakerLine('AirPlay 2', 'asks for a code', '192.0.2.46'))
            .toBe('AirPlay 2\u00A0· asks for a code\u00A0· 192.0.2.46');
    });

    it('holds each dot to the part before it, so a line that wraps never starts with one', () => {
        // At 320 px the box's own renderer read "UPnP · this device", then "· 192.168.100.200".
        const line = speakerLine('UPnP', 'this device', '192.0.2.20');
        expect(line).not.toMatch(/ ·/);   // no ordinary space, where a line may break, before a dot
        expect(line.split('· ')).toEqual(['UPnP\u00A0', 'this device\u00A0', '192.0.2.20']);
    });

    it.each([
        [['Google Cast', ''], 'Google Cast'],
        [['Google Cast', undefined], 'Google Cast'],
        [['AirPlay', '', '192.0.2.88'], 'AirPlay\u00A0· 192.0.2.88'],
        [['AirPlay', 'not supported', null], 'AirPlay\u00A0· not supported'],
    ])('leaves out a part it does not have, with its separator: %o', (parts, expected) => {
        expect(speakerLine(...parts)).toBe(expected);
    });
});

describe('the rows', () => {
    it('a header names the speaker, or says it is switching', () => {
        const row = { icon: '', name: 'Salon', desc: '', state: 'up', label: 'Playing' };
        expect(str(speakerHeader({ ...row, switching: false }))).toContain('Salon');
        expect(str(speakerHeader({ ...row, switching: true }))).toContain('Switching…');
    });

    it('a header has the line under the name only when there is something to say', () => {
        const row = { icon: '', name: 'Salon', state: '', label: '', switching: false };
        expect(str(speakerHeader({ ...row, desc: 'AirPlay 2' }))).toContain('<div class="lib-hqp-desc">AirPlay 2</div>');
        expect(str(speakerHeader({ ...row, desc: '' }))).not.toContain('<div class="lib-hqp-desc">');
    });

    it('a header has a status only when there is a word to say', () => {
        const row = { icon: '', name: 'Salon', desc: '', switching: false };
        expect(str(speakerHeader({ ...row, state: 'up', label: 'Playing' }))).toContain('<ag-status-indicator');
        expect(str(speakerHeader({ ...row, state: '', label: '' }))).not.toContain('ag-status-indicator');
    });

    it('a speaker a search found carries no word: the list is the result of the search', () => {
        const out = str(discoveredSpeakerCard({ icon: '', name: 'Salon', desc: 'Google Cast', onSelect: () => {} }));
        expect(out).toContain('Salon');
        expect(out).not.toContain('Available');
        expect(out).not.toContain('ag-status-indicator');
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

    it('a search that lists no speaker leaves one line', () => {
        expect(str(searchOutcome('No Cast speaker found'))).toContain('No Cast speaker found');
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
