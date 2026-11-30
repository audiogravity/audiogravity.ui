import { describe, it, expect } from 'vitest';
import { servicesHere, profilesHere } from './services-here.js';

const CONFIG = {
    services: {
        mpd: { label: 'Music Player Daemon', systemd_unit: 'mpd.service' },
        roon: { label: 'Roon Bridge', systemd_unit: 'roonbridge.service' },
        roonserver: { label: 'Roon Server', systemd_unit: 'roonserver.service' },
    },
    profiles: {},
};

describe('servicesHere', () => {
    it('leaves out what the core says cannot run on this box', () => {
        // A Raspberry Pi: Roon publishes no Roon Server for ARM.
        const ids = servicesHere({ ...CONFIG, services_not_here: ['roonserver'] }).map(([id]) => id);
        expect(ids).toEqual(['mpd', 'roon']);
    });

    it('keeps each service with its definition, in the file\'s order', () => {
        const here = servicesHere({ ...CONFIG, services_not_here: ['roon'] });
        expect(here).toEqual([
            ['mpd', CONFIG.services.mpd],
            ['roonserver', CONFIG.services.roonserver],
        ]);
    });

    it('shows everything when the core names nothing', () => {
        // A core from before the field: every tile stays, as before.
        expect(servicesHere(CONFIG).map(([id]) => id)).toEqual(['mpd', 'roon', 'roonserver']);
        expect(servicesHere({ ...CONFIG, services_not_here: [] })).toHaveLength(3);
    });

    it('answers nothing for a missing configuration', () => {
        expect(servicesHere(null)).toEqual([]);
        expect(servicesHere(undefined)).toEqual([]);
        expect(servicesHere({})).toEqual([]);
    });
});

describe('profilesHere', () => {
    it('leaves out a profile that cannot run on this box', () => {
        const profiles = [
            { id: 'mpd', runs_here: true },
            { id: 'roon', runs_here: false },
            { id: 'stopall', runs_here: true },
        ];
        expect(profilesHere(profiles).map(p => p.id)).toEqual(['mpd', 'stopall']);
    });

    it('keeps a profile the core says nothing about', () => {
        // A core from before the field, or a profile restored from an older snapshot.
        expect(profilesHere([{ id: 'mpd' }, { id: 'roon', runs_here: null }]).map(p => p.id))
            .toEqual(['mpd', 'roon']);
    });

    it('keeps an unavailable profile that can be made available', () => {
        // Not installed, but installable: greyed, not left out.
        expect(profilesHere([{ id: 'roon', is_available: false, runs_here: true }])).toHaveLength(1);
    });

    it('answers nothing for a missing list', () => {
        expect(profilesHere(null)).toEqual([]);
        expect(profilesHere(undefined)).toEqual([]);
    });
});
