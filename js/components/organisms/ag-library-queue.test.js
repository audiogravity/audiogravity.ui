/**
 * Unit tests for ag-library-queue.js — the per-source badge + filter logic, the
 * padlock of a streaming track on a box without Pro, the list kept on screen while it
 * is read again, and the play/pause button of the track playing.
 * Logic-only (no DOM mount): lit and the component's imports are mocked so the
 * class imports cleanly, then the view/filter helpers are exercised on a bare
 * instance, and the templates read flattened (test-utils `flat`). The filter is
 * display-only — filtered items keep their real MPD position so removal/playback are
 * unaffected, and Clear acts on the shown set.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
// repeat() renders its items in order here; the key function is kept for the tests.
const repeatKeys = vi.hoisted(() => ({ fn: null }));
vi.mock('lit/directives/repeat.js', () => ({
    repeat: (items, keyFn, template) => { repeatKeys.fn = keyFn; return items.map(template); },
}));
const apiGetMock = vi.fn();
const apiPostMock = vi.fn();
vi.mock('../../api.js', () => ({
    apiGet: (...a) => apiGetMock(...a),
    apiPost: (...a) => apiPostMock(...a),
}));
// The controller follows the player stream; a bare instance carries a stand-in instead.
// Its signature of what plays is the real one: the queue's builds on it.
vi.mock('../../core/PlayerChangeController.js', async (importOriginal) => ({
    ...(await importOriginal()),
    PlayerChangeController: class {},
}));
// The real loadWithState: which of two overlapping reads is the latest is its answer.
vi.mock('../utils-lit.js', async (importOriginal) => ({
    ...(await importOriginal()),
    coverUrl: () => '', fmtDuration: () => '',
}));
// The real Roon tests (needsRoonZone, ROON_ZONE_NEEDED): the queue's must be the browse's.
vi.mock('../library-constants.js', async (importOriginal) => ({
    ...(await importOriginal()),
    queueSourceLabel: () => 'Source',
    originLabel: (o) => ({ qobuz: 'Qobuz', radio: 'Radio', library: 'Library' }[o] || o),
}));
const removeQueueItemMock = vi.fn();
const moveQueueItemMock = vi.fn();
const playQueueItemMock = vi.fn();
const playOutputQueueItemMock = vi.fn();
vi.mock('../../library-api.js', () => ({
    removeQueueItem: (...a) => removeQueueItemMock(...a),
    moveQueueItem: (...a) => moveQueueItemMock(...a),
    playQueueItem: (...a) => playQueueItemMock(...a),
    playOutputQueueItem: (...a) => playOutputQueueItemMock(...a),
}));
const showToastMock = vi.fn();
vi.mock('../../ui-helpers.js', () => ({ showToast: (...a) => showToastMock(...a) }));
// The real icons under the queue's four markers: the real library-constants reads others.
vi.mock('../../ag-icons.js', async (importOriginal) => ({
    ...(await importOriginal()),
    iconPause: 'ICON-PAUSE', iconPlay: 'ICON-PLAY', iconArrowLeft: '', iconDragHandle: 'ICON-GRIP',
}));
vi.mock('../atoms/ag-library-cover.js', () => ({}));
vi.mock('../atoms/ag-pro-lock.js', () => ({}));
vi.mock('../atoms/ag-source-badge.js', () => ({}));
vi.mock('../atoms/ag-filter-bar.js', () => ({}));
// The real rule (isLockedSource); only the way to the licence panel is stood in for.
const openLicensePanelMock = vi.fn();
vi.mock('../../license-tiers.js', async (importOriginal) => ({
    ...(await importOriginal()),
    openLicensePanel: (...a) => openLicensePanelMock(...a),
}));

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AgLibraryQueue, dropNeighbour, movedItems, queueSignature } from './ag-library-queue.js';
import { TRANSITION_GUARD_MS } from '../../player-utils.js';
import { cssRuleBody, flat, readStylesheet } from '../../test-utils.js';

/** Bare instance with sane defaults (no DOM, no lifecycle). */
const el = (overrides = {}) =>
    Object.assign(Object.create(AgLibraryQueue.prototype), {
        // bare instance (no constructor) → stub the swipe controller render()/handlers reference
        _swipe: { swiping: false },
        // …and the player follower: no state known yet, nothing changed.
        _follow: { state: null, changes: 0, follow: vi.fn() },
        _removing: new Set(), _queueOf: null, _toggling: false, _tapping: false, _playPending: null,
        _refreshing: false,
        // …and the drag controller: no row held, no move on its way.
        _drag: { dragging: false }, _moving: 0, _readAgain: false,
        _originFilter: 'all', sourceId: 'src_mpd', zoneId: '', ...overrides,
    });

/** Minimal up-next queue item. */
const item = (origin, position, title = 't') => ({ origin, position, title, is_current: false });

/** A promise and the hands that settle it, for answers made to arrive in a chosen order. */
function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

beforeEach(() => {
    apiGetMock.mockReset();
    apiPostMock.mockReset().mockResolvedValue({ success: true });
    removeQueueItemMock.mockReset().mockResolvedValue(undefined);
    moveQueueItemMock.mockReset().mockResolvedValue({ ok: true });
    playQueueItemMock.mockReset().mockResolvedValue({ ok: true });
    playOutputQueueItemMock.mockReset().mockResolvedValue({ success: true });
    showToastMock.mockReset();
    openLicensePanelMock.mockReset();
});

describe('ag-library-queue — source filter', () => {
    it('_distinctOrigins dedups, preserves first-seen order, ignores empties', () => {
        const got = el()._distinctOrigins([
            { origin: 'qobuz' }, { origin: 'radio' }, { origin: 'qobuz' },
            { origin: '' }, { origin: undefined },
        ]);
        expect(got).toEqual(['qobuz', 'radio']);
    });

    it('single-source up-next is not "mixed" and offers no filter options', () => {
        const upNext = [item('qobuz', 0), item('qobuz', 1)];
        const v = el()._filterView(upNext);
        expect(v.mixed).toBe(false);
        expect(v.shownNext).toBe(upNext);
        expect(v.filterOpts).toEqual([]);
    });

    it('mixed up-next defaults to showing every source, with All + one option per origin', () => {
        const upNext = [item('qobuz', 0), item('radio', 1)];
        const v = el({ _originFilter: 'all' })._filterView(upNext);
        expect(v.mixed).toBe(true);
        expect(v.activeFilter).toBe('all');
        expect(v.shownNext).toHaveLength(2);
        expect(v.filterOpts).toEqual([
            { label: 'All', value: 'all' },
            { label: 'Qobuz', value: 'qobuz' },
            { label: 'Radio', value: 'radio' },
        ]);
    });

    it('origins come from up-next only — a current-only origin is not a filter option', () => {
        // Only up-next items are passed; the current track never contributes an origin.
        const upNext = [item('radio', 1), item('radio', 2)];
        const v = el()._filterView(upNext);
        expect(v.mixed).toBe(false); // single up-next source, even if current is Qobuz
    });

    it('filtering keeps only the chosen source and preserves real MPD positions', () => {
        const upNext = [item('qobuz', 0), item('radio', 1), item('qobuz', 2)];
        const v = el({ _originFilter: 'qobuz' })._filterView(upNext);
        expect(v.shownNext.map(i => i.position)).toEqual([0, 2]);
    });

    it('a stale filter (its source gone from up-next) falls back to all for display', () => {
        const upNext = [item('qobuz', 0), item('radio', 1)];
        const v = el({ _originFilter: 'tidal' })._filterView(upNext);
        expect(v.activeFilter).toBe('all');
        expect(v.shownNext).toHaveLength(2);
    });

    it('_onFilterChange updates the active filter', () => {
        const e = el();
        e._onFilterChange({ detail: { value: 'radio' } });
        expect(e._originFilter).toBe('radio');
    });
});

describe('ag-library-queue — Clear respects the filter', () => {
    it('_clear removes only the shown (filtered) items, not the whole queue', async () => {
        const e = el({ _originFilter: 'qobuz', sourceId: 'src_qobuz' });
        // queue_id differs from position to prove removal keys on the stable id.
        e._queue = { items: [
            { origin: 'qobuz', position: 0, queue_id: '90', is_current: true },   // current — never deleted
            { origin: 'qobuz', position: 1, queue_id: '91', is_current: false },
            { origin: 'radio', position: 2, queue_id: '92', is_current: false },  // filtered out — kept
            { origin: 'qobuz', position: 3, queue_id: '93', is_current: false },
        ] };
        e._load = vi.fn().mockResolvedValue(undefined); // stub the reload
        await e._clear();
        const removed = removeQueueItemMock.mock.calls.map(c => c[1]).sort();
        expect(removed).toEqual(['91', '93']);   // qobuz up-next, by stable song id
    });

    it('_clear with no filter clears every up-next item', async () => {
        const e = el({ _originFilter: 'all', sourceId: 'src_qobuz' });
        e._queue = { items: [
            { origin: 'qobuz', position: 0, queue_id: '90', is_current: true },
            { origin: 'qobuz', position: 1, queue_id: '91', is_current: false },
            { origin: 'radio', position: 2, queue_id: '92', is_current: false },
        ] };
        e._load = vi.fn().mockResolvedValue(undefined);
        await e._clear();
        const removed = removeQueueItemMock.mock.calls.map(c => c[1]).sort();
        expect(removed).toEqual(['91', '92']);
    });
});

describe('ag-library-queue — _load prunes a stale filter', () => {
    it('drops a filter whose source is no longer up-next', async () => {
        apiGetMock.mockResolvedValue({ items: [
            { origin: 'radio', position: 0, is_current: true },
            { origin: 'radio', position: 1, is_current: false },
        ] });
        const e = el({ _originFilter: 'qobuz', sourceId: 'src_mpd' });
        await e._load();
        expect(e._originFilter).toBe('all');
    });

    it('keeps a filter whose source is still up-next', async () => {
        apiGetMock.mockResolvedValue({ items: [
            { origin: 'qobuz', position: 0, is_current: false },
            { origin: 'radio', position: 1, is_current: false },
        ] });
        const e = el({ _originFilter: 'qobuz', sourceId: 'src_mpd' });
        await e._load();
        expect(e._originFilter).toBe('qobuz');
    });
});


describe('ag-library-queue — truthful removal', () => {
    // The backend now refuses truthfully (503 with MPD's reason); these pin
    // that the organism relays it instead of a console line nobody sees.
    const inst = (queueItems) => {
        const i = el({ _queue: { items: queueItems } });
        i._isRoon = () => false;
        i._load = vi.fn();
        return i;
    };

    it('_remove relays the refusal as a toast and re-syncs the list', async () => {
        removeQueueItemMock.mockRejectedValue(
            new Error('MPD refused to remove queue item 7: ACK [50@0] {deleteid} No such song'));
        const i = inst([]);
        await i._remove(7);
        expect(showToastMock).toHaveBeenCalledWith(
            'error', 'Remove failed', expect.stringContaining('No such song'));
        expect(i._load).toHaveBeenCalled(); // list re-synced with what MPD holds
    });

    it('_remove stays silent on success', async () => {
        const i = inst([]);
        await i._remove(7);
        expect(showToastMock).not.toHaveBeenCalled();
    });

    it('_clear sweeps past failures and summarises them in ONE toast', async () => {
        removeQueueItemMock
            .mockRejectedValueOnce(new Error('gone from the queue'))
            .mockResolvedValueOnce(undefined);
        const i = inst([
            { ...item('qobuz', 0), queue_id: 1 },
            { ...item('qobuz', 1), queue_id: 2 },
        ]);
        await i._clear();
        expect(removeQueueItemMock).toHaveBeenCalledTimes(2); // the sweep finished
        expect(showToastMock).toHaveBeenCalledTimes(1);
        expect(showToastMock.mock.calls[0][2]).toContain('1 track');
        expect(showToastMock.mock.calls[0][2]).toContain('gone from the queue');
    });

    it('_clear stays silent when every removal succeeds', async () => {
        const i = inst([{ ...item('qobuz', 0), queue_id: 1 }]);
        await i._clear();
        expect(showToastMock).not.toHaveBeenCalled();
    });
});

describe('ag-library-queue — a streaming track on a box without Pro', () => {
    // There the relays refuse every streaming track, those queued during the trial
    // included, and the player skips them: a queue of nothing else stops without a word
    // on screen. The core marks each such track (`pro`); the view says it in advance.
    const STARTER = { status: 'starter', pro: false };
    const PRO = { status: 'lifetime', pro: true };
    const track = (over = {}) => ({ origin: 'qobuz', position: 1, queue_id: '91', title: 'T',
        duration: 200, is_current: false, pro: true, ...over });
    const view = (license, ...items) => el({ _license: license, _queue: { items } });
    /** The rendered up-next rows, one string each. */
    const rows = (e) => flat(e.render()).split('<div class="ag-swipe-wrap">').slice(1);

    it('wears the Pro tint, and the padlock where its duration stood', () => {
        const [row] = rows(view(STARTER, track()));
        expect(row).toContain('lib-queue-row--locked');
        expect(row).toContain('<ag-pro-lock></ag-pro-lock>');
        expect(row).not.toContain('lib-queue-dur');
    });

    it('can still be removed, by its button or by a swipe', () => {
        const [row] = rows(view(STARTER, track()));
        expect(row).toContain('ag-swipe-reveal');
        expect(row).toContain('lib-queue-more');
    });

    it.each([
        ['on a box with Pro', PRO, track()],
        ['while the licence is not read yet', null, track()],
        ['for what a Starter box plays', STARTER, track({ origin: 'library', pro: false })],
        ['from a core that does not mark its tracks', STARTER, track({ pro: undefined })],
    ])('is a track like any other %s', (_, license, queued) => {
        const [row] = rows(view(license, queued));
        expect(row).not.toContain('lib-queue-row--locked');
        expect(row).not.toContain('ag-pro-lock');
        expect(row).toContain('lib-queue-dur');
    });

    it('marks only the tracks it will skip in a mixed queue', () => {
        const marked = rows(view(STARTER, track({ origin: 'library', pro: false, queue_id: '90' }),
            track(), track({ origin: 'radio', pro: false, queue_id: '92' })))
            .map((row) => row.includes('lib-queue-row--locked'));
        expect(marked).toEqual([false, true, false]);
    });

    it('marks the track playing when it is one', () => {
        const out = flat(view(STARTER, track({ is_current: true, position: 0 })).render());
        expect(out).toContain('lib-queue-now--locked');
        expect(out).toContain('<ag-pro-lock></ag-pro-lock>');
        const free = flat(view(PRO, track({ is_current: true, position: 0 })).render());
        expect(free).not.toContain('lib-queue-now--locked');
        expect(free).not.toContain('ag-pro-lock');
    });

    it('leads its padlock to the licence panel', () => {
        const e = view(STARTER);
        const tap = e._renderLock().values.find((v) => typeof v === 'function');
        tap();
        expect(openLicensePanelMock).toHaveBeenCalledWith(STARTER);
    });

    it('does not open the panel at the end of a swipe', () => {
        const e = view(STARTER);
        e._swipe.swiping = true;
        e._renderLock().values.find((v) => typeof v === 'function')();
        expect(openLicensePanelMock).not.toHaveBeenCalled();
    });

    it('draws its padlock as a real button, in the padlock button\'s one style', () => {
        expect(flat(view(STARTER)._renderLock())).toMatch(/<button class="plain-btn pro-lock-btn"/);
    });

    it('gives that small mark a finger\'s room, without moving the row', () => {
        // An invisible margin, as the progress bar's (progress-bar.css). One style for every
        // padlock button (pro-lock.css): the player's "Next" wears it too.
        const sheet = readStylesheet('css', 'components', 'pro-lock.css');
        expect(cssRuleBody(sheet, '.pro-lock-btn')).toMatch(/position:\s*relative/);
        expect(cssRuleBody(sheet, '.pro-lock-btn::before')).toMatch(/position:\s*absolute;[\s\S]*inset:\s*-10px -8px/);
    });
});

describe('ag-library-queue — the list stays on screen while it is read again', () => {
    // A removal used to read the whole queue again behind "Loading…": the list blanked,
    // every cover was drawn again, and the reader was sent back to the top of it.
    /** A queue of up-next library tracks, by song id. */
    const queueOf = (...ids) => ({ items: ids.map((id, i) => ({
        origin: 'library', position: i, queue_id: id, title: `t${id}`, is_current: false })) });
    const ids = (e) => e._queue.items.map(i => i.queue_id);

    it('says "Loading…" only while there is nothing to show', () => {
        expect(flat(el({ _loading: true, _queue: null }).render())).toContain('Loading…');
        const shown = flat(el({ _loading: true, _queue: queueOf('1', '2') }).render());
        expect(shown).not.toContain('Loading…');
        expect(shown.split('<div class="ag-swipe-wrap">')).toHaveLength(3);
    });

    it('takes a removed track off at once, before the box answers, then reads the queue', async () => {
        const answer = deferred();
        removeQueueItemMock.mockReturnValue(answer.promise);
        const e = el({ _queue: queueOf('1', '2', '3') });
        e._load = vi.fn();
        const done = e._remove('2');
        expect(ids(e)).toEqual(['1', '3']);
        expect(e._load).not.toHaveBeenCalled();
        answer.resolve();
        await done;
        expect(e._load).toHaveBeenCalledTimes(1);
    });

    it('a refused removal puts the track back, with the box\'s reason', async () => {
        removeQueueItemMock.mockRejectedValue(new Error('No such song'));
        apiGetMock.mockResolvedValue(queueOf('1', '2'));
        const e = el({ _queue: queueOf('1', '2') });
        await e._remove('2');
        expect(showToastMock).toHaveBeenCalledWith('error', 'Remove failed', 'No such song');
        expect(ids(e)).toEqual(['1', '2']);
    });

    it('drops the answer of a read that left before a removal', async () => {
        const before = deferred();
        apiGetMock.mockReturnValueOnce(before.promise).mockResolvedValueOnce(queueOf('1', '3'));
        const e = el({ _queue: queueOf('1', '2', '3') });
        const stale = e._load();
        await e._remove('2');
        expect(ids(e)).toEqual(['1', '3']);
        before.resolve(queueOf('1', '2', '3'));   // track 2 still in it
        await stale;
        expect(ids(e)).toEqual(['1', '3']);
    });

    it('drops it too when it answers while the removal is still on its way', async () => {
        // The window the next read cannot cover: it starts only once the box has answered.
        const before = deferred();
        const removal = deferred();
        apiGetMock.mockReturnValueOnce(before.promise).mockResolvedValueOnce(queueOf('1', '3'));
        removeQueueItemMock.mockReturnValue(removal.promise);
        const e = el({ _queue: queueOf('1', '2', '3') });
        const stale = e._load();
        const removing = e._remove('2');
        before.resolve(queueOf('1', '2', '3'));
        await stale;
        expect(ids(e)).toEqual(['1', '3']);   // not back under the finger
        removal.resolve();
        await removing;
        expect(ids(e)).toEqual(['1', '3']);
    });

    it('keeps out a track whose removal is still on its way from a reading started after it', async () => {
        // Two quick removals: the reading after the first can leave before the box has
        // taken the second.
        const removalOf = { 2: deferred(), 3: deferred() };
        removeQueueItemMock.mockImplementation((_s, id) => removalOf[id].promise);
        apiGetMock.mockResolvedValueOnce(queueOf('1', '3'))   // after 2: 3 not taken yet
            .mockResolvedValueOnce(queueOf('1'));               // after 3
        const e = el({ _queue: queueOf('1', '2', '3') });
        const first = e._remove('2');
        const second = e._remove('3');
        expect(ids(e)).toEqual(['1']);
        removalOf[2].resolve();
        await first;
        expect(ids(e)).toEqual(['1']);   // 3 not back
        removalOf[3].resolve();
        await second;
        expect(ids(e)).toEqual(['1']);
    });

    it('keeps the tracks of a Clear out of a reading made during the sweep', async () => {
        // A change of track, or a Refresh, while the removals go one by one.
        const removalOf = { 2: deferred(), 3: deferred() };
        removeQueueItemMock.mockImplementation((_s, id) => removalOf[id].promise);
        const playing = { origin: 'library', position: 0, queue_id: '1', is_current: true };
        apiGetMock.mockResolvedValueOnce({ items: [playing, ...queueOf('3').items] })   // during
            .mockResolvedValueOnce({ items: [playing] });                                // after
        const e = el({ _queue: { items: [playing, ...queueOf('2', '3').items] } });
        const clearing = e._clear();
        removalOf[2].resolve();
        await e._load();
        expect(ids(e)).toEqual(['1']);
        removalOf[3].resolve();
        await clearing;
        expect(ids(e)).toEqual(['1']);
    });

    it('keeps a Clear\'s track out of a reading that left before the box took it, answered after', async () => {
        const removalOf = { 2: deferred(), 3: deferred() };
        removeQueueItemMock.mockImplementation((_s, id) => removalOf[id].promise);
        const reading = deferred();
        apiGetMock.mockReturnValueOnce(reading.promise).mockResolvedValueOnce({ items: [] });
        const e = el({ _queue: queueOf('2', '3') });
        const clearing = e._clear();
        const during = e._load();      // leaves before the box takes either removal
        removalOf[2].resolve();        // 2 answered; 3 still on its way
        await Promise.resolve();
        reading.resolve(queueOf('2', '3'));
        await during;
        expect(ids(e)).toEqual([]);    // neither back
        removalOf[3].resolve();
        await clearing;
    });

    it('keeps the newest read when an older one answers last', async () => {
        const older = deferred();
        const newer = deferred();
        apiGetMock.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
        const e = el({ _queue: queueOf('1') });
        const a = e._load();
        const b = e._load();
        newer.resolve(queueOf('1', '2'));
        await b;
        older.resolve(queueOf('9'));
        await a;
        expect(ids(e)).toEqual(['1', '2']);
    });

    it('Clear takes the shown tracks off at once, and keeps the one playing', async () => {
        const answer = deferred();
        removeQueueItemMock.mockReturnValue(answer.promise);
        const e = el({ _queue: { items: [
            { origin: 'library', position: 0, queue_id: '1', is_current: true },
            ...queueOf('2', '3').items,
        ] } });
        e._load = vi.fn();
        const done = e._clear();
        expect(ids(e)).toEqual(['1']);
        answer.resolve();
        await done;
        expect(removeQueueItemMock.mock.calls.map(c => c[1])).toEqual(['2', '3']);
    });

    it('keys each row by its song id — a Roon row, which has none, by its position', () => {
        flat(el({ _queue: queueOf('7') }).render());
        expect(repeatKeys.fn({ queue_id: '7', position: 3 })).toBe('7');
        expect(repeatKeys.fn({ queue_id: null, position: 3 })).toBe('position:3');
    });

    it('lets go of what it shows for another queue, not between the box\'s own sources', () => {
        const e = el({ _queue: queueOf('1'), _queueOf: 'box', sourceId: 'src_mpd' });
        e.sourceId = 'src_qobuz';
        e.willUpdate(new Map([['sourceId', 'src_mpd']]));
        expect(e._queue).not.toBeNull();   // the same MPD queue
        e.sourceId = 'src_roon';
        e.zoneId = 'zone-1';
        e.willUpdate(new Map([['sourceId', 'src_qobuz']]));
        expect(e._queue).toBeNull();       // a Roon zone's: another queue
    });

    it('drops a reading of the queue it has left, answering after the move', async () => {
        const out = deferred();
        apiGetMock.mockReturnValueOnce(out.promise);
        const e = el({ _queue: queueOf('1'), _queueOf: 'box', sourceId: 'src_mpd' });
        const reading = e._load();
        e.sourceId = 'src_roon';
        e.zoneId = 'zone-1';
        e.willUpdate(new Map([['sourceId', 'src_mpd']]));
        out.resolve(queueOf('1', '2'));   // the box's queue, under a Roon zone's name
        await reading;
        expect(e._queue).toBeNull();
    });

    it('greys Refresh while its reading is out, and a second tap meanwhile reads nothing', async () => {
        const out = deferred();
        apiGetMock.mockReturnValueOnce(out.promise);
        const e = el({ _queue: queueOf('1') });
        const refresh = () => e.render();
        const button = (t) => flat(t).match(/<button class="lib-queue-action"[^>]*>Refresh/)[0];
        expect(button(refresh())).toContain('aria-disabled=false');
        const first = e._refresh();
        expect(button(refresh())).toContain('aria-disabled=true');
        await e._refresh();
        expect(apiGetMock).toHaveBeenCalledTimes(1);
        out.resolve(queueOf('1'));
        await first;
        expect(button(refresh())).toContain('aria-disabled=false');
    });

    it('wires the Refresh button to that reading', () => {
        const e = el({ _queue: queueOf('1') });
        e._refresh = vi.fn();
        const tpl = e.render();
        // The handler bound right after the Refresh button's aria-disabled value.
        const handlers = [];
        (function walk(node) {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) { node.forEach(walk); return; }
            if (node.strings) {
                node.strings.forEach((s, i) => {
                    if (/@click=$/.test(s.trimEnd()) && node.strings[i + 1]?.trimStart().startsWith('>Refresh')) handlers.push(node.values[i]);
                    walk(node.values[i]);
                });
            }
        })(tpl);
        expect(handlers).toHaveLength(1);
        handlers[0]();
        expect(e._refresh).toHaveBeenCalledTimes(1);
    });

    it('follows the player only while shown', () => {
        const e = el({ visible: true });
        e._load = vi.fn();
        e.updated(new Map([['visible', false]]));
        expect(e._follow.follow).toHaveBeenLastCalledWith(true);
        e.visible = false;
        e.updated(new Map([['visible', true]]));
        expect(e._follow.follow).toHaveBeenLastCalledWith(false);
    });
});

describe('ag-library-queue — up next is what comes after the track playing', () => {
    // It listed every track but the current one, those before it too — played, or skipped,
    // and not to play again: a track moved to the top of the list would have landed there.
    const track = (id, position, extra = {}) => ({ origin: 'library', position, queue_id: id,
        title: `t${id}`, is_current: false, ...extra });
    const QUEUE = [track('1', 0), track('2', 1, { is_current: true }), track('3', 2), track('4', 3)];
    const titles = (e) => [...flat(e.render()).matchAll(/lib-queue-col-t">([^<]*)</g)].map(m => m[1]);

    it('lists the tracks after the current one, and counts them alone', () => {
        const e = el({ _queue: { items: QUEUE } });
        expect(titles(e)).toEqual(['t3', 't4']);
        expect(flat(e.render())).toContain('2 tracks');
    });

    it('lists every other track in random order, any of which can come next', () => {
        const e = el({ _queue: { items: QUEUE, shuffle: true } });
        expect(titles(e)).toEqual(['t1', 't3', 't4']);
    });

    it('lists the whole queue when nothing is current', () => {
        const e = el({ _queue: { items: QUEUE.map(i => ({ ...i, is_current: false })) } });
        expect(titles(e)).toEqual(['t1', 't2', 't3', 't4']);
    });

    it('goes on, when the queue repeats, with the tracks before the current one: they play again after the last', () => {
        const e = el({ _queue: { items: QUEUE, repeat: true } });
        expect(titles(e)).toEqual(['t3', 't4', 't1']);
        expect(flat(e.render())).toContain('3 tracks');
    });

    it('lists the queue in its own order when it repeats in random order, or with nothing current', () => {
        expect(titles(el({ _queue: { items: QUEUE, repeat: true, shuffle: true } }))).toEqual(['t1', 't3', 't4']);
        const none = QUEUE.map(i => ({ ...i, is_current: false }));
        expect(titles(el({ _queue: { items: none, repeat: true } }))).toEqual(['t1', 't2', 't3', 't4']);
    });

    it('still offers Clear when only played tracks are left, and Clear takes them', async () => {
        const items = [track('1', 0), track('2', 1, { is_current: true })];
        const e = el({ _queue: { items } });
        e._load = vi.fn();
        expect(titles(e)).toEqual([]);
        expect(flat(e.render())).toContain('>Clear</button>');
        await e._clear();
        expect(removeQueueItemMock.mock.calls.map(c => c[1])).toEqual(['1']);
    });
});

describe('ag-library-queue — moving a track by its handle', () => {
    const track = (id, position, extra = {}) => ({ origin: 'library', position, queue_id: id,
        title: `t${id}`, is_current: false, ...extra });
    const ids = (e) => e._queue.items.map(i => i.queue_id);
    /** The rendered rows, one string each. */
    const rows = (e) => flat(e.render()).split('<div class="ag-swipe-wrap">').slice(1);

    it('gives each row of the box\'s queue a handle — a real button', () => {
        const [row] = rows(el({ _queue: { items: [track('5', 0)] } }));
        expect(row).toMatch(/<button class="plain-btn lib-queue-grip" aria-label="Move"/);
        expect(row).toContain('ICON-GRIP');
        expect(row).toContain('aria-disabled=false');
        expect(row).not.toContain('lib-queue-row--fixed');
    });

    it('greys the handles in random order', () => {
        const [row] = rows(el({ _queue: { items: [track('5', 0)], shuffle: true } }));
        expect(row).toContain('aria-disabled=true');
    });

    it('wires the handle\'s gesture to the row\'s track, and off in random order', () => {
        const e = el();
        const wiring = (shuffle) => e._renderHandle({ queue_id: '5' }, shuffle).values.find(v => v?._$litDirective$);
        expect(wiring(false).values.slice(1)).toEqual(['5', true]);
        expect(wiring(true).values.slice(1)).toEqual(['5', false]);
        expect(wiring(false).values[0]).toBe(e._drag);
    });

    it('gives a Roon row none, the cover taking its column', () => {
        const e = el({ sourceId: 'src_roon', zoneId: 'z', _queue: { items: [
            { origin: 'roon', position: 0, queue_id: null, title: 'r', is_current: false }] } });
        const [row] = rows(e);
        expect(row).not.toContain('lib-queue-grip');
        expect(row).toContain('lib-queue-row--fixed');
    });

    it('lays the handle out in a column of its own, 44px to the finger, and nothing else', () => {
        const sheet = readStylesheet('css', 'components', 'library-queue.css');
        expect(cssRuleBody(sheet, '.lib-queue-row')).toMatch(/grid-template-columns:\s*auto 1fr auto auto;/);
        expect(cssRuleBody(sheet, '.lib-queue-play')).toMatch(/grid-template-columns:\s*36px 1fr;/);
        expect(cssRuleBody(sheet, '.lib-queue-play')).toMatch(/gap:\s*var\(--spacing-md\);/);
        // The whole row plays its track: a mouse sees it.
        expect(cssRuleBody(sheet, '.lib-queue-row.lib-queue-row--plays')).toMatch(/cursor:\s*pointer;/);
        expect(cssRuleBody(sheet, '.lib-queue-row.lib-queue-row--fixed')).toMatch(/grid-template-columns:\s*36px 1fr auto auto;/);
        // A row without a handle that plays (HQPlayer's list, a speaker's): its one button
        // holds the cover and the words, so it takes both columns — in the 36px one alone
        // the titles had no width.
        expect(cssRuleBody(sheet, '.lib-queue-row--fixed > .lib-queue-play')).toMatch(/grid-column:\s*span 2;/);
        expect(cssRuleBody(sheet, '.lib-queue-grip')).toMatch(/position:\s*relative;[\s\S]*width:\s*24px;[\s\S]*height:\s*36px;/);
        expect(cssRuleBody(sheet, '.lib-queue-grip::before')).toMatch(/inset:\s*-4px -10px;/);
        // Its dots stroked as the removal arrow is: the two read alike, in the same colour.
        const stroke = /stroke:\s*currentcolor;\s*fill:\s*none;\s*stroke-width:\s*2;/;
        expect(cssRuleBody(sheet, '.lib-queue-grip svg')).toMatch(stroke);
        expect(cssRuleBody(sheet, '.lib-queue-more svg')).toMatch(stroke);
        expect(cssRuleBody(sheet, '.lib-queue-grip[aria-disabled="true"]')).toMatch(/opacity:\s*0\.5;/);
    });

    it('draws the handle\'s dots as Lucide does, for its svg\'s stroke to reach them', () => {
        // A dot's own fill or stroke beats the one its svg hands down: filled, unstroked,
        // each came out half as wide as Lucide's — paler than the arrow, in the same colour.
        const icons = readFileSync(path.join(process.cwd(), 'js', 'ag-icons.js'), 'utf8');
        const grip = icons.match(/export const iconDragHandle = svg`([^`]*)`/)[1];
        expect(grip.match(/<circle cx="(9|15)" cy="(5|12|19)" r="1"\/>/g)).toHaveLength(6);
        expect(grip).not.toMatch(/fill=|stroke=/);
    });

    describe('dropNeighbour — the track a dropped one lands beside', () => {
        // Shown: B C D E F (the current one above them, not shown).
        const shown = ['B', 'C', 'D', 'E', 'F'].map(id => ({ queue_id: id }));
        it.each([
            ['to the top: before the first, right after the current one', 4, 0, { before: 'B' }],
            ['down past one', 0, 1, { before: 'D' }],
            ['to the end: after the last', 0, 4, { after: 'F' }],
            ['up past one', 3, 2, { before: 'D' }],
            ['the last but one to the end', 3, 4, { after: 'F' }],
        ])('%s', (_, from, toIndex, neighbour) => {
            expect(dropNeighbour(shown, from, toIndex)).toEqual(neighbour);
        });

        it('names a shown track: those a filter hides keep their places around it', () => {
            // Queue: current, B(q), C(r), D(q), E(r), F(q); shown under q: B D F.
            const q = [{ queue_id: 'B' }, { queue_id: 'D' }, { queue_id: 'F' }];
            expect(dropNeighbour(q, 2, 0)).toEqual({ before: 'B' });   // F to the top
            expect(dropNeighbour(q, 0, 2)).toEqual({ after: 'F' });    // B to the end
            expect(dropNeighbour(q, 0, 1)).toEqual({ before: 'F' });   // B between D and F
        });

        it('names none when no other row is shown', () => {
            expect(dropNeighbour([{ queue_id: 'B' }], 0, 0)).toBeNull();
        });
    });

    describe('movedItems — the queue as the box will hold it', () => {
        const queue = ['a', 'b', 'c', 'd'].map((id, position) => ({ queue_id: id, position }));
        it('moves the track before its neighbour and numbers every position again', () => {
            const out = movedItems(queue, 'd', { before: 'b' });
            expect(out.map(i => i.queue_id)).toEqual(['a', 'd', 'b', 'c']);
            expect(out.map(i => i.position)).toEqual([0, 1, 2, 3]);
            expect(out[0]).toBe(queue[0]);   // an unmoved track keeps its object
        });
        it('moves the track after its neighbour, from above it or below it', () => {
            expect(movedItems(queue, 'a', { after: 'c' }).map(i => i.queue_id)).toEqual(['b', 'c', 'a', 'd']);
            expect(movedItems(queue, 'd', { after: 'a' }).map(i => i.queue_id)).toEqual(['a', 'd', 'b', 'c']);
            expect(movedItems(queue, 'b', { after: 'd' }).map(i => i.queue_id)).toEqual(['a', 'c', 'd', 'b']);
        });
        it('leaves the queue alone for a track, or a neighbour, it does not hold', () => {
            expect(movedItems(queue, 'zz', { before: 'a' })).toBe(queue);
            expect(movedItems(queue, 'a', { after: 'zz' })).toBe(queue);
        });
    });

    it('moves the track at once, before the box answers, then reads the queue', async () => {
        const answer = deferred();
        moveQueueItemMock.mockReturnValue(answer.promise);
        const e = el({ _queue: { items: [track('1', 0, { is_current: true }), track('2', 1), track('3', 2)] } });
        e._load = vi.fn();
        const done = e._move('3', 0);   // dropped at the top
        expect(ids(e)).toEqual(['1', '3', '2']);
        expect(moveQueueItemMock).toHaveBeenCalledWith('src_mpd', '3', { before: '2' });
        expect(e._load).not.toHaveBeenCalled();
        answer.resolve({ ok: true });
        await done;
        expect(e._load).toHaveBeenCalledTimes(1);
    });

    it('does nothing when dropped where it was', async () => {
        const e = el({ _queue: { items: [track('2', 0), track('3', 1)] } });
        await e._move('3', 1);
        expect(moveQueueItemMock).not.toHaveBeenCalled();
    });

    it('a refused move puts the track back, with the box\'s reason', async () => {
        moveQueueItemMock.mockRejectedValue(new Error('No such song'));
        apiGetMock.mockResolvedValue({ items: [track('2', 0), track('3', 1)] });
        const e = el({ _queue: { items: [track('2', 0), track('3', 1)] } });
        await e._move('3', 0);
        expect(showToastMock).toHaveBeenCalledWith('error', 'Move failed', 'No such song');
        expect(ids(e)).toEqual(['2', '3']);
    });

    describe('when the queue repeats', () => {
        // Shown: 3 4, then 1 — the track before the current one, again after the last.
        const repeating = () => {
            const e = el({ _queue: { items: [track('1', 0), track('2', 1, { is_current: true }),
                track('3', 2), track('4', 3)], repeat: true } });
            e._load = vi.fn();
            return e;
        };
        const shown = (e) => e._view().shownNext.map(i => i.queue_id);

        it('moves a track that plays again after the last to the top: it plays next', async () => {
            const e = repeating();
            await e._move('1', 0);
            expect(moveQueueItemMock).toHaveBeenCalledWith('src_mpd', '1', { before: '3' });
            expect(shown(e)).toEqual(['1', '3', '4']);
        });

        it('moves a track to the end: it plays last, once the queue has started over', async () => {
            const e = repeating();
            await e._move('3', 2);
            expect(moveQueueItemMock).toHaveBeenCalledWith('src_mpd', '3', { after: '1' });
            expect(shown(e)).toEqual(['4', '1', '3']);
        });
    });

    it('holds a reading back while a row is held, asks the box nothing, and reads once it is let go', async () => {
        apiGetMock.mockResolvedValue({ items: [track('9', 0)] });
        const e = el({ _queue: { items: [track('2', 0)] } });
        e._drag.dragging = true;
        await e._load();
        expect(apiGetMock).not.toHaveBeenCalled();   // a reading thrown away would be read for nothing
        expect(ids(e)).toEqual(['2']);      // not under the finger
        expect(e._readAgain).toBe(true);
        e._drag.dragging = false;
        e._resumeReadings();
        await vi.waitFor(() => expect(ids(e)).toEqual(['9']));
        expect(e._readAgain).toBe(false);
    });

    it('holds back the answer of a reading that left before a row was taken', async () => {
        const answer = deferred();
        apiGetMock.mockReturnValue(answer.promise);
        const e = el({ _queue: { items: [track('2', 0)] } });
        const reading = e._load();
        e._drag.dragging = true;            // taken while the reading is out
        answer.resolve({ items: [track('9', 0)] });
        await reading;
        expect(ids(e)).toEqual(['2']);
        expect(e._readAgain).toBe(true);
    });

    it('holds back a reading that left before a move: it would show the old order', async () => {
        const answer = deferred();
        moveQueueItemMock.mockReturnValue(answer.promise);
        const left = deferred();
        apiGetMock.mockReturnValueOnce(left.promise)                              // left before the move
            .mockResolvedValueOnce({ items: [track('3', 0), track('2', 1)] });   // after it
        const e = el({ _queue: { items: [track('2', 0), track('3', 1)] } });
        const reading = e._load();
        const moving = e._move('3', 0);
        left.resolve({ items: [track('2', 0), track('3', 1)] });
        await reading;
        expect(ids(e)).toEqual(['3', '2']);  // the old order did not come back
        answer.resolve({ ok: true });
        await moving;
        expect(ids(e)).toEqual(['3', '2']);
        expect(apiGetMock).toHaveBeenCalledTimes(2);
    });

    it('asks the box nothing for a reading wanted while a move is on its way, and reads after it', async () => {
        const answer = deferred();
        moveQueueItemMock.mockReturnValue(answer.promise);
        apiGetMock.mockResolvedValue({ items: [track('3', 0), track('2', 1)] });
        const e = el({ _queue: { items: [track('2', 0), track('3', 1)] } });
        const moving = e._move('3', 0);
        await e._load();
        expect(apiGetMock).not.toHaveBeenCalled();
        answer.resolve({ ok: true });
        await moving;
        expect(apiGetMock).toHaveBeenCalledTimes(1);
        expect(e._readAgain).toBe(false);
    });

    it('tells a toggle of the random order, or of the repeat, as a change, for the list to follow it', () => {
        const mpd = (shuffle, repeat = false) => ({ sources: [{ protocol: 'mpd', source_id: 'src_mpd', playing: true,
            playback_status: 'Playing', title: 't', shuffle, repeat }] });
        expect(queueSignature(mpd(false))).not.toBe(queueSignature(mpd(true)));
        expect(queueSignature(mpd(false))).not.toBe(queueSignature(mpd(false, true)));
        expect(queueSignature(mpd(false))).toBe(queueSignature(mpd(false)));
    });
});

describe('ag-library-queue — a tap on a track plays it', () => {
    const track = (id, position, extra = {}) => ({ origin: 'library', position, queue_id: id,
        title: `t${id}`, is_current: false, ...extra });
    const rows = (e) => flat(e.render()).split('<div class="ag-swipe-wrap">').slice(1);
    /** What the i-th row shown does on a click: its bound handler, or null. */
    const rowClick = (e, i = 0) =>
        e.render().values.find(Array.isArray)[i].values.find(v => typeof v === 'function') ?? null;
    /** A click's target: one inside a button of the given class, or the row itself. */
    const inButton = (cls) => ({ closest: (sel) => (sel === 'button'
        ? { classList: { contains: (c) => c === cls } } : null) });
    const ON_ROW = { closest: () => null };
    const tap = (e, item) => e._onRowClick({ target: ON_ROW }, item);

    it('makes the cover and the words of a row of the box\'s queue one real button', () => {
        const [row] = rows(el({ _queue: { items: [track('5', 0)] } }));
        expect(row).toMatch(/<button class="plain-btn lib-queue-play" data-swipe-through aria-label=Play t5/);
        expect(row).toMatch(/lib-queue-play"[\s\S]*<ag-library-cover[\s\S]*lib-queue-col-t">t5</);
        expect(row).toContain('lib-queue-row--plays');
    });

    it('hears the click on the row: a mouse\'s, which the row\'s swipe sends to the row', async () => {
        const e = el({ _queue: { items: [track('5', 0)] } });
        e._load = vi.fn();
        rowClick(e)({ target: ON_ROW });
        expect(playQueueItemMock).toHaveBeenCalledWith('src_mpd', '5');
    });

    it('plays at a click on the cover or the words — a finger\'s, the keyboard\'s — once', () => {
        const e = el({ _queue: { items: [track('5', 0)] } });
        e._load = vi.fn();
        rowClick(e)({ target: inButton('lib-queue-play') });
        expect(playQueueItemMock).toHaveBeenCalledTimes(1);
        // The button has no click of its own: the row hears it, once.
        expect(e._renderTrack(track('5', 0), false, true).values.some(v => typeof v === 'function')).toBe(false);
    });

    it('leaves the row\'s other buttons their clicks: the handle, the arrow that removes, the padlock', () => {
        const e = el({ _queue: { items: [track('5', 0)] } });
        for (const cls of ['lib-queue-grip', 'lib-queue-more', 'pro-lock-btn']) {
            rowClick(e)({ target: inButton(cls) });
        }
        expect(playQueueItemMock).not.toHaveBeenCalled();
        expect(openLicensePanelMock).not.toHaveBeenCalled();
    });

    it('leaves a Roon row\'s words as words, and plays nothing from it', () => {
        const e = el({ sourceId: 'src_roon', zoneId: 'z', _queue: { items: [
            { origin: 'roon', position: 0, queue_id: null, title: 'r', is_current: false }] } });
        const [row] = rows(e);
        expect(row).not.toContain('lib-queue-play');
        expect(row).not.toContain('lib-queue-row--plays');
        expect(row).toContain('lib-queue-col-t">r<');
        expect(rowClick(e)).toBeNull();
    });

    it('plays the track by its song id, then reads the queue', async () => {
        const e = el({ _queue: { items: [track('5', 0)] } });
        e._load = vi.fn();
        tap(e, track('5', 0));
        await vi.waitFor(() => expect(e._load).toHaveBeenCalledTimes(1));
        expect(playQueueItemMock).toHaveBeenCalledWith('src_mpd', '5');
    });

    it('plays nothing at the end of a swipe', () => {
        const e = el({ _queue: { items: [track('5', 0)] } });
        e._swipe.swiping = true;
        tap(e, track('5', 0));
        expect(playQueueItemMock).not.toHaveBeenCalled();
    });

    it('leads a locked track to the licence panel, as its padlock does', () => {
        const STARTER = { status: 'starter', pro: false };
        const e = el({ _license: STARTER, _queue: { items: [] } });
        tap(e, track('5', 0, { origin: 'qobuz', pro: true }));
        expect(openLicensePanelMock).toHaveBeenCalledWith(STARTER);
        expect(playQueueItemMock).not.toHaveBeenCalled();
    });

    it('says why it was not played, and reads again a queue that is no longer what plays', async () => {
        playQueueItemMock.mockRejectedValue(Object.assign(new Error('409'), {
            status: 409, detail: "The music goes out through HQPlayer: the queue shown is the box's own" }));
        const e = el();
        e._load = vi.fn();
        await e._playTrack({ queue_id: '5', position: 0 });
        expect(showToastMock).toHaveBeenCalledWith('error', 'Not played',
            "The music goes out through HQPlayer: the queue shown is the box's own");
        // 409: the list shown is not the one that plays — the one that does is read.
        expect(e._load).toHaveBeenCalledTimes(1);
    });

    it('says a play refused for want of Pro as the players do, the list left as it is', async () => {
        playQueueItemMock.mockRejectedValue(Object.assign(new Error('403'), { status: 403, detail: 'Pro edition needed' }));
        const e = el();
        e._load = vi.fn();
        await e._playTrack({ queue_id: '5', position: 0 });
        expect(showToastMock).toHaveBeenCalledWith('error', 'Playback blocked', 'Pro edition needed');
        expect(e._load).not.toHaveBeenCalled();
    });
});

describe('ag-library-queue — the play/pause button of the track playing', () => {
    // It showed a pause sign and opened the full-screen player. It plays and pauses now,
    // the player that holds this queue, and shows what that player does.
    const MPD = (fields = {}) => ({ source_id: 'src_mpd', control_id: 'src_mpd', protocol: 'mpd',
        playing: true, playback_status: 'Playing', title: 'So What', ...fields });
    const AIRPLAY = { source_id: 'src_shairport', control_id: 'src_shairport', protocol: 'mpris',
        playing: true, playback_status: 'Playing', active: true };
    const playingView = (sources, over = {}) => el({
        _follow: { state: { sources }, changes: 1, follow: vi.fn() },
        _queue: { items: [{ origin: 'library', position: 0, queue_id: '1', title: 'So What', is_current: true }] },
        ...over,
    });
    const button = (e) => flat(e._renderPlayPause());
    const tap = (e) => e._renderPlayPause().values.find(v => typeof v === 'function')();

    it('is drawn in the block of the track playing', () => {
        expect(flat(playingView([MPD()]).render())).toContain('class="lib-queue-now-play"');
    });

    it('shows Pause while the box plays, Play while it is paused', () => {
        const playing = button(playingView([MPD()]));
        expect(playing).toContain('ICON-PAUSE');
        expect(playing).toContain('aria-label=Pause');
        expect(playing).toContain('aria-disabled=false');
        const paused = button(playingView([MPD({ playback_status: 'Paused' })]));
        expect(paused).toContain('ICON-PLAY');
        expect(paused).toContain('aria-label=Play');
    });

    it('reads the box\'s own player, whatever else plays', () => {
        // A phone plays over AirPlay; the queue's player, MPD, is paused under it.
        const e = playingView([AIRPLAY, MPD({ playback_status: 'Paused' })]);
        expect(e._playerEntry().source_id).toBe('src_mpd');
        expect(button(e)).toContain('ICON-PLAY');
    });

    it('is greyed in its place, and does nothing, while the player state is not known', () => {
        const e = el({ _queue: { items: [] } });
        expect(button(e)).toContain('aria-disabled=true');
        tap(e);
        expect(apiPostMock).not.toHaveBeenCalled();
    });

    it('offers Play on a box whose player was stopped with a track still current', async () => {
        // Stopped, the box's player has no track in the state — only what plays or is
        // paused does — yet its queue names a current one, and the core takes the Play.
        const stopped = { source_id: 'src_mpd', protocol: 'mpd', playing: false };
        const e = playingView([AIRPLAY, stopped]);
        const out = button(e);
        expect(out).toContain('ICON-PLAY');
        expect(out).toContain('aria-disabled=false');
        await tap(e);
        expect(apiPostMock).toHaveBeenCalledWith('/player/control', { action: 'play', source_id: 'src_mpd' });
    });

    it('stays greyed for a Roon zone that plays nothing: Roon is reached through what it plays', () => {
        const idle = { source_id: 'src_roon', protocol: 'roon', playing: false, zone_id: 'zone-1' };
        const e = playingView([idle], { sourceId: 'src_roon', zoneId: 'zone-1' });
        expect(button(e)).toContain('aria-disabled=true');
    });

    it('takes the finger over 44px while drawn at 36, without moving anything', () => {
        // The touch rule's square; an invisible margin, as the padlock button's.
        const sheet = readStylesheet('css', 'components', 'library-queue.css');
        expect(cssRuleBody(sheet, '.lib-queue-now-play')).toMatch(/position:\s*relative;[\s\S]*width:\s*36px;[\s\S]*height:\s*36px;/);
        expect(cssRuleBody(sheet, '.lib-queue-now-play::before')).toMatch(/content:\s*'';[\s\S]*position:\s*absolute;[\s\S]*inset:\s*-4px;/);
    });

    it('sends the intent it shows, to the player of the queue', async () => {
        const e = playingView([AIRPLAY, MPD()]);
        await tap(e);
        expect(apiPostMock).toHaveBeenCalledWith('/player/control',
            { action: 'pause', source_id: 'src_mpd', control_id: 'src_mpd' });
    });

    it('turns at once, and holds until the box tells a change', async () => {
        const answer = deferred();
        apiPostMock.mockReturnValue(answer.promise);
        const e = playingView([MPD()]);
        const done = e._togglePlay();
        expect(button(e)).toContain('ICON-PLAY');            // turned before the answer
        expect(button(e)).toContain('aria-disabled=true');   // and busy meanwhile
        answer.resolve({ success: true });
        await done;
        // No change told yet — a state sent before the box took the tap tells none.
        expect(button(e)).toContain('ICON-PLAY');
        expect(button(e)).toContain('aria-disabled=false');
        // The box's change arrives, then music played again from another screen.
        e._follow.state = { sources: [MPD({ playback_status: 'Paused' })] };
        e._follow.changes += 1;
        expect(button(e)).toContain('ICON-PLAY');
        e._follow.state = { sources: [MPD()] };
        e._follow.changes += 1;
        expect(button(e)).toContain('ICON-PAUSE');
    });

    describe('once the box has taken a tap that changes nothing', () => {
        beforeEach(() => { vi.useFakeTimers(); });
        afterEach(() => { vi.useRealTimers(); });

        it.each([['Paused', 'ICON-PLAY', 'ICON-PAUSE'], ['Playing', 'ICON-PAUSE', 'ICON-PLAY']])(
            'goes back to what the box says, after as long as the players believe one (%s)',
            async (playback_status, told, tapped) => {
                // From the answer on: a speaker slow to take it is not given less time to play.
                const answer = deferred();
                apiPostMock.mockReturnValue(answer.promise);
                const e = playingView([MPD({ playback_status })]);
                const done = e._togglePlay();
                await vi.advanceTimersByTimeAsync(2 * TRANSITION_GUARD_MS);
                expect(button(e)).toContain(tapped);
                answer.resolve({ success: true });
                await done;
                await vi.advanceTimersByTimeAsync(TRANSITION_GUARD_MS - 1);
                expect(button(e)).toContain(tapped);
                await vi.advanceTimersByTimeAsync(1);
                expect(button(e)).toContain(told);
            });

        it('leaves the next tap its own time', async () => {
            apiPostMock.mockResolvedValue({ success: true });
            const e = playingView([MPD({ playback_status: 'Paused' })]);
            await tap(e);                                    // Play
            await vi.advanceTimersByTimeAsync(TRANSITION_GUARD_MS - 1000);
            e._follow.state = { sources: [MPD()] };          // it plays, at last
            e._follow.changes += 1;
            await tap(e);                                    // Pause
            await vi.advanceTimersByTimeAsync(1000);         // the first tap's time is over
            expect(button(e)).toContain('ICON-PLAY');
            await vi.advanceTimersByTimeAsync(TRANSITION_GUARD_MS);
            expect(button(e)).toContain('ICON-PAUSE');
        });
    });

    it('a second tap while the first is on its way does nothing', async () => {
        const answer = deferred();
        apiPostMock.mockReturnValue(answer.promise);
        const e = playingView([MPD()]);
        const first = e._togglePlay();
        await e._togglePlay();
        expect(apiPostMock).toHaveBeenCalledTimes(1);
        answer.resolve({});
        await first;
    });

    it('refused for want of Pro: back to what the box says, with the reason', async () => {
        apiPostMock.mockRejectedValue(Object.assign(new Error('403'),
            { status: 403, detail: 'Streaming tracks need Pro' }));
        const e = playingView([MPD({ playback_status: 'Paused' })]);
        await e._togglePlay();
        expect(showToastMock).toHaveBeenCalledWith('error', 'Playback blocked', 'Streaming tracks need Pro');
        expect(button(e)).toContain('ICON-PLAY');
        expect(e._toggling).toBe(false);
    });

    it('declined by the device: back to what the box says, silently', async () => {
        apiPostMock.mockRejectedValue(Object.assign(new Error('503'), { status: 503 }));
        const e = playingView([MPD()]);
        await e._togglePlay();
        expect(showToastMock).not.toHaveBeenCalled();
        expect(button(e)).toContain('ICON-PAUSE');
    });

    it('acts on the Roon zone shown, for a Roon queue', async () => {
        const zone = (id) => ({ source_id: 'src_roon', control_id: `roon:${id}`, protocol: 'roon',
            playing: true, playback_status: 'Playing', zone_id: id });
        const e = playingView([MPD(), zone('zone-2'), zone('zone-1')], { sourceId: 'src_roon', zoneId: 'zone-1' });
        await e._togglePlay();
        expect(apiPostMock).toHaveBeenCalledWith('/player/control',
            { action: 'pause', source_id: 'src_roon', control_id: 'roon:zone-1' });
    });

    it('leaves the full-screen player to the cover: the button plays and pauses, nothing else', async () => {
        const opened = [];
        const ear = (ev) => opened.push(ev.detail);
        window.addEventListener('np-expand', ear);
        try {
            await tap(playingView([MPD()]));
        } finally {
            window.removeEventListener('np-expand', ear);
        }
        expect(opened).toEqual([]);
        // Nor does the view take the library's relay after a play (lib-open-np): the file's
        // text, the event being fired from a handler, which a flattened template drops.
        const queue = readStylesheet('js', 'components', 'organisms', 'ag-library-queue.js');
        expect(queue).not.toContain('lib-open-np');
    });
});

describe('ag-library-queue — the cover of the track playing opens the full-screen player', () => {
    const MPD = (fields = {}) => ({ source_id: 'src_mpd', control_id: 'src_mpd', protocol: 'mpd',
        playing: true, playback_status: 'Playing', title: 'So What', ...fields });
    const AIRPLAY = { source_id: 'src_shairport', control_id: 'src_shairport', protocol: 'mpris',
        playing: true, playback_status: 'Playing', active: true };
    const CURRENT = { origin: 'library', position: 0, queue_id: '1', title: 'So What', is_current: true };
    const view = (sources, over = {}) => el({
        _follow: { state: sources ? { sources } : null, changes: 1, follow: vi.fn() },
        _queue: { items: [CURRENT] },
        ...over,
    });
    /** The handler bound right after `marker` in a mocked template tree, or null. */
    const handlerAfter = (node, marker) => {
        if (Array.isArray(node)) {
            for (const n of node) { const f = handlerAfter(n, marker); if (f) return f; }
            return null;
        }
        if (!node || typeof node !== 'object' || !node.strings) return null;
        const at = node.strings.findIndex(s => s.includes(marker));
        if (at >= 0) {
            const f = node.values.slice(at).find(v => typeof v === 'function');
            if (f) return f;
        }
        for (const v of node.values) { const f = handlerAfter(v, marker); if (f) return f; }
        return null;
    };
    /** What a tap on the cover asks of the full-screen player: the np-expand details. */
    const tapCover = (e) => {
        const opened = [];
        const ear = (ev) => opened.push(ev.detail);
        window.addEventListener('np-expand', ear);
        try {
            handlerAfter(e.render(), 'lib-queue-now-cover')();
        } finally {
            window.removeEventListener('np-expand', ear);
        }
        return opened;
    };

    it('makes the cover a real button, named for what it does', () => {
        const markup = flat(view([MPD()]).render());
        expect(markup).toMatch(/<button class="plain-btn lib-queue-now-cover" aria-label="Open the player"[^>]*>\s*<ag-library-cover/);
    });

    it('opens it on the box\'s own player, whatever else plays', () => {
        // A phone plays over AirPlay; the queue's player, MPD, is paused under it.
        const paused = MPD({ playback_status: 'Paused' });
        expect(tapCover(view([AIRPLAY, paused]))).toEqual([{ source_id: 'src_mpd', item: paused }]);
    });

    it('opens it on the Roon zone shown, for a Roon queue', () => {
        const zone = (id) => ({ source_id: 'src_roon', control_id: `roon:${id}`, protocol: 'roon',
            playing: true, playback_status: 'Playing', zone_id: id });
        const shown = zone('zone-1');
        const e = view([MPD(), zone('zone-2'), shown], { sourceId: 'src_roon', zoneId: 'zone-1' });
        expect(tapCover(e)).toEqual([{ source_id: 'src_roon', item: shown }]);
    });

    it('opens it on what it shows by itself while the player\'s state is not known', () => {
        expect(tapCover(view(null))).toEqual([{}]);
    });

    it('stays the cover in its 54px column: a flex button, no line box under it', () => {
        const sheet = readStylesheet('css', 'components', 'library-queue.css');
        expect(cssRuleBody(sheet, '.lib-queue-now-row')).toMatch(/grid-template-columns:\s*54px 1fr auto;/);
        expect(cssRuleBody(sheet, '.lib-queue-now-cover')).toMatch(/display:\s*flex;[\s\S]*cursor:\s*pointer;/);
    });
});

describe('ag-library-queue — a queue that plays elsewhere (HQPlayer, a network speaker)', () => {
    // The core answers the list AG sent there (`output`), read-only: no `queue_id`.
    const sent = (over = {}) => ({
        output: 'hqplayer', output_name: 'HQPlayer Embedded', known: true,
        current_position: 0, total: 3,
        items: [
            { position: 0, id: 'hqplayer:0', queue_id: null, title: 'So What', origin: 'qobuz', is_current: true },
            { position: 1, id: 'hqplayer:1', queue_id: null, title: 'Freddie Freeloader', origin: 'qobuz' },
            { position: 2, id: 'hqplayer:2', queue_id: null, title: 'Blue in Green', origin: 'qobuz' },
        ],
        ...over,
    });
    const rows = (e) => flat(e.render()).split('<div class="ag-swipe-wrap">').slice(1);

    it('is named after the output, and lists what follows the track playing', () => {
        const e = el({ _queue: sent() });
        const markup = flat(e.render());
        expect(markup).toContain('HQPlayer Embedded');
        expect(markup).toContain('So What');
        expect(rows(e)).toHaveLength(2);
        expect(rows(e)[0]).toContain('Freddie Freeloader');
    });

    it('changes nothing but what plays: no handle, no removal, no Clear', () => {
        const e = el({ _queue: sent() });
        const markup = flat(e.render());
        expect(markup).not.toContain('ICON-GRIP');
        expect(markup).not.toContain('lib-queue-more');
        expect(markup).not.toContain('Remove');
        expect(markup).not.toContain('>Clear<');
        for (const row of rows(e)) expect(row).toContain('lib-queue-row--fixed');
    });

    describe('a tap on a track plays it there', () => {
        /** What the i-th row shown does on a click: its bound handler, or null. */
        const rowClick = (e, i = 0) =>
            e.render().values.find(Array.isArray)[i].values.find(v => typeof v === 'function') ?? null;
        const ON_ROW = { closest: () => null };

        it('makes each row\'s cover and words the button that plays it', () => {
            for (const row of rows(el({ _queue: sent() }))) {
                expect(row).toMatch(/<button class="plain-btn lib-queue-play" data-swipe-through aria-label=Play /);
                expect(row).toContain('lib-queue-row--plays');
            }
        });

        it('plays it by its place in the list, naming the output, then reads the queue', async () => {
            const e = el({ _queue: sent() });
            e._load = vi.fn();
            rowClick(e, 1)({ target: ON_ROW });             // "Blue in Green", position 2
            await vi.waitFor(() => expect(e._load).toHaveBeenCalledTimes(1));
            expect(playOutputQueueItemMock).toHaveBeenCalledWith('src_mpd', 'hqplayer', 2, 'hqplayer:2');
            expect(playQueueItemMock).not.toHaveBeenCalled();
        });

        it('on a speaker too', async () => {
            const e = el({ _queue: sent({ output: 'renderer', output_name: 'Living room' }) });
            e._load = vi.fn();
            rowClick(e, 0)({ target: ON_ROW });
            await vi.waitFor(() => expect(e._load).toHaveBeenCalledTimes(1));
            expect(playOutputQueueItemMock).toHaveBeenCalledWith('src_mpd', 'renderer', 1, 'hqplayer:1');
        });

        it('leads a locked track to the licence panel, as on the box\'s queue', () => {
            const STARTER = { status: 'starter', pro: false };
            const e = el({ _license: STARTER, _queue: sent({ output: 'renderer' }) });
            e._onRowClick({ target: ON_ROW },
                { position: 1, queue_id: null, origin: 'qobuz', pro: true, title: 'x' });
            expect(openLicensePanelMock).toHaveBeenCalledWith(STARTER);
            expect(playOutputQueueItemMock).not.toHaveBeenCalled();
        });

        it('reads the queue again when the list shown is no longer what plays', async () => {
            playOutputQueueItemMock.mockRejectedValue(Object.assign(new Error('409'), {
                status: 409, detail: 'That track is no longer in the list AG sent to HQPlayer Embedded.' }));
            const e = el({ _queue: sent() });
            e._load = vi.fn();
            await e._playTrack({ position: 2, queue_id: null });
            expect(showToastMock).toHaveBeenCalledWith('error', 'Not played',
                'That track is no longer in the list AG sent to HQPlayer Embedded.');
            expect(e._load).toHaveBeenCalledTimes(1);
        });

        it('says the output\'s reason when it did not take the track, and reads the queue again', async () => {
            // HQPlayer refuses an entry gone from its list — changed from its own remote.
            playOutputQueueItemMock.mockRejectedValue(Object.assign(new Error('503'), {
                status: 503, detail: 'SelectTrack failed' }));
            const e = el({ _queue: sent() });
            e._load = vi.fn();
            await e._playTrack({ position: 2, queue_id: null });
            expect(showToastMock).toHaveBeenCalledWith('error', 'Not played', 'SelectTrack failed');
            expect(e._load).toHaveBeenCalledTimes(1);
        });

        it('plays nothing at a tap made while the previous one is on its way', async () => {
            const answer = deferred();
            playOutputQueueItemMock.mockReturnValueOnce(answer.promise);
            const e = el({ _queue: sent() });
            e._load = vi.fn();
            rowClick(e, 0)({ target: ON_ROW });
            rowClick(e, 1)({ target: ON_ROW });             // a double tap, or the next row
            expect(playOutputQueueItemMock).toHaveBeenCalledTimes(1);
            answer.resolve({ success: true });
            await vi.waitFor(() => expect(e._load).toHaveBeenCalledTimes(1));
            rowClick(e, 1)({ target: ON_ROW });             // answered: the next tap plays
            expect(playOutputQueueItemMock).toHaveBeenCalledTimes(2);
            expect(playOutputQueueItemMock).toHaveBeenLastCalledWith('src_mpd', 'hqplayer', 2, 'hqplayer:2');
        });

        it('takes taps again after a refusal', async () => {
            playOutputQueueItemMock.mockRejectedValueOnce(Object.assign(new Error('503'), { status: 503 }));
            const e = el({ _queue: sent() });
            e._load = vi.fn();
            await e._playTrack({ position: 2, queue_id: null });
            rowClick(e, 0)({ target: ON_ROW });
            expect(playOutputQueueItemMock).toHaveBeenCalledTimes(2);
        });
    });

    it('knows a row by its id: a track that leaves takes its own row away, not the last one', () => {
        const e = el({ _queue: sent() });
        expect(e._queue.items.map(i => e._rowKey(i))).toEqual(['hqplayer:0', 'hqplayer:1', 'hqplayer:2']);
        // Roon's item id is a key of its browser, not of the row: its place, as before.
        expect(el({ _queue: { items: [] } })._rowKey({ position: 4, id: 'k', queue_id: null }))
            .toBe('position:4');
    });

    describe('tracks leave it without the music changing', () => {
        const told = (over) => {
            const e = el({ _queue: sent(), visible: true, ...over });
            e._load = vi.fn();
            e._onOutputQueueUpdate();
            return e._load.mock.calls.length;
        };

        it('reads the queue again', () => { expect(told({})).toBe(1); });
        it('not while it is not shown', () => { expect(told({ visible: false })).toBe(0); });
        it('not for another queue', () => {
            expect(told({ _queue: sent({ output: 'renderer' }) })).toBe(0);
            expect(told({ _queue: null })).toBe(0);
        });

        it('hears of it for as long as it is in the page', () => {
            const add = vi.spyOn(window, 'addEventListener');
            const remove = vi.spyOn(window, 'removeEventListener');
            const e = el({ _onOutputQueueUpdate: vi.fn() });
            e.connectedCallback();
            expect(add).toHaveBeenCalledWith('hqplayer-queue-update', e._onOutputQueueUpdate);
            e.disconnectedCallback();
            expect(remove).toHaveBeenCalledWith('hqplayer-queue-update', e._onOutputQueueUpdate);
            add.mockRestore();
            remove.mockRestore();
        });
    });

    it('says when it cannot list what the output holds, rather than "Queue is empty"', () => {
        const e = el({ _queue: sent({ known: false, items: [], total: 0, current_position: null,
            output: 'renderer', output_name: 'Living room' }) });
        // As the browser lays it out: the template's line breaks are one space.
        const markup = flat(e.render()).replace(/\s+/g, ' ');
        expect(markup).toContain('AG can only list the tracks it sent to Living room itself, and it has none to show now.');
        expect(markup).not.toContain('Queue is empty');
    });

    it('names a track the output lists with no title "Unknown track", never a blank line', () => {
        // A speaker's entry built from a media server's item can come with no title.
        const e = el({ _queue: sent({
            output: 'renderer', output_name: 'Living room',
            items: [
                { position: 0, id: 'renderer:0', queue_id: null, title: '', origin: 'upnp', is_current: true },
                { position: 1, id: 'renderer:1', queue_id: null, title: null, origin: 'upnp' },
            ],
        }) });
        const markup = flat(e.render());
        expect(markup).toContain('<span class="lib-queue-now-t">Unknown track</span>');
        expect(rows(e)[0]).toContain('<span class="lib-queue-col-t">Unknown track</span>');
    });

    it('says "Queue is empty" for a list it knows to be empty', () => {
        const e = el({ _queue: sent({ items: [], total: 0, current_position: null }) });
        expect(flat(e.render())).toContain('Queue is empty');
    });

    it('turns its play/pause button on the output that holds it', () => {
        const sources = [
            { source_id: 'src_mpd', control_id: 'src_mpd', protocol: 'mpd', playing: false },
            { source_id: 'src_hqplayer', control_id: 'src_hqplayer', protocol: 'hqplayer', playing: true },
            { source_id: 'upnp_renderer', control_id: 'upnp_renderer', protocol: 'upnp', playing: true },
        ];
        const follow = { state: { sources }, changes: 1, follow: vi.fn() };
        expect(el({ _follow: follow, _queue: sent() })._playerEntry().source_id).toBe('src_hqplayer');
        expect(el({ _follow: follow, _queue: sent({ output: 'renderer' }) })._playerEntry().source_id)
            .toBe('upnp_renderer');
        expect(el({ _follow: follow, _queue: { items: [] } })._playerEntry().source_id).toBe('src_mpd');
    });

    it.each([
        ['cast_renderer', 'cast'],
        ['airplay_renderer', 'airplay'],
    ])('finds the speaker that holds the list whatever its kind (%s)', (handle, protocol) => {
        // A speaker's entry carries its kind as its handle and its own protocol: looking
        // for `upnp` left the button greyed on a Google Cast speaker.
        const sources = [
            { source_id: 'src_mpd', control_id: 'src_mpd', protocol: 'mpd', playing: false },
            { source_id: handle, control_id: handle, protocol, playing: true },
        ];
        const follow = { state: { sources }, changes: 1, follow: vi.fn() };
        const e = el({ _follow: follow, _queue: sent({ output: 'renderer' }) });
        expect(e._playerEntry().source_id).toBe(handle);
        expect(flat(e._renderPlayPause())).toContain('aria-disabled=false');
    });

    describe('the play button of a network speaker stopped with its list', () => {
        // Stopped, from its own remote say, a speaker leaves the state's sources: looked for
        // there alone, the button was greyed, where the core takes a Play for it.
        const state = (speaker = {}, sources = []) => ({
            sources: [{ source_id: 'src_mpd', control_id: 'src_mpd', protocol: 'mpd', playing: false }, ...sources],
            outputs: [
                { id: 'local', type: 'local', reachable: true, active: false, transport_state: 'STOPPED' },
                { id: 'uuid:1', type: 'upnp_renderer', reachable: true, active: true,
                    transport_state: 'STOPPED', ...speaker },
            ],
        });
        const OFF = { reachable: false, active: false, transport_state: null };
        const view = (player, queue = sent({ output: 'renderer', output_name: 'Living room' })) =>
            el({ _follow: { state: player, changes: 1, follow: vi.fn() }, _queue: queue });
        const button = (e) => flat(e._renderPlayPause());

        it.each(['upnp_renderer', 'cast_renderer', 'airplay_renderer'])('plays it again (%s)', async (type) => {
            const e = view(state({ type }));
            expect(button(e)).toContain('aria-label=Play');
            expect(button(e)).toContain('aria-disabled=false');
            await e._togglePlay();
            expect(apiPostMock.mock.calls).toEqual([['/player/control', { action: 'play', control_id: type }]]);
            // Turned at once, until the box tells what plays now.
            expect(button(e)).toContain('ICON-PAUSE');
        });

        it('plays it again while the box plays something else', async () => {
            const phone = { source_id: 'src_shairport', control_id: 'src_shairport', protocol: 'mpris',
                playing: true, playback_status: 'Playing' };
            const e = view(state({ active: false }, [phone]));
            expect(button(e)).toContain('aria-label=Play');
            await e._togglePlay();
            expect(apiPostMock.mock.calls[0][1].control_id).toBe('upnp_renderer');
        });

        it('is greyed, and does nothing, while the speaker does not answer', async () => {
            const e = view(state(OFF));
            expect(button(e)).toContain('aria-disabled=true');
            await e._togglePlay();
            expect(apiPostMock).not.toHaveBeenCalled();
        });

        it('is drawn again once the speaker answers, or no longer does', () => {
            expect(queueSignature(state(OFF))).not.toBe(queueSignature(state()));
            expect(queueSignature(state())).toBe(queueSignature(state()));
        });

        it('is not for a queue the speaker does not hold', () => {
            const elsewhere = state();
            elsewhere.sources = [];
            expect(view(elsewhere, sent())._playTarget()).toBeNull();
            expect(view(elsewhere, { items: [] })._playTarget()).toBeNull();
        });

        it('leaves the cover to open the full-screen player on what it shows by itself', () => {
            const opened = [];
            const ear = (ev) => opened.push(ev.detail);
            window.addEventListener('np-expand', ear);
            try {
                view(state())._openPlayer();
            } finally {
                window.removeEventListener('np-expand', ear);
            }
            expect(opened).toEqual([{}]);
        });
    });

    it('reads HQPlayer\'s queue too when the library names HQPlayer\'s handle', async () => {
        apiGetMock.mockResolvedValue(sent());
        const e = el({ sourceId: 'src_hqplayer', requestUpdate: vi.fn() });
        await e._load();
        expect(apiGetMock).toHaveBeenCalled();
        expect(apiGetMock.mock.calls[0][0]).toContain('source_id=src_hqplayer');
    });
});

describe('ag-library-queue — Roon without a zone', () => {
    it('says to pick a zone rather than drawing an empty queue', () => {
        const drawn = flat(el({ sourceId: 'src_roon', zoneId: '' }).render());

        expect(drawn).toContain('Select a Roon zone first');
        expect(drawn).not.toContain('Queue of');
    });

    it('under the other id Roon goes by too', () => {
        expect(flat(el({ sourceId: 'src_mono-sgen', zoneId: '' }).render()))
            .toContain('Select a Roon zone first');
    });

    it('with a zone, the queue is drawn as before', () => {
        const drawn = flat(el({ sourceId: 'src_roon', zoneId: 'z', _queue: { items: [] } }).render());

        expect(drawn).not.toContain('Select a Roon zone first');
        expect(drawn).toContain('Queue of');
    });

    it.each(['src_roon', 'src_mono-sgen'])('%s: the core is asked nothing', async (sourceId) => {
        // It refuses Roon's queue without a zone (400): asked, that refusal showed as an error.
        apiGetMock.mockReset();

        await el({ sourceId, zoneId: '', requestUpdate: vi.fn() })._load();

        expect(apiGetMock).not.toHaveBeenCalled();
    });

    it('with a zone, the queue is asked through it', async () => {
        apiGetMock.mockReset().mockResolvedValue({ items: [] });

        await el({ sourceId: 'src_mono-sgen', zoneId: 'z', requestUpdate: vi.fn() })._load();

        expect(apiGetMock.mock.calls[0][0]).toContain('zone_id=z');
    });

    it.each(['src_roon', 'src_mono-sgen'])('%s: the queue shown is the zone\'s, not the box\'s', (sourceId) => {
        // An answer read for another queue than the one shown is dropped by this key.
        expect(el({ sourceId, zoneId: 'z' })._queueKey()).toBe('roon:z');
    });
});
