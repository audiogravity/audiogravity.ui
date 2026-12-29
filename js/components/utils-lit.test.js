/**
 * Unit tests for utils-lit.js — pure formatting and utility functions.
 */
import { describe, it, expect , vi, afterEach} from 'vitest';
import {
    safeToFixed, formatMemory, formatUptime, formatWindowSpan, formatCpuFrequency, slowedBySupply, formatRate, fmtDuration, getActivityLevelForCPU, getActivityLevelForMemory, getActivityLevelForRate, pickPrimaryCoverToken, formatTimestamp, loadConnection, reloadCards, svgIcon, catalogueErrorMessage, radioPlayErrorMessage, searchErrorMessage, fmtIsoDate, isPast, planLabel, loadWithState, trackTitle, locationHost, KEY_NOT_FOUND } from './utils-lit.js';

/** A promise and the hands that settle it, for reads made to end in a chosen order. */
function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

describe('loadWithState', () => {
    // The lists read again after an action (the queue, the outputs, the sources) start a
    // read while an earlier one is out: only the latest may settle what the view shows.
    afterEach(() => { vi.restoreAllMocks(); });

    it('holds _loading while the read is out, and hands back its result', async () => {
        const host = {};
        const read = deferred();
        const done = loadWithState(host, () => read.promise);
        expect(host._loading).toBe(true);
        expect(host._error).toBeNull();
        read.resolve('list');
        expect(await done).toBe('list');
        expect(host._loading).toBe(false);
    });

    it('keeps the message of a failed read, and logs it', async () => {
        const host = { localName: 'ag-x' };
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(await loadWithState(host, async () => { throw new Error('box unreachable'); })).toBeUndefined();
        expect(host._error).toBe('box unreachable');
        expect(host._loading).toBe(false);
        expect(log).toHaveBeenCalled();
    });

    it('an earlier read ending first leaves _loading to the latest, still out', async () => {
        const host = {};
        const first = deferred();
        const latest = deferred();
        const a = loadWithState(host, () => first.promise);
        const b = loadWithState(host, () => latest.promise);
        first.resolve();
        await a;
        expect(host._loading).toBe(true);
        latest.resolve();
        await b;
        expect(host._loading).toBe(false);
    });

    it('an overtaken read that fails late writes no error over the latest\'s success', async () => {
        const host = {};
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        const first = deferred();
        const a = loadWithState(host, () => first.promise);
        await loadWithState(host, async () => 'fresh');
        first.reject(new Error('stale failure'));
        await a;
        expect(host._error).toBeNull();
        expect(host._loading).toBe(false);
        expect(log).toHaveBeenCalled();   // still never silent
    });

    it('tells its work whether it is still the latest read, for the answer to be dropped', async () => {
        const host = {};
        const slow = deferred();
        let isFirstLatest;
        const a = loadWithState(host, async (isLatest) => {
            isFirstLatest = isLatest;
            await slow.promise;
            return isLatest();
        });
        expect(isFirstLatest()).toBe(true);
        await loadWithState(host, async (isLatest) => isLatest());
        expect(isFirstLatest()).toBe(false);
        slow.resolve();
        expect(await a).toBe(false);
    });

    it('keeps each host to its own reads', async () => {
        const one = {};
        const two = {};
        const slow = deferred();
        const a = loadWithState(one, () => slow.promise);
        await loadWithState(two, async () => 'x');
        expect(one._loading).toBe(true);
        expect(two._loading).toBe(false);
        slow.resolve();
        await a;
        expect(one._loading).toBe(false);
    });
});

describe('svgIcon', () => {
    it('wraps an icon in a sized <svg> with the Lucide stroke convention', () => {
        const tpl = svgIcon('ICON');
        expect(tpl.strings.join('')).toContain('<svg viewBox="0 0 24 24"');
        expect(tpl.strings.join('')).toContain('stroke="currentColor"');
        expect(tpl.values).toContain('ICON');
        expect(tpl.values).toContain('1em');   // default size
    });
    it('honours a custom size', () => {
        expect(svgIcon('X', { size: '22px' }).values).toContain('22px');
    });
});

describe('safeToFixed', () => {
    it('formats valid numbers', () => {
        expect(safeToFixed(3.14159, 2)).toBe('3.14');
        expect(safeToFixed(100, 0)).toBe('100');
    });
    it('returns fallback for null/undefined/NaN', () => {
        expect(safeToFixed(null)).toBe('--');
        expect(safeToFixed(undefined)).toBe('--');
        expect(safeToFixed(NaN)).toBe('--');
    });
    it('supports custom fallback', () => {
        expect(safeToFixed(null, 1, 'N/A')).toBe('N/A');
    });
});

describe('formatMemory', () => {
    it('formats MB', () => {
        expect(formatMemory(512)).toBe('512 MB');
    });
    it('formats GB', () => {
        expect(formatMemory(1536)).toBe('1.5 GB');
    });
    it('handles null', () => {
        expect(formatMemory(null)).toBe('--');
    });
});

describe('formatUptime', () => {
    it('formats days', () => {
        expect(formatUptime(90000)).toBe('1d 1h');
    });
    it('formats hours', () => {
        expect(formatUptime(7200)).toBe('2h 0m');
    });
    it('formats minutes', () => {
        expect(formatUptime(300)).toBe('5m');
    });
    it('handles null', () => {
        expect(formatUptime(null)).toBe('--');
    });
});

describe('formatWindowSpan', () => {
    it('writes the time a chart covers in minutes, hours and days', () => {
        expect(formatWindowSpan(10 * 60 * 1000)).toBe('10m');
        expect(formatWindowSpan(65 * 60 * 1000)).toBe('1h 5m');
    });

    it('says "<1m" under a minute, rather than "0m"', () => {
        expect(formatWindowSpan(25 * 1000)).toBe('<1m');
    });

    it('writes nothing when nothing is covered yet', () => {
        expect(formatWindowSpan(0)).toBe('');
        expect(formatWindowSpan(undefined)).toBe('');
    });
});

describe('formatCpuFrequency', () => {
    it('writes the speed in whole MHz', () => {
        expect(formatCpuFrequency(1800)).toBe('1800 MHz');
        expect(formatCpuFrequency(599.6)).toBe('600 MHz');
    });

    it('says the processor slowed down instead of a figure that is not its speed', () => {
        expect(formatCpuFrequency(1800, true)).toBe('Slowed down');
        expect(formatCpuFrequency(null, true)).toBe('Slowed down');
    });

    it('writes N/A when no speed is known', () => {
        expect(formatCpuFrequency(null)).toBe('N/A');
        expect(formatCpuFrequency(undefined)).toBe('N/A');
        expect(formatCpuFrequency(Number.NaN)).toBe('N/A');
    });
});

describe('slowedBySupply', () => {
    it('holds for a throttled core of a processor with no throttle counter: a Raspberry Pi short of power', () => {
        expect(slowedBySupply(true, null)).toBe(true);
        expect(slowedBySupply(true, undefined)).toBe(true);
    });

    it('does not for a processor that counts its slowdowns, whose figure is a measured speed', () => {
        expect(slowedBySupply(true, 0)).toBe(false);
        expect(slowedBySupply(true, 42)).toBe(false);
    });

    it('does not for a core that was not throttled', () => {
        expect(slowedBySupply(false, null)).toBe(false);
        expect(slowedBySupply(undefined, null)).toBe(false);
    });
});

describe('formatRate', () => {
    it('formats MB/s', () => {
        expect(formatRate(5.5)).toBe('5.5 MB/s');
    });
    it('formats GB/s', () => {
        expect(formatRate(1500)).toBe('1.5 GB/s');
    });
    it('formats KB/s', () => {
        expect(formatRate(0.5)).toBe('512 KB/s');
    });
    it('handles non-number', () => {
        expect(formatRate('abc')).toBe('0.0 MB/s');
    });
});

describe('fmtDuration', () => {
    it('formats seconds as M:SS', () => {
        expect(fmtDuration(65)).toBe('1:05');
        expect(fmtDuration(0)).toBe('0:00');
        expect(fmtDuration(3661)).toBe('61:01');
    });
    it('returns --:-- for null/NaN', () => {
        expect(fmtDuration(null)).toBe('--:--');
        expect(fmtDuration(undefined)).toBe('--:--');
        expect(fmtDuration(NaN)).toBe('--:--');
    });
});

describe('trackTitle', () => {
    it('is the title the source declared', () => {
        expect(trackTitle({ title: 'So What' })).toBe('So What');
    });
    it('is "Unknown track" when there is none: empty, null, missing, no track at all', () => {
        for (const track of [{ title: '' }, { title: null }, {}, null, undefined]) {
            expect(trackTitle(track)).toBe('Unknown track');
        }
    });
});

describe('getActivityLevelForCPU', () => {
    it('returns correct levels', () => {
        expect(getActivityLevelForCPU(30)).toBe('high');
        expect(getActivityLevelForCPU(10)).toBe('medium');
        expect(getActivityLevelForCPU(2)).toBe('low');
    });
});

describe('getActivityLevelForMemory', () => {
    it('returns correct levels', () => {
        expect(getActivityLevelForMemory(200)).toBe('high');
        expect(getActivityLevelForMemory(50)).toBe('medium');
        expect(getActivityLevelForMemory(10)).toBe('low');
    });
});

describe('getActivityLevelForRate', () => {
    it('returns correct levels', () => {
        expect(getActivityLevelForRate(10)).toBe('high');
        expect(getActivityLevelForRate(3)).toBe('medium');
        expect(getActivityLevelForRate(0.5)).toBe('low');
    });
});

describe('pickPrimaryCoverToken', () => {
    it('returns track token when only track', () => {
        expect(pickPrimaryCoverToken({ cover_token: 'trk' })).toBe('trk');
    });
    it('returns station token when only station', () => {
        expect(pickPrimaryCoverToken({ station_logo_token: 'stn' })).toBe('stn');
    });
    it('returns null for empty item', () => {
        expect(pickPrimaryCoverToken({})).toBeNull();
    });
    it('returns null for null', () => {
        expect(pickPrimaryCoverToken(null)).toBeNull();
    });
    it('prefers track when both present (default)', () => {
        expect(pickPrimaryCoverToken({ cover_token: 'trk', station_logo_token: 'stn' })).toBe('trk');
    });
    it('prefers station when preferStation=true', () => {
        expect(pickPrimaryCoverToken(
            { cover_token: 'trk', station_logo_token: 'stn' },
            { preferStation: true }
        )).toBe('stn');
    });
});

describe('formatTimestamp', () => {
    it('returns -- for null', () => {
        expect(formatTimestamp(null)).toBe('--');
    });
    it('returns -- for undefined', () => {
        expect(formatTimestamp(undefined)).toBe('--');
    });
    it('returns "Just now" for recent timestamps', () => {
        const now = new Date().toISOString();
        expect(formatTimestamp(now)).toBe('Just now');
    });
    it('returns Xm ago for timestamps within an hour', () => {
        const t = new Date(Date.now() - 5 * 60 * 1000).toISOString();
        expect(formatTimestamp(t)).toBe('5m ago');
    });
    it('returns Xh ago for timestamps within 24h', () => {
        const t = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        expect(formatTimestamp(t)).toBe('2h ago');
    });
    it('returns locale string for timestamps older than 24h', () => {
        const t = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
        const result = formatTimestamp(t);
        expect(typeof result).toBe('string');
        expect(result).not.toBe('--');
        expect(result).not.toMatch(/ago/);
    });
});

describe('loadConnection', () => {
    it('sets _connection on success and clears _loading', async () => {
        const host = { _loading: false, _connection: null };
        const conn = { connected: true };
        await loadConnection(host, async () => conn, 'test');
        expect(host._connection).toEqual(conn);
        expect(host._loading).toBe(false);
    });
    it('sets _connection to null on fetch failure', async () => {
        const host = { _loading: false, _connection: { old: true } };
        await loadConnection(host, async () => { throw new Error('fail'); }, 'test');
        expect(host._connection).toBeNull();
        expect(host._loading).toBe(false);
    });
    it('always clears _loading even on failure', async () => {
        const host = { _loading: false, _connection: null };
        await loadConnection(host, async () => { throw new Error('x'); }, 'tag');
        expect(host._loading).toBe(false);
    });

    describe('quiet — a card already shown reads again', () => {
        it('never shows the placeholder, and adopts the answer', async () => {
            const host = { _loading: false, _connection: { connected: true } };
            const seen = [];
            const fresh = { connected: false };
            await loadConnection(host, async () => { seen.push(host._loading); return fresh; },
                'test', { quiet: true });
            expect(seen).toEqual([false]);           // not "Loading…" while it waits
            expect(host._connection).toBe(fresh);
            expect(host._loading).toBe(false);
        });

        it('keeps what the card shows when the read fails', async () => {
            const shown = { connected: true };
            const host = { _loading: false, _connection: shown };
            await loadConnection(host, async () => { throw new Error('offline'); },
                'test', { quiet: true });
            expect(host._connection).toBe(shown);    // not "Sign in" on a failed request
            expect(host._loading).toBe(false);
        });

        it('leaves a first load in progress to clear its own placeholder', async () => {
            const host = { _loading: true, _connection: null };
            await loadConnection(host, async () => ({ connected: true }), 'test', { quiet: true });
            expect(host._loading).toBe(true);
        });
    });
});

describe('reloadCards — a view shown again has its cards read again', () => {
    it('asks each card the selector names, and nothing else', () => {
        const cards = [{ reload: vi.fn() }, { reload: vi.fn() }];
        const view = { querySelectorAll: vi.fn(() => cards) };
        reloadCards(view, 'ag-a, ag-b');
        expect(view.querySelectorAll).toHaveBeenCalledWith('ag-a, ag-b');
        for (const card of cards) expect(card.reload).toHaveBeenCalledTimes(1);
    });

    it('asks nothing of a view that holds none of them', () => {
        expect(() => reloadCards({ querySelectorAll: () => [] }, 'ag-a')).not.toThrow();
    });
});

describe('catalogueErrorMessage', () => {
    it('relays the core reason when an external catalogue refused the request', () => {
        const err = Object.assign(new Error('nope'), {
            status: 503,
            detail: 'The radio catalogue is limiting how often this box may search — please try again in 30s.',
        });
        expect(catalogueErrorMessage(err, 'Search failed')).toContain('try again in 30s');
    });

    it('has its own wording when a 503 carries no reason', () => {
        const err = Object.assign(new Error('nope'), { status: 503 });
        expect(catalogueErrorMessage(err, 'Search failed')).toMatch(/unavailable/i);
    });

    it('keeps the caller fallback for anything that is not a 503', () => {
        // 504 included, and deliberately: the two call sites are the radio, whose
        // routes answer no 504 of their own — the only one reaching here is a
        // proxy timeout, which is not the catalogue's fault.
        for (const status of [400, 401, 500, 502, 504, undefined]) {
            const err = Object.assign(new Error('nope'), { status });
            expect(catalogueErrorMessage(err, 'Search failed')).toBe('Search failed');
        }
    });

    it('does not throw on a null error', () => {
        expect(catalogueErrorMessage(null, 'Search failed')).toBe('Search failed');
    });
});

describe('searchErrorMessage', () => {
    const answered = (status, detail) => Object.assign(new Error(detail || 'x'), { status, detail });

    it('relays the reason the core gives with its 503', () => {
        const reason = 'The search failed: avahi, which the box searches with, does not answer';
        expect(searchErrorMessage(answered(503, reason))).toBe(reason);
    });

    it('says that the box does not answer when nothing did', () => {
        expect(searchErrorMessage(Object.assign(new TypeError('Failed to fetch'), { isNetwork: true })))
            .toBe('The search failed: the box does not answer');
    });

    it('shows no internal words, and never says that nothing was found', () => {
        for (const err of [answered(500, 'UPnP discovery failed'), answered(503, null), new Error('boom'), null]) {
            expect(searchErrorMessage(err)).toBe('The search failed, please try again');
        }
    });
});

describe('radioPlayErrorMessage', () => {
    const NEUTRAL = /^Could not start this station/;
    const refused = (status, detail) => Object.assign(new Error(detail || 'x'), { status, detail });

    it.each([403, 404, 409, 501, 503])('shows the core\'s words for a %i the route answers on purpose',
        (status) => {
            const words = 'HQPlayer Embedded has no output yet, so no sound would reach your DAC.';
            expect(radioPlayErrorMessage(refused(status, words))).toBe(words);
        });

    it.each([500, 502, 504, undefined])('stays neutral for a %s nobody worded', (status) => {
        // An unexpected 500, or a proxy between the browser and the core.
        expect(radioPlayErrorMessage(refused(status, 'Internal Server Error'))).toMatch(NEUTRAL);
    });

    it('stays neutral for a refusal that came without words', () => {
        expect(radioPlayErrorMessage(refused(503, undefined))).toMatch(NEUTRAL);
        expect(radioPlayErrorMessage(null)).toMatch(NEUTRAL);
    });

    it('never blames MPD, which was working', () => {
        // The old wording named it while MPD was fine, and sent people looking there.
        expect(radioPlayErrorMessage(null)).not.toMatch(/MPD/);
    });
});

describe('fmtIsoDate', () => {
    it('keeps the calendar day whatever the viewer timezone', () => {
        // The defect: `new Date('2026-12-31').toLocaleDateString()` renders 30/12/2026 in
        // New York and Honolulu. Parsing the parts in local time cannot shift the day.
        expect(fmtIsoDate('2026-12-31')).toBe(new Date(2026, 11, 31).toLocaleDateString());
    });

    it('formats the first of a month without slipping into the previous one', () => {
        expect(fmtIsoDate('2026-01-01')).toBe(new Date(2026, 0, 1).toLocaleDateString());
    });

    it('returns nothing for an absent date, so callers can fall back', () => {
        expect(fmtIsoDate(null)).toBe('');
        expect(fmtIsoDate(undefined)).toBe('');
        expect(fmtIsoDate('')).toBe('');
    });

    it('shows an unrecognised value as authored rather than inventing a day', () => {
        expect(fmtIsoDate('31/12/2026')).toBe('31/12/2026');
    });
});

describe('isPast', () => {
    afterEach(() => vi.useRealTimers());

    /** Freeze the clock at a UTC instant whose local day differs, to catch a local reading. */
    const freeze = (utcIso) => vi.setSystemTime(new Date(utcIso));

    it('is false on the expiry day itself — a licence is valid through it', () => {
        vi.useFakeTimers();
        freeze('2026-12-31T12:00:00Z');
        expect(isPast('2026-12-31')).toBe(false);
    });

    it('is true the day after', () => {
        vi.useFakeTimers();
        freeze('2027-01-01T00:30:00Z');
        expect(isPast('2026-12-31')).toBe(true);
    });

    it('compares in UTC, matching the core', () => {
        // 23:30 UTC on the 31st is already the 1st in UTC+13. Read locally, the licence
        // would look ended here while the core still considers it live.
        vi.useFakeTimers();
        freeze('2026-12-31T23:30:00Z');
        expect(isPast('2026-12-31')).toBe(false);
    });

    it('is false when there is no date at all', () => {
        expect(isPast(null)).toBe(false);
        expect(isPast('')).toBe(false);
    });
});

describe('KEY_NOT_FOUND', () => {
    it('keeps the sentence the manual quotes, then says who moves a licence', () => {
        expect(KEY_NOT_FOUND).toMatch(/^No license found for this key on this device\. /);
        expect(KEY_NOT_FOUND).toContain('write to support to move it here');
    });
});

describe('planLabel', () => {
    it('names a perpetual licence', () => {
        expect(planLabel('lifetime', null, '1')).toBe('Perpetual · v1.x');
    });

    it('does not call a paid term a trial', () => {
        // The licence server stamps "trial" on every document carrying an end date,
        // including one sold for a year. Relayed raw, three separate screens told a paying
        // customer his plan was "Trial".
        expect(planLabel('term', '2026-12-31')).not.toContain('Trial');
        expect(planLabel('trial', '2026-12-31')).not.toContain('Trial');
    });

    it('carries the end date, formatted without shifting the day', () => {
        expect(planLabel('term', '2026-12-31')).toContain(fmtIsoDate('2026-12-31'));
    });

    it('handles a term with no date rather than printing undefined', () => {
        expect(planLabel('term', null)).toBe('Time-limited');
    });

    it('shows an unknown plan as given instead of inventing one', () => {
        expect(planLabel('enterprise', null)).toBe('enterprise');
        expect(planLabel(null, null)).toBe('—');
    });
});

describe('locationHost', () => {
    // One reading of a UPnP device's address, for the media servers' rows and for the
    // renderers' line: the servers' read it with its port, the renderers' read it again
    // without.
    it.each([
        ['http://192.0.2.42:9791/a3f9/Upnp/device.xml', '192.0.2.42'],
        ['http://renderer.local:8080/desc.xml', 'renderer.local'],
        // An IPv6 host comes in brackets in a URL; the line shows the address alone.
        ['http://[2001:db8::7]:49152/description.xml', '2001:db8::7'],
    ])('reads the address alone from %o', (location, expected) => {
        expect(locationHost(location)).toBe(expected);
    });

    it.each([
        ['http://192.0.2.42:9791/a3f9/Upnp/device.xml', '192.0.2.42:9791'],
        // A port written nowhere is the scheme's: there is none to show.
        ['http://192.0.2.42/a3f9/Upnp/device.xml', '192.0.2.42'],
        // With a port, an IPv6 address keeps its brackets: without them it would not read.
        ['http://[2001:db8::7]:49152/description.xml', '[2001:db8::7]:49152'],
    ])('reads the host a server answers on, port included, from %o', (location, expected) => {
        expect(locationHost(location, { port: true })).toBe(expected);
    });

    it.each([[''], [undefined], [null]])('says nothing of a device without an address (%o)', (location) => {
        expect(locationHost(location)).toBe('');
        expect(locationHost(location, { port: true })).toBe('');
    });

    it('says nothing of an address it cannot read, rather than take the list down', () => {
        expect(locationHost('not a url')).toBe('');
        expect(locationHost('not a url', { port: true })).toBe('');
    });
});
