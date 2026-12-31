import { describe, it, expect } from 'vitest';
import { sameSettings, withOwnChanges } from './systemd-settings.js';

/** As `GET /services/{unit}/properties` gives them: null for what is not set. */
const OPENED = { nice: -10, cpu_affinity: '2', cpu_weight: 100, memory_max: null, io_accounting: true, ip_accounting: null };

describe('sameSettings', () => {
    it('says so of two readings of the same settings', () => {
        expect(sameSettings(OPENED, { ...OPENED })).toBe(true);
    });

    it('sees one field changed, set or removed', () => {
        expect(sameSettings(OPENED, { ...OPENED, cpu_affinity: '3' })).toBe(false);
        expect(sameSettings(OPENED, { ...OPENED, memory_max: '2G' })).toBe(false);
        expect(sameSettings(OPENED, { ...OPENED, nice: null })).toBe(false);
    });

    it('sees a switch turned on or off', () => {
        expect(sameSettings(OPENED, { ...OPENED, io_accounting: false })).toBe(false);
        expect(sameSettings(OPENED, { ...OPENED, ip_accounting: true })).toBe(false);
    });

    it('takes unset, empty and switched off for the same, as the editor shows them', () => {
        // The form gives false for a box left unticked, the core null for one never set.
        expect(sameSettings(OPENED, { ...OPENED, ip_accounting: false, memory_max: '' })).toBe(true);
        const { memory_max: _unset, ...without } = OPENED;
        expect(sameSettings(OPENED, without)).toBe(true);
    });

    it('takes a number and its text for the same, and 0 for a value', () => {
        expect(sameSettings({ nice: 0 }, { nice: '0' })).toBe(true);
        expect(sameSettings({ nice: 0 }, { nice: null })).toBe(false);
    });

    it('sees a field that only one of them names, whichever it is', () => {
        expect(sameSettings({}, { nice: -5 })).toBe(false);
        expect(sameSettings({ nice: -5 }, undefined)).toBe(false);
        expect(sameSettings(undefined, null)).toBe(true);
    });
});

describe('withOwnChanges', () => {
    it('keeps what changed elsewhere, with what the user changed on top', () => {
        const inPlace = { ...OPENED, cpu_affinity: '3', cpu_weight: 200 };
        const typed = { nice: -5, cpu_affinity: '2', cpu_weight: 100, io_accounting: true, ip_accounting: false };
        expect(withOwnChanges(inPlace, OPENED, typed)).toEqual({ ...OPENED, cpu_affinity: '3', cpu_weight: 200, nice: -5 });
    });

    it('shows the user\'s value for a field changed on both sides', () => {
        expect(withOwnChanges({ ...OPENED, nice: -3 }, OPENED, { ...OPENED, nice: -5 }).nice).toBe(-5);
    });

    it('keeps a field the user emptied empty, though the box still has it', () => {
        const { nice: _emptied, ...typed } = OPENED;   // the form leaves an empty field out
        expect(withOwnChanges(OPENED, OPENED, typed).nice).toBeNull();
    });

    it('keeps a box the user unticked unticked', () => {
        expect(withOwnChanges(OPENED, OPENED, { ...OPENED, io_accounting: false }).io_accounting).toBe(false);
    });

    it('follows the box for a field the user left alone, removed there included', () => {
        expect(withOwnChanges({ ...OPENED, nice: null }, OPENED, { ...OPENED, cpu_weight: 200 }))
            .toEqual({ ...OPENED, nice: null, cpu_weight: 200 });
    });

    it('changes neither set it is given', () => {
        const inPlace = Object.freeze({ ...OPENED, cpu_affinity: '3' });
        withOwnChanges(inPlace, Object.freeze({ ...OPENED }), Object.freeze({ ...OPENED, nice: -5 }));
        expect(inPlace.nice).toBe(-10);
    });
});
