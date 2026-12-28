/**
 * Unit tests for player-utils.js — player helper functions.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { TRANSITION_GUARD_MS, inTransition, isDsd, isSelfManagedDriver, volumeActsOnDsd, showsVolumeControl, showsDsdLock, isNetworkSpeakerOutput } from './player-utils.js';

describe('TRANSITION_GUARD_MS', () => {
    it('is 8 seconds', () => {
        expect(TRANSITION_GUARD_MS).toBe(8000);
    });
});

describe('inTransition', () => {
    it('returns false for null', () => {
        expect(inTransition(null)).toBe(false);
    });
    it('returns true when within guard window', () => {
        expect(inTransition(Date.now() - 1000)).toBe(true);
    });
    it('returns false when outside guard window', () => {
        expect(inTransition(Date.now() - 10000)).toBe(false);
    });
});

describe('isDsd', () => {
    it('detects DSD in string', () => {
        expect(isDsd('DSD | DSD128')).toBe(true);
        expect(isDsd('dsd64')).toBe(true);
    });
    it('returns false for PCM', () => {
        expect(isDsd('PCM | 24bit | 192kHz')).toBe(false);
    });
    it('detects DSD in format object', () => {
        expect(isDsd({ format: 'DSD128' })).toBe(true);
        expect(isDsd({ codec: 'SDM (DSD)' })).toBe(true);
    });
    it('returns false for PCM object', () => {
        expect(isDsd({ format: 'FLAC', codec: 'PCM' })).toBe(false);
    });
    it('handles null/undefined', () => {
        expect(isDsd(null)).toBe(false);
        expect(isDsd(undefined)).toBe(false);
        expect(isDsd('')).toBe(false);
    });
});

import { isLiveStream, hiResLabel } from './player-utils.js';

describe('isLiveStream', () => {
    it('reads the core\'s answer, which holds for a station the radio module does not know', () => {
        // A webradio another app started: origin 'upnp' (an address the radio
        // module does not know), no length — the core calls it live, as the
        // transport that reopens it on Play does.
        expect(isLiveStream({ live: true, origin: 'upnp', duration: null })).toBe(true);
    });
    it('takes the core\'s word over the old reading, both ways', () => {
        expect(isLiveStream({ live: false, origin: 'radio', duration: 0 })).toBe(false);
        expect(isLiveStream({ live: true, origin: 'radio', duration: 1830 })).toBe(true);
    });
});

describe('isLiveStream — a core that sends no `live`, or says it does not know', () => {
    it('reads origin and length when the core has no rule for the player (null)', () => {
        // A station AG pushed to HQPlayer: the core has no rule there and says null;
        // "false" dropped the "Live" this reading had always shown (review, 2026-10-14).
        expect(isLiveStream({ live: null, origin: 'radio', duration: null })).toBe(true);
        expect(isLiveStream({ live: null, origin: 'airplay', duration: null })).toBe(false);
    });
    it('is a radio station with no duration', () => {
        expect(isLiveStream({ origin: 'radio', duration: 0 })).toBe(true);
        expect(isLiveStream({ origin: 'radio' })).toBe(true);
        expect(isLiveStream({ origin: 'radio', duration: null })).toBe(true);
    });
    it('is not a radio item that carries a duration', () => {
        expect(isLiveStream({ origin: 'radio', duration: 1830 })).toBe(false);
    });
    it('is not a track waiting for its duration', () => {
        // MPD learns a stream's length by decoding it: a Qobuz track has none for a
        // moment, and must not read "live" meanwhile.
        expect(isLiveStream({ origin: 'qobuz', duration: 0 })).toBe(false);
        expect(isLiveStream({ origin: 'library' })).toBe(false);
    });
    it('is not anything when nothing plays', () => {
        expect(isLiveStream(null)).toBe(false);
        expect(isLiveStream(undefined)).toBe(false);
        expect(isLiveStream({})).toBe(false);
    });
});

describe('isSelfManagedDriver', () => {
    it('true for the HQPlayer driver (control_id)', () => {
        expect(isSelfManagedDriver({ control_id: 'src_hqplayer', source_id: 'src_hqplayer' })).toBe(true);
    });

    it('true for a renderer cast even when re-badged (display != routing)', () => {
        // Phase 2/3 model: displayed as content (origin qobuz/library), driven
        // by a self-managed device — the routing identity decides.
        expect(isSelfManagedDriver({ control_id: 'upnp_renderer', source_id: 'upnp_renderer', origin: 'qobuz' })).toBe(true);
    });

    it('false for local MPD playback', () => {
        expect(isSelfManagedDriver({ control_id: 'src_mpd', source_id: 'src_mpd' })).toBe(false);
    });

    it('falls back to source_id when control_id is absent (legacy state)', () => {
        expect(isSelfManagedDriver({ source_id: 'src_hqplayer' })).toBe(true);
        expect(isSelfManagedDriver({ source_id: 'src_mpd' })).toBe(false);
    });

    it('false for null/empty', () => {
        expect(isSelfManagedDriver(null)).toBe(false);
        expect(isSelfManagedDriver({})).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// applySeekGuard — the progress bar must not rewind after a seek
// ---------------------------------------------------------------------------
// Code review 2026-07-20: a state event emitted while the seek was still in
// flight carries the pre-seek position. Applying it rewound the bar for a tick
// before it jumped forward, which reads as "the seek did not work" and prompts
// the user to seek again.

import { applySeekGuard, SEEK_GUARD_MS, seekRefusalRollback, toggleRefusalRollback } from './player-utils.js';

describe('applySeekGuard', () => {
    const NOW = 1_000_000;
    const pending = (over = {}) => ({ target: 180, at: NOW, title: 'A', ...over });

    it('passes the state through when no seek is pending', () => {
        const state = { elapsed: 31, title: 'A' };
        const out = applySeekGuard(state, null, NOW);
        expect(out.state).toBe(state);
        expect(out.pending).toBeNull();
    });

    it('holds the target while a stale position arrives', () => {
        const out = applySeekGuard({ elapsed: 31, title: 'A' }, pending(), NOW);
        expect(out.state.elapsed).toBe(180);
        expect(out.pending).not.toBeNull();
    });

    it('releases as soon as the backend position reaches the target', () => {
        const out = applySeekGuard({ elapsed: 182, title: 'A' }, pending(), NOW);
        expect(out.state.elapsed).toBe(182);
        expect(out.pending).toBeNull();
    });

    it('expires so a refused seek cannot freeze the bar', () => {
        const out = applySeekGuard(
            { elapsed: 31, title: 'A' }, pending(), NOW + SEEK_GUARD_MS + 1);
        expect(out.state.elapsed).toBe(31);
        expect(out.pending).toBeNull();
    });

    it('releases on a track change instead of holding the old target', () => {
        // A new track resets the position to 0, which would otherwise look like
        // "not arrived yet" and pin the previous track's target on screen.
        const out = applySeekGuard({ elapsed: 0, title: 'B' }, pending(), NOW);
        expect(out.state.elapsed).toBe(0);
        expect(out.pending).toBeNull();
    });

    it('treats a missing elapsed as position zero, not as arrival', () => {
        const out = applySeekGuard({ title: 'A' }, pending(), NOW);
        expect(out.state.elapsed).toBe(180);
    });

    it('does not mutate the incoming state object', () => {
        const state = { elapsed: 31, title: 'A' };
        applySeekGuard(state, pending(), NOW);
        expect(state.elapsed).toBe(31);
    });

    it('tolerates a small drift as arrival rather than fighting the backend', () => {
        const out = applySeekGuard({ elapsed: 178, title: 'A' }, pending(), NOW);
        expect(out.pending).toBeNull();
    });
});


// ---------------------------------------------------------------------------
// The output the audio actually goes to (spec §4/§5)
// ---------------------------------------------------------------------------
// outputs[] is the single source of truth for what the outputs are doing. The
// flat output_label carries a name and nothing else, so a speaker selected but
// stopped was indistinguishable from one playing.

import { activeOutput, shownOutput, outputLabel, outputHeading, isOutputStopped, isOutputUnreachable, activeOutputError, NETWORK_SPEAKER_TYPES } from './player-utils.js';

describe('activeOutput', () => {
    const local = { id: 'local', type: 'local', name: 'Heed Abacus', active: false, transport_state: 'STOPPED' };
    const marantz = { id: 'uuid:m', type: 'upnp_renderer', name: 'Marantz', active: true, transport_state: 'PLAYING' };

    it('picks the entry named by active_output_id', () => {
        const out = activeOutput({ outputs: [local, marantz], active_output_id: 'local' });
        expect(out.id).toBe('local');
    });

    it('falls back to the active flag when no id is given', () => {
        expect(activeOutput({ outputs: [local, marantz] }).id).toBe('uuid:m');
    });

    it('returns null when there are no outputs', () => {
        expect(activeOutput({ outputs: [] })).toBeNull();
        expect(activeOutput(null)).toBeNull();
    });
});

describe('shownOutput', () => {
    // The active output is one for the whole box, and a network speaker holds it even
    // paused. Several things can be in the player at once: read for each, it named the
    // speaker over the music the DAC played, as it named the DAC over Roon in another room.
    const dac = { id: 'local', type: 'local', name: 'Heed Abacus', active: false,
        transport_state: 'PLAYING', error: 'Device or resource busy' };
    const speaker = (type) => ({ id: 'spk', type, name: 'Salon', active: true, reachable: true,
        transport_state: 'PAUSED' });
    const box = (type) => ({ outputs: [dac, speaker(type)], active_output_id: 'spk' });

    it.each([...NETWORK_SPEAKER_TYPES])('is the output each plays on, beside a %s that holds a paused track', (type) => {
        const onTheBox = { ...box(type), playback_status: 'Playing', played_on: 'local' };
        expect(shownOutput(onTheBox)).toBe(dac);
        expect([outputHeading(onTheBox), outputLabel(onTheBox)]).toEqual(['Output → DAC', 'Heed Abacus']);

        const onTheSpeaker = { ...box(type), playback_status: 'Paused', played_on: 'spk' };
        expect([outputHeading(onTheSpeaker), outputLabel(onTheSpeaker)]).toEqual(['Output', 'Salon']);
    });

    it('is the box\'s own for a player that does not say where it plays: a Roon zone of this box', () => {
        const roon = { ...box('airplay_renderer'), playback_status: 'Playing', played_on: null, zone_elsewhere: false };
        expect(shownOutput(roon)).toBe(dac);
    });

    it('is the active output while nothing is in the player: where the queue would play', () => {
        for (const playback_status of ['Stopped', null, undefined]) {
            expect(shownOutput({ ...box('cast_renderer'), playback_status, played_on: null }).id).toBe('spk');
        }
    });

    it('is none for an output the state does not list: the name the core gives is read', () => {
        const gone = { ...box('cast_renderer'), playback_status: 'Paused', played_on: 'let-go', output_label: 'Cuisine' };
        expect(shownOutput(gone)).toBeNull();
        expect(outputLabel(gone)).toBe('Cuisine');
        expect(shownOutput(null)).toBeNull();
    });
});

describe('Roon in another room', () => {
    // Seen on a Roon Server box (2026-12-26): Roon played on a Google speaker across the
    // house, and the full-screen player said "Output → DAC", "DAC" — the box's own.
    const dac = { id: 'local', type: 'local', name: 'Heed Abacus', active: true,
        reachable: true, transport_state: 'STOPPED', error: 'Device or resource busy' };
    const asleep = { id: 'uuid:m', type: 'upnp_renderer', name: 'Marantz', active: true,
        reachable: false, transport_state: null };
    const elsewhere = { playback_status: 'Playing', zone_elsewhere: true, zone_id: 'z1',
        zone_display_name: 'Google Next', output_label: 'Google Next' };

    it.each([
        ['the box\'s DAC, idle and in error', { outputs: [dac], active_output_id: 'local' }],
        ['a speaker chosen for the queue, asleep',
            { outputs: [{ ...dac, active: false }, asleep], active_output_id: 'uuid:m' }],
        ['no output yet', { outputs: null }],
    ])('names its zone, and says nothing of it that is true of %s', (_name, box) => {
        const state = { ...elsewhere, ...box };
        expect(outputLabel(state)).toBe('Google Next');
        expect(outputHeading(state)).toBe('Output');
        expect(isOutputStopped(state)).toBe(false);
        expect(isOutputUnreachable(state)).toBe(false);
        expect(shownOutput(state).error).toBeUndefined();
    });

    it('is the box\'s own output as soon as Roon plays on the box', () => {
        const state = { ...elsewhere, zone_elsewhere: false, outputs: [dac], active_output_id: 'local' };
        expect(shownOutput(state)).toBe(dac);
        expect(outputHeading(state)).toBe('Output → DAC');
    });

    it('leaves the box\'s own report to whoever asks for it: the toast of a blocked play', () => {
        expect(activeOutput({ ...elsewhere, outputs: [dac] })).toBe(dac);
        expect(activeOutputError({ ...elsewhere, outputs: [dac] })).toBe('Device or resource busy');
    });

    it('names a zone Roon gives no name to', () => {
        expect(outputLabel({ zone_elsewhere: true, output_label: 'Kitchen' })).toBe('Kitchen');
        expect(outputLabel({ zone_elsewhere: true, zone_display_name: '' })).toBe('Roon zone');
    });
});

describe('outputLabel', () => {
    it('names the active output', () => {
        const state = { outputs: [{ id: 'uuid:m', name: 'Marantz', active: true }], active_output_id: 'uuid:m' };
        expect(outputLabel(state)).toBe('Marantz');
    });

    it('names a selected output that is stopped, instead of claiming none is selected', () => {
        const state = {
            outputs: [{ id: 'uuid:m', type: 'upnp_renderer', name: 'Marantz', active: true, transport_state: 'STOPPED' }],
            active_output_id: 'uuid:m',
            output_label: null,
        };
        expect(outputLabel(state)).toBe('Marantz');
    });

    it('falls back to the flat label, then to a placeholder', () => {
        expect(outputLabel({ outputs: [], output_label: 'Legacy DAC' })).toBe('Legacy DAC');
        expect(outputLabel({ outputs: [] })).toBe('No output selected');
    });
});

describe('outputHeading', () => {
    // The 1.1 press screenshots showed "Output → DAC" over an AirPlay speaker's name: the
    // heading was the same whatever the output, so it called every network speaker the DAC.
    const dac = { id: 'local', type: 'local', name: 'Heed Abacus' };

    it('heads the box\'s own converter as the DAC', () => {
        expect(outputHeading({ outputs: [dac], active_output_id: 'local' })).toBe('Output → DAC');
    });

    it.each(['upnp_renderer', 'cast_renderer', 'airplay_renderer'])(
        'heads a speaker of type %s "Output": the name under it says which speaker it is', (type) => {
            const speaker = { id: 'x', type, name: 'Kitchen HomePod' };
            expect(outputHeading({ outputs: [dac, speaker], active_output_id: 'x' })).toBe('Output');
        });

    it('heads a selected speaker that is stopped the same way', () => {
        // Selected but stopped (spec §6.3) is still that speaker: the music would go there.
        const speaker = { id: 'x', type: 'airplay_renderer', name: 'Kitchen HomePod', transport_state: 'STOPPED' };
        expect(outputHeading({ outputs: [dac, speaker], active_output_id: 'x' })).toBe('Output');
    });

    it('heads an unknown output as before', () => {
        expect(outputHeading({ outputs: [] })).toBe('Output → DAC');
        expect(outputHeading(null)).toBe('Output → DAC');
    });
});

describe('isOutputStopped', () => {
    const out = (transport_state) => ({
        outputs: [{ id: 'uuid:m', name: 'Marantz', active: true, transport_state }],
        active_output_id: 'uuid:m',
    });

    it('is true for a selected output sitting idle', () => {
        expect(isOutputStopped(out('STOPPED'))).toBe(true);
    });

    it('is false while it plays or pauses', () => {
        expect(isOutputStopped(out('PLAYING'))).toBe(false);
        expect(isOutputStopped(out('PAUSED'))).toBe(false);
    });

    it('is false when the state is unknown — never inferred from a missing item', () => {
        expect(isOutputStopped(out(null))).toBe(false);
        expect(isOutputStopped({ outputs: [] })).toBe(false);
    });
});

describe('activeOutputError', () => {
    it('reads the error of the output designated by active_output_id', () => {
        const state = {
            outputs: [
                { id: 'local', name: 'DAC', active: false, error: 'busy' },
                { id: 'uuid:m', name: 'Marantz', active: true, error: null },
            ],
            active_output_id: 'uuid:m',
        };
        // The local DAC's failure must not be attributed to the speaker playing.
        expect(activeOutputError(state)).toBeNull();
    });

    it('returns the message when the active output is the failing one', () => {
        const state = { outputs: [{ id: 'local', name: 'DAC', active: true, error: 'busy' }] };
        expect(activeOutputError(state)).toBe('busy');
    });
});

import { outputErrorLabel } from './player-utils.js';
import { setLicense } from './license-tiers.js';

describe('outputErrorLabel', () => {
    // On a box without Pro, the streaming relays refuse every track, those queued
    // before the trial ended included (2026-10-15): MPD skips them and plays the rest
    // of the queue, reporting the refusal meanwhile — measured on MPD 0.24.5.
    const REFUSED = (service) =>
        `Failed to decode "http://192.0.2.10:8000/${service}/stream/12345"; got HTTP status 403`;
    const STARTER = { status: 'starter', pro: false };
    const PRO = { status: 'lifetime', pro: true };
    const PRO_EDITION = 'Streaming services are part of the Pro edition';

    afterEach(() => setLicense(null));

    it.each(['qobuz', 'tidal', 'highresaudio'])('says a %s track is Pro on a Starter box', (service) => {
        setLicense(STARTER);
        expect(outputErrorLabel(REFUSED(service))).toBe(PRO_EDITION);
    });

    it('says it of the track on a box with Pro: the service itself refused it', () => {
        setLicense(PRO);
        expect(outputErrorLabel(REFUSED('qobuz'))).toBe('Track could not be read');
    });

    it('says nothing of Pro while the licence is not read', () => {
        expect(outputErrorLabel(REFUSED('qobuz'))).toBe('Track could not be read');
    });

    it('says nothing of Pro for a refusal that is not a relay, nor for a relay that did not refuse', () => {
        setLicense(STARTER);
        expect(outputErrorLabel('Failed to decode "http://radio.example/live.aac"; got HTTP status 403'))
            .toBe('Track could not be read');
        expect(outputErrorLabel('Failed to decode "http://192.0.2.10:8000/qobuz/stream/1"; got HTTP status 503'))
            .toBe('Track could not be read');
    });

    it('says a track that could not be reached of the track, not of the output', () => {
        // The x86 box after a boot (2026-11-08): MPD resumed a Qobuz track through a
        // core that was not listening yet; a moment later the same output played.
        expect(outputErrorLabel('Failed to decode "http://127.0.0.1:8001/qobuz/stream/55635251'
            + '?mode=redirect"; Failed to connect to 127.0.0.1 port 8001 after 0 ms: Could not '
            + 'connect to server')).toBe('Track could not be reached');
    });

    it('says the same of a name that does not resolve or an address that does not answer', () => {
        // libcurl 8.14.1's words, measured on both boxes (2026-11-08).
        expect(outputErrorLabel('Failed to decode "http://radio.example.invalid/live.aac"; '
            + 'Could not resolve host: radio.example.invalid')).toBe('Track could not be reached');
        expect(outputErrorLabel('Failed to decode "http://192.0.2.10/live.aac"; '
            + 'Connection timed out after 10001 milliseconds')).toBe('Track could not be reached');
    });

    it('keeps an output that fails an output', () => {
        expect(outputErrorLabel('Failed to open "Heed Abacus" (alsa); Failed to open ALSA device '
            + '"hw:0,0": No such file or directory')).toBe('Output unavailable');
    });

    it("shows the core's sentence for a track a service could not provide", () => {
        setLicense(PRO);
        expect(outputErrorLabel('HIGHRESAUDIO could not provide “Jolene”.'))
            .toBe('HIGHRESAUDIO could not provide “Jolene”.');
    });

    it('still names a busy device, and falls back for the rest', () => {
        setLicense(STARTER);
        expect(outputErrorLabel('Failed to open ALSA device "hw:0,0": Device or resource busy'))
            .toMatch(/in use by another player/);
        expect(outputErrorLabel(null)).toBe('Output unavailable');
    });
});


describe('isOutputUnreachable', () => {
    const out = (reachable) => ({
        outputs: [{ id: 'uuid:m', name: 'Marantz', active: true, reachable, transport_state: null }],
        active_output_id: 'uuid:m',
    });

    it('is true for a selected speaker that cannot be contacted', () => {
        expect(isOutputUnreachable(out(false))).toBe(true);
    });

    it('is false when it answers', () => {
        expect(isOutputUnreachable(out(true))).toBe(false);
    });

    it('is false when the backend does not send the flag', () => {
        // Never inferred from a missing transport state: "cannot reach it" and
        // "reached it, it said nothing" are different answers.
        expect(isOutputUnreachable({ outputs: [{ id: 'local', active: true }] })).toBe(false);
        expect(isOutputUnreachable({ outputs: [] })).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// seekRefusalRollback — a refused seek restores the honest position at once
// ---------------------------------------------------------------------------
// The backend answers 503 exactly when MPD declined and the position did not
// move (API.md); leaving the optimistic target on screen for the guard's full
// window reads as a frozen player.

describe('seekRefusalRollback', () => {
    const pending = { target: 120, at: 1000, title: 'Alice' };
    const state = { title: 'Alice', elapsed: 120 };   // already moved optimistically

    it('restores the pre-seek position on a 503 for the same track', () => {
        const rolled = seekRefusalRollback(state, pending, 33, 503);
        expect(rolled).toEqual({ title: 'Alice', elapsed: 33 });
    });

    it('does nothing on other statuses — the seek may in fact have landed', () => {
        expect(seekRefusalRollback(state, pending, 33, 500)).toBeNull();
        expect(seekRefusalRollback(state, pending, 33, undefined)).toBeNull();
    });

    it('does nothing once the track has changed — the anchor belongs to another song', () => {
        const other = { title: 'Kick', elapsed: 4 };
        expect(seekRefusalRollback(other, pending, 33, 503)).toBeNull();
    });

    it('does nothing without a seek in flight or without an anchor', () => {
        expect(seekRefusalRollback(state, null, 33, 503)).toBeNull();
        expect(seekRefusalRollback(state, pending, undefined, 503)).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// toggleRefusalRollback — a refused play/pause undoes the optimistic flip
// ---------------------------------------------------------------------------

describe('toggleRefusalRollback', () => {
    const anchor = { playing: true, playback_status: 'Playing', title: 'Alice' };
    const flipped = { title: 'Alice', playing: false, playback_status: 'Paused' };

    it('restores the pre-flip transport state on a 503 for the same track', () => {
        expect(toggleRefusalRollback(flipped, anchor, 503))
            .toEqual({ title: 'Alice', playing: true, playback_status: 'Playing' });
    });

    it('restores it on a 403 too: refused for want of Pro, before anything was sent', () => {
        const stopped = { playing: false, playback_status: 'Stopped', title: 'So What' };
        const shown = { title: 'So What', playing: true, playback_status: 'Playing' };
        expect(toggleRefusalRollback(shown, stopped, 403))
            .toEqual({ title: 'So What', playing: false, playback_status: 'Stopped' });
    });

    it('does nothing on other statuses — the toggle may in fact have landed', () => {
        expect(toggleRefusalRollback(flipped, anchor, 500)).toBeNull();
        expect(toggleRefusalRollback(flipped, anchor, undefined)).toBeNull();
    });

    it('does nothing once the track has changed', () => {
        expect(toggleRefusalRollback({ ...flipped, title: 'Kick' }, anchor, 503)).toBeNull();
    });

    it('does nothing without an anchor', () => {
        expect(toggleRefusalRollback(flipped, undefined, 503)).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// applyVolumeGuard — the slider must not fall back to a level nobody chose
// ---------------------------------------------------------------------------
// Measured against a running box: a twelve-step drag fires its commands in
// 0.45 s, and for the second that follows the release the server is still
// publishing the levels the finger left behind — the correct one landed 1.26 s
// after the last command. The volume popover masks 1.5 s of that, so the
// display was correct by a quarter-second of margin rather than by
// construction; a longer drag or a slower box eats it.

import { applyVolumeGuard, VOLUME_GUARD_MS } from './player-utils.js';

describe('applyVolumeGuard', () => {
    const NOW = 1_000_000;
    const pending = (over = {}) => ({ target: 60, at: NOW, sourceId: 'src_mpd', ...over });
    const state = (over = {}) => ({ volume: 26, source_id: 'src_mpd', ...over });

    it('passes the state through when no change is pending', () => {
        const s = state();
        const out = applyVolumeGuard(s, null, NOW);
        expect(out.state).toBe(s);
        expect(out.pending).toBeNull();
    });

    it('holds the target while a level the finger already left arrives', () => {
        const out = applyVolumeGuard(state({ volume: 47 }), pending(), NOW);
        expect(out.state.volume).toBe(60);
        expect(out.pending).not.toBeNull();
    });

    it('releases on the exact target', () => {
        const out = applyVolumeGuard(state({ volume: 60 }), pending(), NOW);
        expect(out.state.volume).toBe(60);
        expect(out.pending).toBeNull();
    });

    it('does not accept a neighbouring level as the destination', () => {
        // A drag passes through 59 on its way to 60; treating "close enough" as
        // arrival would release the guard one step early and show 59.
        const out = applyVolumeGuard(state({ volume: 59 }), pending(), NOW);
        expect(out.state.volume).toBe(60);
        expect(out.pending).not.toBeNull();
    });

    it('expires so a refused level cannot freeze the slider', () => {
        const out = applyVolumeGuard(
            state({ volume: 26 }), pending(), NOW + VOLUME_GUARD_MS + 1);
        expect(out.state.volume).toBe(26);
        expect(out.pending).toBeNull();
    });

    it('releases when the source changes — the volume is someone else\'s now', () => {
        const out = applyVolumeGuard(
            state({ volume: 12, source_id: 'src_hqplayer' }), pending(), NOW);
        expect(out.state.volume).toBe(12);
        expect(out.pending).toBeNull();
    });

    it('leaves the incoming object untouched while holding', () => {
        // Pure, like applySeekGuard: the caller owns the state it applies.
        const s = state({ volume: 47 });
        applyVolumeGuard(s, pending(), NOW);
        expect(s.volume).toBe(47);
    });
});

describe('hiResLabel', () => {
    it('labels DSD by its level, MQA, and a rate from 88.2 kHz', () => {
        expect(hiResLabel({ format: 'DSD128', sample_rate: '5.6MHz' })).toBe('DSD128');
        expect(hiResLabel({ format: 'MQA', sample_rate: '44.1kHz' })).toBe('MQA');
        expect(hiResLabel({ format: '24bit', sample_rate: '96kHz' })).toBe('Hi·Res');
    });

    it('labels nothing under 88.2 kHz, or without a format', () => {
        expect(hiResLabel({ format: '16bit', sample_rate: '44.1kHz' })).toBeNull();
        expect(hiResLabel(null)).toBeNull();
    });

    it('never labels a lossy stream, whatever its rate', () => {
        // An AAC decoded at 96 kHz is still lossy: "Hi·Res" beside "Lossy" contradicted it.
        expect(hiResLabel({ format: 'Lossy', sample_rate: '96kHz', codec: 'AAC' })).toBeNull();
    });
});

import { playKey } from './player-utils.js';

describe('playKey', () => {
    const ROON = { source_id: 'src_mono-sgen', zone_id: 'z-salon', playback_status: 'Playing' };

    it('is the source, and the zone Roon plays in', () => {
        expect(playKey({ source_id: 'src_mpd', playback_status: 'Playing' })).toBe('src_mpd');
        expect(playKey(ROON)).not.toBe(playKey({ ...ROON, zone_id: 'z-bureau' }));
    });

    it('is the same from one track to the next, and through a pause', () => {
        expect(playKey({ ...ROON, title: 'Coco Câline', playback_status: 'Paused' })).toBe(playKey(ROON));
    });

    it('is null while nothing is in the player', () => {
        for (const state of [null, undefined, {}, { ...ROON, playback_status: 'Stopped' },
            { ...ROON, playback_status: null }, { playback_status: 'Playing' }]) {
            expect(playKey(state)).toBeNull();
        }
    });
});

import { resolutionLabel } from './player-utils.js';

describe('resolutionLabel', () => {
    it('writes bits and rate as the signal path does, a decimal kept where there is one', () => {
        expect(resolutionLabel(24, 48000)).toBe('24bit / 48kHz');
        expect(resolutionLabel(16, 44100)).toBe('16bit / 44.1kHz');
        expect(resolutionLabel(24, 192000)).toBe('24bit / 192kHz');
        expect(resolutionLabel(24, 352800)).toBe('24bit / 352.8kHz');
    });

    it('writes nothing when either is unknown', () => {
        expect(resolutionLabel(null, 48000)).toBe('');
        expect(resolutionLabel(24, undefined)).toBe('');
        expect(resolutionLabel(0, 0)).toBe('');
    });
});

// playPauseIntent — a tap sends what the listener asked for, not a toggle the core
// would guess from a state that may have moved since the screen drew it.
import { playPauseIntent } from './player-utils.js';

describe('playPauseIntent', () => {
    it('pauses what the screen shows playing, plays everything else', () => {
        expect(playPauseIntent(true)).toBe('pause');
        expect(playPauseIntent(false)).toBe('play');
    });
});

describe('volumeActsOnDsd', () => {
    it('is what the core says', () => {
        // The box's MPD turning DSD into PCM before its volume (a box with no DSD DAC).
        expect(volumeActsOnDsd({ control_id: 'src_mpd', volume_on_dsd: true })).toBe(true);
        // HQPlayer told no by a core: the core has the last word.
        expect(volumeActsOnDsd({ control_id: 'src_hqplayer', volume_on_dsd: false })).toBe(false);
    });

    it('falls back to the self-managed drivers when the core does not say it', () => {
        expect(volumeActsOnDsd({ control_id: 'src_hqplayer' })).toBe(true);
        expect(volumeActsOnDsd({ control_id: 'upnp_renderer', volume_on_dsd: null })).toBe(true);
        expect(volumeActsOnDsd({ control_id: 'src_mpd' })).toBe(false);
        expect(volumeActsOnDsd(null)).toBe(false);
    });
});

describe('showsVolumeControl and showsDsdLock — the slider or the padlock', () => {
    const dsd = 'DSD | DSD128';
    const pcm = 'FLAC | 24bit | 96kHz';

    it('a PCM track shows the slider of a player that can set a volume, never the lock', () => {
        const mpd = { control_id: 'src_mpd', can_set_volume: true };
        expect(showsVolumeControl(mpd, pcm)).toBe(true);
        expect(showsDsdLock(mpd, pcm)).toBe(false);
    });

    it('a DSD track MPD leaves alone shows the lock in place of the slider', () => {
        const mpd = { control_id: 'src_mpd', can_set_volume: true, volume_on_dsd: false };
        expect(showsVolumeControl(mpd, dsd)).toBe(false);
        expect(showsDsdLock(mpd, dsd)).toBe(true);
    });

    it('a DSD track MPD turns into PCM before its volume keeps the slider', () => {
        const mpd = { control_id: 'src_mpd', can_set_volume: true, volume_on_dsd: true };
        expect(showsVolumeControl(mpd, dsd)).toBe(true);
        expect(showsDsdLock(mpd, dsd)).toBe(false);
    });

    it('the full-screen player passes its format object', () => {
        const state = { control_id: 'src_mpd', can_set_volume: true, volume_on_dsd: true };
        expect(showsVolumeControl(state, { format: 'DSD128', codec: 'DSD' })).toBe(true);
        expect(showsDsdLock({ ...state, volume_on_dsd: false }, { format: 'DSD128' })).toBe(true);
    });

    it('a player that cannot set a volume shows no slider, and still the lock on DSD', () => {
        const roon = { control_id: 'src_roon', can_set_volume: false };
        expect(showsVolumeControl(roon, pcm)).toBe(false);
        expect(showsDsdLock(roon, dsd)).toBe(true);
    });
});


describe('isNetworkSpeakerOutput', () => {
    it.each([
        [{ type: 'upnp_renderer' }, true],
        [{ type: 'cast_renderer' }, true],   // a Google Cast speaker is one too
        [{ type: 'airplay_renderer' }, true],   // and an AirPlay speaker
        [{ type: 'local' }, false],
        [{ type: 'mpd_output' }, false],
        [null, false],
        [undefined, false],
    ])('%o → %s', (output, expected) => {
        expect(isNetworkSpeakerOutput(output)).toBe(expected);
    });

    it('a Cast speaker manages DSD and volume in its own chain, as a UPnP renderer does', () => {
        expect(isSelfManagedDriver({ control_id: 'cast_renderer' })).toBe(true);
    });

    it('so does an AirPlay speaker: every network speaker, as the core counts them', () => {
        expect(isSelfManagedDriver({ control_id: 'airplay_renderer' })).toBe(true);
        expect(isSelfManagedDriver({ control_id: 'src_hqplayer' })).toBe(true);
        expect(isSelfManagedDriver({ control_id: 'src_mpd' })).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// The library's chain line: what is in the player, from where to where
// ---------------------------------------------------------------------------

import { formatLabel, sourceDiffusion, chainLine, MPD_SOURCE_ID, HQPLAYER_SOURCE_ID } from './player-utils.js';

describe('formatLabel', () => {
    it('writes a PCM track as its codec, bit depth and rate', () => {
        expect(formatLabel({ format: '24bit', sample_rate: '96kHz', codec: 'FLAC' })).toBe('FLAC 24bit / 96kHz');
        expect(formatLabel({ format: '16bit', sample_rate: '44.1kHz', codec: null })).toBe('16bit / 44.1kHz');
    });

    it('writes a DSD track as its level alone: its rate is in the name', () => {
        expect(formatLabel({ format: 'DSD128', sample_rate: '5.6MHz', codec: 'DSF' })).toBe('DSD128');
    });

    it('writes a lossy stream as its codec and bitrate: it has no bit depth to give', () => {
        expect(formatLabel({ format: 'Lossy', sample_rate: '44.1kHz', codec: 'AAC', bitrate: '256kbps' }))
            .toBe('AAC 256kbps');
    });

    it('says nothing of a format not known', () => {
        expect(formatLabel(null)).toBe('');
        expect(formatLabel(undefined)).toBe('');
        expect(formatLabel({})).toBe('');
    });
});

describe('sourceDiffusion', () => {
    const sources = [
        { source_id: MPD_SOURCE_ID, playing: true, playback_status: 'Playing' },
        { source_id: HQPLAYER_SOURCE_ID, playing: true, playback_status: 'Paused' },
        { source_id: 'src_shairport-sync', playing: false, playback_status: null },
        { source_id: 'src_mono-sgen', playing: true, playback_status: 'Stopped' },
    ];

    it('reads each engine by its own entry', () => {
        expect(sourceDiffusion(sources, MPD_SOURCE_ID)).toBe('playing');
        expect(sourceDiffusion(sources, HQPLAYER_SOURCE_ID)).toBe('paused');
    });

    it('says nothing of an engine at rest, stopped, missing or unnamed', () => {
        // `playing` is set for Paused too: the entry's own state is what is read.
        expect(sourceDiffusion(sources, 'src_shairport-sync')).toBe('');
        expect(sourceDiffusion(sources, 'src_mono-sgen')).toBe('');
        expect(sourceDiffusion(sources, 'src_upmpdcli')).toBe('');
        expect(sourceDiffusion(sources, '')).toBe('');
        expect(sourceDiffusion(null, MPD_SOURCE_ID)).toBe('');
    });
});

describe('chainLine', () => {
    const path = (...labels) => labels.map(label => ({ label, active: true, link: null }));
    const box = (extra = {}) => ({
        outputs: [{ id: 'local', type: 'local', name: 'Heed Abacus', reachable: true, active: true }],
        active_output_id: 'local',
        ...extra,
    });

    it('names the two ends of the path, the state and the format', () => {
        expect(chainLine(box({
            playback_status: 'Playing',
            signal_path: path('Qobuz', 'MPD', 'USB', 'Heed Abacus'),
            format: { format: '24bit', sample_rate: '96kHz', codec: 'FLAC' },
        }))).toEqual({ steps: ['Qobuz', 'Heed Abacus'], status: 'playing', format: 'FLAC 24bit / 96kHz', rest: false });
    });

    it('follows the player paused too: it is still in the player', () => {
        // Measured on the dev box: Roon paused in the zone "digital".
        expect(chainLine(box({
            playback_status: 'Paused',
            signal_path: path('Roon', 'Roon Server', 'Roon Bridge', 'Heed Abacus'),
        }))).toEqual({ steps: ['Roon', 'Heed Abacus'], status: 'paused', format: '', rest: false });
    });

    it('names HQPlayer in between when the sound goes through it, by a short name', () => {
        expect(chainLine(box({
            playback_status: 'Playing',
            signal_path: path('Qobuz', 'HQPlayer Desktop', 'HQPlayer NAA', 'USB', 'Heed Abacus'),
        })).steps).toEqual(['Qobuz', 'HQPlayer', 'Heed Abacus']);
    });

    it('names HQPlayer once when the path starts with it', () => {
        expect(chainLine(box({
            playback_status: 'Playing',
            signal_path: path('HQPlayer Desktop', 'HQPlayer NAA', 'Heed Abacus'),
        })).steps).toEqual(['HQPlayer Desktop', 'Heed Abacus']);
    });

    it('ends on HQPlayer when its sound comes out elsewhere', () => {
        expect(chainLine(box({
            playback_status: 'Playing', signal_path: path('Qobuz', 'HQPlayer Desktop'),
        })).steps).toEqual(['Qobuz', 'HQPlayer Desktop']);
    });

    it('ends on the network speaker or the Roon zone the sound reaches', () => {
        expect(chainLine(box({ playback_status: 'Playing', signal_path: path('Qobuz', 'audiogravity', 'Salon') }))
            .steps).toEqual(['Qobuz', 'Salon']);
        expect(chainLine(box({ playback_status: 'Playing', signal_path: path('Roon', 'Kitchen') }))
            .steps).toEqual(['Roon', 'Kitchen']);
    });

    it('says "unreachable" while the output it plays on, or would, cannot be reached', () => {
        const state = {
            playback_status: 'Playing', signal_path: path('Qobuz', 'audiogravity', 'Salon'), played_on: 'uuid:s',
            outputs: [{ id: 'uuid:s', type: 'cast_renderer', name: 'Salon', reachable: false, active: true }],
            active_output_id: 'uuid:s',
        };
        expect(chainLine(state).status).toBe('unreachable');
        // At rest: the queue's output, named, does not answer — and the line is at rest.
        expect(chainLine({ ...state, playback_status: null, signal_path: [] }, { source: 'Qobuz' }))
            .toEqual({ steps: ['Qobuz', 'Salon'], status: 'unreachable', format: '', rest: true });
    });

    it('says nothing of the queue\'s output at rest when the page names a Roon zone instead', () => {
        // The box's outputs carry no answer of a Roon zone: the queue's speaker asleep
        // made the line say "Roon → Living room · Unreachable" of a zone that answers.
        const asleep = {
            outputs: [{ id: 'uuid:s', type: 'upnp_renderer', name: 'Salon', reachable: false, active: true }],
            active_output_id: 'uuid:s',
        };
        expect(chainLine(asleep, { source: 'Roon', output: 'Living room' }))
            .toEqual({ steps: ['Roon', 'Living room'], status: 'stopped', format: '', rest: true });
    });

    it('says nothing of the queue\'s output either while Roon plays in another room', () => {
        const state = {
            playback_status: 'Playing', signal_path: path('Roon', 'Kitchen'),
            zone_elsewhere: true, zone_display_name: 'Kitchen',
            outputs: [{ id: 'uuid:s', type: 'upnp_renderer', name: 'Salon', reachable: false, active: true }],
            active_output_id: 'uuid:s',
        };
        expect(chainLine(state)).toEqual({ steps: ['Roon', 'Kitchen'], status: 'playing', format: '', rest: false });
        // The same with no path to draw.
        expect(chainLine({ ...state, signal_path: [], source_name: 'Roon' }).steps).toEqual(['Roon', 'Kitchen']);
    });

    it('names where the player plays, not the page\'s Roon zone, while something is in it', () => {
        // No path to draw: the end is the player's output, the zone being what Sources
        // would play on at rest.
        const line = chainLine(box({ playback_status: 'Playing', source_name: 'AirPlay' }),
            { source: 'Roon', output: 'Living room' });
        expect(line).toEqual({ steps: ['AirPlay', 'Heed Abacus'], status: 'playing', format: '', rest: false });
    });

    it('with nothing in the player, names the source chosen and where the queue would play', () => {
        expect(chainLine(box(), { source: 'Qobuz' }))
            .toEqual({ steps: ['Qobuz', 'Heed Abacus'], status: 'stopped', format: '', rest: true });
    });

    it('takes the output the page knows better at rest: a Roon zone', () => {
        expect(chainLine(box(), { source: 'Roon', output: 'digital' }).steps).toEqual(['Roon', 'digital']);
    });

    it('names where the source chosen would play, not the Roon zone the state names at rest', () => {
        // The zone chosen in AG and stopped: Roon would play there, Qobuz on the box's output.
        const zone = { zone_elsewhere: true, zone_display_name: 'Kitchen', output_label: 'Kitchen' };
        expect(chainLine(box(zone), { source: 'Qobuz' }))
            .toEqual({ steps: ['Qobuz', 'Heed Abacus'], status: 'stopped', format: '', rest: true });
        expect(chainLine(box(zone), { source: 'Roon', output: 'Kitchen' }).steps).toEqual(['Roon', 'Kitchen']);
        // Nor does it hide that this output does not answer.
        const asleep = { outputs: [{ id: 'uuid:s', type: 'upnp_renderer', name: 'Salon', reachable: false, active: true }],
            active_output_id: 'uuid:s' };
        expect(chainLine({ ...asleep, ...zone }, { source: 'Qobuz' })).toMatchObject(
            { steps: ['Qobuz', 'Salon'], status: 'unreachable' });
    });

    it('falls back on the flat output label, then on the source alone', () => {
        expect(chainLine({ output_label: 'Heed Abacus' }, { source: 'Radio' }).steps).toEqual(['Radio', 'Heed Abacus']);
        expect(chainLine({}, { source: 'Radio' }).steps).toEqual(['Radio']);
    });

    it('is null when there is nothing to name', () => {
        expect(chainLine(null)).toBeNull();
        expect(chainLine({})).toBeNull();
    });

    it('with something in the player and no path, names what the player names, in its state', () => {
        // A path without labels is no path: "Stopped" would be said of music playing.
        expect(chainLine(box({
            playback_status: 'Paused', source_name: 'AirPlay', signal_path: [{ label: '' }],
            format: { format: 'Lossy', codec: 'AAC', bitrate: '256kbps' },
        }), { source: 'Radio' })).toEqual({ steps: ['AirPlay', 'Heed Abacus'], status: 'paused', format: 'AAC 256kbps', rest: false });
        expect(chainLine(box({ playback_status: 'Playing' }), { source: 'Radio' }))
            .toEqual({ steps: ['Radio', 'Heed Abacus'], status: 'playing', format: '', rest: false });
    });

    it('takes no name the player gives once it has stopped', () => {
        expect(chainLine(box({ playback_status: 'Stopped', source_name: 'Roon' }), { source: 'Qobuz' }).steps)
            .toEqual(['Qobuz', 'Heed Abacus']);
    });
});
