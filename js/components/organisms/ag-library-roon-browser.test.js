/**
 * Unit tests for ag-library-roon-browser.js — the browser of Roon's own tree.
 *
 * It had none, and four defects (2026-12-25): a list stopped at its first 100 rows — 100
 * albums of 479; Refresh inside a list showed the top of the tree under the list's name;
 * a move Roon refused said nothing, and took the list away with every button; a play it
 * refused opened the player all the same. A real play then showed that Roon closes the menu
 * of an action it has run: the browser stayed on it, and its next tap was refused.
 *
 * The core is stood in for by FakeCore, which answers as /library/roon-browse and
 * /library/roon-action do (audiogravity.core, tests/test_library_roon.py).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));
vi.mock('../../api.js', () => api);
const { showToast } = vi.hoisted(() => ({ showToast: vi.fn(() => ({ update() {}, close() {} })) }));
vi.mock('../../ui-helpers.js', async (original) => ({ ...(await original()), showToast }));

import { stubIntersectionObserver } from '../../test-utils.js';
import { asNetworkError } from '../../net-errors.js';
import './ag-library-roon-browser.js';

/** A row that opens on `rows`. */
const list = (title, rows = [], over = {}) => ({ title, hint: 'list', rows, ...over });
/** A row that opens on its actions: a track, or an album's "Play Album". */
const playable = (title, subtitle = null, actions = ['Play Now', 'Add Next', 'Queue', 'Start Radio']) => ({
    title, subtitle, hint: 'action_list', rows: actions.map((a) => ({ title: a, hint: 'action' })) });
/** An album as Roon lists it. */
const album = (title, artist = 'Someone') => list(title, [
    playable('Play Album'), playable('1. First', artist), playable('2. Second', artist)], { subtitle: artist });
/** Roon's tree over these albums. */
const tree = (albums) => [
    list('Library', [list('Artists'), list('Albums', albums)]),
    list('My Live Radio', [{ title: 'No Results' }]),
    list('Playlists'),
];
const albums = (count) => Array.from({ length: count }, (_, n) => album(`Album ${String(n).padStart(3, '0')}`));

const refusal = (status, detail) => Object.assign(new Error(detail), { status, detail });
const CLOSED = 'Roon has closed this list: open it again';

/** The core over a tree of rows: one place in it for each session. */
class FakeCore {
    constructor(top) {
        this.top = { title: 'Explore', rows: top };
        this.places = new Map();
        this.lists = 0;
        /** What was asked, but for what every request carries. */
        this.asked = [];
        this.sessions = new Set();
        this.zones = [];
        /** The titles walked to each action run, and the zones they were run for. */
        this.ran = [];
        this.ranIn = [];
        /** Set, every request fails with it. */
        this.down = null;
        /** Set, the next request is carried out and its answer lost on the way. */
        this.losesNext = false;
    }

    /** Roon restarted: it holds no list any more. */
    restart() { this.places.clear(); }

    async get(url) {
        const { session, zone_id: zone, limit, ...what } = Object.fromEntries(new URL(url, 'http://ui').searchParams);
        this.asked.push(what);
        this.sessions.add(session);
        this.zones.push(zone);
        if (this.down) throw this.down;
        return this._answered(this._browse(session, what, Number(limit)));
    }

    async post(url) {
        const { session, item_key: key, level, zone_id: zone } = Object.fromEntries(new URL(url, 'http://ui').searchParams);
        if (this.down) throw this.down;
        const { place, depth, row } = this._find(session, key);
        if (depth !== Number(level)) throw refusal(410, CLOSED);
        this.ran.push([...place.slice(1).map((open) => open.of.title), row.title]);
        this.ranIn.push(zone);
        place.splice(depth);                      // Roon closes the menu it was in
        return this._answered({ ok: true, action_name: 'list', list: this._listed(session) });
    }

    _answered(answer) {
        if (!this.losesNext) return answer;
        this.losesNext = false;
        throw asNetworkError(new Error('Load failed'));
    }

    _browse(session, { item_key: key, level, offset }, limit) {
        if (key) {
            const { place, depth, row } = this._find(session, key);
            if (!row.hint) return { title: '', total: 0, offset: 0, items: [], action: 'none' };
            place.splice(depth + 1, Infinity, this._open(row));
        } else if (level === undefined) {
            this.places.set(session, [this._open(this.top)]);
        }
        return this._listed(session, level, Number(offset ?? 0), limit);
    }

    /** Rows of the list `level` deep, or of the one opened last. */
    _listed(session, level = -1, offset = 0, limit = 100) {
        const place = this.places.get(session);
        const read = place?.at(Number(level));
        if (!read) throw refusal(410, CLOSED);
        const { of, number } = read;
        return {
            title: of.title, total: of.rows.length, level: place.indexOf(read), offset,
            items: of.rows.slice(offset, offset + limit).map((row, n) => ({
                id: `${number}:${offset + n}`, title: row.title, subtitle: row.subtitle ?? null,
                hint: row.hint ?? null, image_key: null })),
        };
    }

    _open(of) { this.lists += 1; return { of, number: this.lists }; }

    _find(session, key) {
        const place = this.places.get(session) ?? [];
        const [number, rank] = key.split(':').map(Number);
        const depth = place.findIndex((level) => level.number === number);
        if (depth < 0) throw refusal(410, CLOSED);
        return { place, depth, row: place[depth].of.rows[rank] };
    }
}

/** Let pending promises and the resulting renders land. */
async function settle(el) {
    for (let i = 0; i < 5; i += 1) {
        await new Promise((r) => setTimeout(r, 0));
        await el.updateComplete;
    }
}

let core;
let observers;

/**
 * Mount the browser over a tree, on screen unless told otherwise.
 * @param {object[]} top - The top rows of the tree.
 * @param {object} [over] - Properties to set.
 */
async function mount(top, over = {}) {
    core = new FakeCore(top);
    api.apiGet.mockImplementation((url) => core.get(url));
    api.apiPost.mockImplementation((url) => core.post(url));
    const el = document.createElement('ag-library-roon-browser');
    Object.assign(el, { sourceId: 'src_roon', zoneId: 'z1', visible: true, ...over });
    document.body.appendChild(el);
    await settle(el);
    return el;
}

const rows = (el) => [...el.querySelectorAll('.lib-browser-row')];
const titles = (el) => rows(el).map((row) => row.querySelector('.lib-browser-t').textContent);
const crumbs = (el) => [...el.querySelectorAll('.lib-browser-crumb')].map((c) => c.textContent.trim());
const heading = (el) => el.querySelector('.lib-browser-title')?.textContent;
const press = async (el, selector) => { el.querySelector(selector).click(); await settle(el); };
const back = (el) => press(el, '.lib-browser-back-btn');
const refresh = (el) => press(el, '.lib-browser-refresh-btn');
/** Tap rows by their titles, one level after the other. */
async function open(el, ...path) {
    for (const title of path) {
        rows(el)[titles(el).indexOf(title)].click();
        await settle(el);
    }
}
/** The player opened, counted. */
function player(el) {
    const opened = vi.fn();
    el.addEventListener('lib-open-np', opened);
    return opened;
}

beforeEach(() => {
    observers = stubIntersectionObserver();
    Object.values(api).forEach((fn) => fn.mockReset());
    showToast.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

describe('ag-library-roon-browser — a list longer than a page', () => {
    it('is listed to its end as the reader nears it', async () => {
        const el = await mount(tree(albums(479)));
        await open(el, 'Library', 'Albums');
        expect(rows(el)).toHaveLength(200);
        core.asked = [];
        while (el.querySelector('#lib-roon-sentinel')) {
            observers.at(-1).fire();
            await settle(el);
        }
        expect(titles(el)).toEqual(albums(479).map((a) => a.title));
        expect(core.asked).toEqual([{ offset: '200', level: '2' }, { offset: '400', level: '2' }]);
        expect(heading(el)).toBe('Albums');
    }, 20000);

    it('opens a row of its first page once the rest is listed', async () => {
        const el = await mount(tree(albums(250)));
        await open(el, 'Library', 'Albums');
        observers.at(-1).fire();
        await settle(el);
        await open(el, 'Album 003');
        expect(titles(el)).toEqual(['Play Album', '1. First', '2. Second']);
        expect(crumbs(el)).toEqual(['Library', 'Albums', 'Album 003']);
    }, 20000);

    it('drops the page that lands once the reader has opened a row', async () => {
        const el = await mount(tree(albums(250)));
        await open(el, 'Library', 'Albums');
        let land;
        api.apiGet.mockImplementationOnce((url) => new Promise((r) => { land = async () => r(await core.get(url)); }));
        observers.at(-1).fire();
        await open(el, 'Album 000');
        await land();
        await settle(el);
        expect(titles(el)).toEqual(['Play Album', '1. First', '2. Second']);
    }, 20000);

    it('goes on in the list on screen when the answer to a move was lost', async () => {
        const el = await mount(tree(albums(250)));
        await open(el, 'Library', 'Albums');
        core.losesNext = true;
        await open(el, 'Album 001');              // Roon went in, the phone did not hear it
        observers.at(-1).fire();
        await settle(el);
        expect(titles(el)).toEqual(albums(250).map((a) => a.title));
        expect(crumbs(el)).toEqual(['Library', 'Albums']);
    }, 20000);
});

describe('ag-library-roon-browser — a place of its own in Roon\'s tree', () => {
    it('asks Roon nothing before it is on screen, then once', async () => {
        const el = await mount(tree([]), { visible: false });
        expect(core.asked).toEqual([]);
        for (const visible of [true, false, true]) {
            el.visible = visible;
            await settle(el);
        }
        expect(core.asked).toEqual([{}]);
        expect(titles(el)).toEqual(['Library', 'My Live Radio', 'Playlists']);
    });

    it('stays where the reader left it when it is shown again', async () => {
        const el = await mount(tree(albums(2)));
        await open(el, 'Library', 'Albums');
        el.visible = false;
        await settle(el);
        el.visible = true;
        await settle(el);
        expect(titles(el)).toEqual(['Album 000', 'Album 001']);
    });

    // The tree is the same through every zone, and the zone may have been chosen on another
    // screen: the reader was sent back to the top (2026-12-27).
    it.each([['on screen', true], ['hidden', false]])(
        'stays there for another zone too, %s, and goes on through it', async (_, visible) => {
            const el = await mount(tree(albums(250)));
            await open(el, 'Library', 'Albums');
            core.asked = [];
            el.visible = visible;
            el.zoneId = 'z2';
            await settle(el);
            el.visible = true;
            await settle(el);
            expect(core.asked).toEqual([]);
            expect([rows(el).length, crumbs(el)]).toEqual([200, ['Library', 'Albums']]);

            observers.at(-1).fire();                  // the rest of the list, then an album
            await settle(el);
            await open(el, 'Album 249', 'Play Album', 'Queue');
            expect(core.zones.slice(-3)).toEqual(['z2', 'z2', 'z2']);
            expect([core.ran, core.ranIn]).toEqual([
                [['Library', 'Albums', 'Album 249', 'Play Album', 'Queue']], ['z2']]);
        }, 20000);

    it('goes back to the top when Roon is chosen again after another source', async () => {
        const el = await mount(tree(albums(2)));
        await open(el, 'Library', 'Albums');
        el.visible = false;
        el.sourceId = 'src_mpd';
        await settle(el);
        core.asked = [];
        Object.assign(el, { sourceId: 'src_roon', visible: true });
        await settle(el);
        expect(core.asked).toEqual([{}]);
        expect([heading(el), crumbs(el)]).toEqual(['Explore', []]);
    });

    it('two browsers walk each its own way', async () => {
        const phone = await mount(tree(albums(2)));
        const tablet = document.createElement('ag-library-roon-browser');
        Object.assign(tablet, { sourceId: 'src_roon', zoneId: 'z1', visible: true });
        document.body.appendChild(tablet);
        await settle(tablet);
        await open(phone, 'Library', 'Albums');
        await open(tablet, 'My Live Radio');
        await open(phone, 'Album 001', 'Play Album', 'Queue');

        expect(core.sessions.size).toBe(2);
        expect(core.ran).toEqual([['Library', 'Albums', 'Album 001', 'Play Album', 'Queue']]);
        expect(heading(tablet)).toBe('My Live Radio');
    });
});

describe('ag-library-roon-browser — where it says it is', () => {
    it('follows the way in, back, and to the root', async () => {
        const el = await mount(tree(albums(2)));
        const left = vi.fn();
        el.addEventListener('lib-roon-back', left);
        await open(el, 'Library', 'Albums', 'Album 001');
        await back(el);
        expect([heading(el), crumbs(el)]).toEqual(['Albums', ['Library', 'Albums']]);
        await press(el, '.lib-browser-crumb-root');
        expect([heading(el), crumbs(el)]).toEqual(['Explore', []]);
        expect(left).not.toHaveBeenCalled();
        await back(el);
        expect(left).toHaveBeenCalledTimes(1);
    });

    it('shows the top of the tree under its own name after Refresh', async () => {
        const el = await mount(tree(albums(2)));
        await open(el, 'Library', 'Albums');
        await refresh(el);
        expect(titles(el)[0]).toBe('Library');
        expect(crumbs(el)).toEqual([]);
        expect(heading(el)).toBe('Explore');
    });

    it('goes back from the list on screen, whatever Roon did of a move whose answer was lost', async () => {
        const el = await mount(tree(albums(2)));
        await open(el, 'Library', 'Albums');
        core.losesNext = true;
        await open(el, 'Album 001');              // Roon went in, the phone did not hear it
        expect([heading(el), crumbs(el)]).toEqual(['Albums', ['Library', 'Albums']]);
        core.losesNext = true;
        await back(el);                           // lost again
        expect([heading(el), crumbs(el)]).toEqual(['Albums', ['Library', 'Albums']]);
        await back(el);                           // one level up, not two
        expect([heading(el), crumbs(el)]).toEqual(['Library', ['Library']]);
        await open(el, 'Albums', 'Album 001');
        expect(crumbs(el)).toEqual(['Library', 'Albums', 'Album 001']);
    });

    it('sends one move at a time: each starts from where the one before it ended', async () => {
        const el = await mount(tree(albums(2)));
        await open(el, 'Library');
        core.asked = [];
        const [artists, all] = rows(el);
        artists.click();
        all.click();
        el._browseBack();
        await settle(el);
        expect(core.asked).toHaveLength(1);
        expect(crumbs(el)).toEqual(['Library', 'Artists']);
    });
});

describe('ag-library-roon-browser — what Roon refuses', () => {
    it('is said, and the list stays to try again from', async () => {
        const el = await mount(tree(albums(250)));
        await open(el, 'Library', 'Albums');
        core.down = refusal(503, 'Roon did not answer: try again');
        await open(el, 'Album 001');
        expect(showToast.mock.calls).toEqual([['error', 'Not opened', 'Roon did not answer: try again']]);
        expect(crumbs(el)).toEqual(['Library', 'Albums']);
        core.down = null;
        observers.at(-1).fire();                  // the rest of the list still comes
        await settle(el);
        expect(rows(el)).toHaveLength(250);
        await open(el, 'Album 001');
        expect(heading(el)).toBe('Album 001');
    }, 20000);

    it('a list Roon has closed: the tree is opened again from its top, with why', async () => {
        const el = await mount(tree(albums(2)));
        await open(el, 'Library', 'Albums');
        core.restart();
        await open(el, 'Album 001');
        expect(showToast.mock.calls).toEqual([['info', 'Not opened', CLOSED]]);
        expect([heading(el), crumbs(el)]).toEqual(['Explore', []]);
        await open(el, 'Library', 'Albums', 'Album 001');
        expect(heading(el)).toBe('Album 001');
    });

    it('a list with nothing in it, closed too: Back is not a dead end', async () => {
        const el = await mount(tree([]));
        await open(el, 'Playlists');
        expect(el.textContent).toContain('No items');
        core.restart();
        await back(el);
        expect([heading(el), crumbs(el)]).toEqual(['Explore', []]);
    });

    it('takes the place of a list there is none of yet, and lets the reader try again or leave', async () => {
        const el = await mount(tree([]), { visible: false });
        core.down = refusal(503, 'Roon is not connected');
        el.visible = true;
        await settle(el);
        expect(el.textContent).toContain('Error: Roon is not connected');
        expect(showToast).not.toHaveBeenCalled();
        await refresh(el);
        expect(el.textContent).toContain('Error: Roon is not connected');
        const left = vi.fn();
        el.addEventListener('lib-roon-back', left);
        await back(el);
        expect(left).toHaveBeenCalledTimes(1);
        core.down = null;
        await refresh(el);
        expect(titles(el)[0]).toBe('Library');
    });

    it('is asked for again when the browser is shown again', async () => {
        const el = await mount(tree([]), { visible: false });
        core.down = refusal(503, 'Roon is not connected');
        el.visible = true;
        await settle(el);
        core.down = null;
        el.visible = false;
        await settle(el);
        el.visible = true;
        await settle(el);
        expect(titles(el)[0]).toBe('Library');
    });

    it('for a zone Roon no longer has, is asked again through the next one chosen', async () => {
        const el = await mount(tree(albums(2)), { visible: false, zoneId: 'gone' });
        core.down = refusal(503, 'Roon no longer has this zone: choose another one');
        el.visible = true;
        await settle(el);
        expect(el.textContent).toContain('Error: Roon no longer has this zone: choose another one');
        core.down = null;
        el.zoneId = 'z2';
        await settle(el);
        expect(titles(el)).toEqual(['Library', 'My Live Radio', 'Playlists']);
        expect(core.zones).toEqual(['gone', 'z2']);
    });

    it.each([
        ['a list', (url) => core.get(url)],
        ['a refusal', async () => { throw refusal(410, CLOSED); }],
    ])('%s that comes once the tree was asked again, for another zone, changes nothing', async (_, answer) => {
        const el = await mount(tree(albums(2)), { visible: false });
        let land;
        api.apiGet.mockImplementationOnce((url) => {
            const answered = answer(url);     // carried out at once, heard of late
            answered.catch(() => {});
            return new Promise((resolve) => { land = () => resolve(answered); });
        });
        el.visible = true;
        await settle(el);
        el.zoneId = 'z2';
        await settle(el);
        const top = ['Library', 'My Live Radio', 'Playlists'];
        expect(titles(el)).toEqual(top);

        land();
        await settle(el);

        expect([titles(el), crumbs(el)]).toEqual([top, []]);
        expect(showToast).not.toHaveBeenCalled();
    });

    it('says a box that does not answer in the app\'s own words', async () => {
        const el = await mount(tree(albums(2)));
        core.down = asNetworkError(new Error('Load failed'));
        await open(el, 'Library');
        expect(showToast.mock.calls[0][2]).toBe('Unable to connect to server. Please check your connection.');
    });
});

describe('ag-library-roon-browser — its actions', () => {
    const menu = async (path = ['Library', 'Albums', 'Album 001', 'Play Album'], top = tree(albums(2))) => {
        const el = await mount(top);
        await open(el, ...path);
        return el;
    };

    it('plays, and opens the player', async () => {
        const el = await menu();
        const opened = player(el);
        await open(el, 'Play Now');
        expect(core.ran).toEqual([['Library', 'Albums', 'Album 001', 'Play Album', 'Play Now']]);
        expect(opened).toHaveBeenCalledTimes(1);
        expect(showToast).not.toHaveBeenCalled();
    });

    it.each(['Queue', 'Add Next'])('"%s" says what was added, and goes back to the album as Roon does', async (action) => {
        const el = await menu();
        const opened = player(el);
        await open(el, action);
        expect(showToast.mock.calls).toEqual([['success', 'Added to queue', 'Album 001']]);
        expect(opened).not.toHaveBeenCalled();
        expect([heading(el), crumbs(el)]).toEqual(['Album 001', ['Library', 'Albums', 'Album 001']]);
        expect(titles(el)).toEqual(['Play Album', '1. First', '2. Second']);
    });

    it('takes one after the other, and Back then leaves the album', async () => {
        const el = await menu();
        await open(el, 'Queue', '2. Second', 'Queue', 'Play Album', 'Play Now');
        expect(core.ran.map((way) => way.slice(2).join(' › '))).toEqual([
            'Album 001 › Play Album › Queue', 'Album 001 › 2. Second › Queue', 'Album 001 › Play Album › Play Now']);
        expect(showToast.mock.calls.map((call) => call[2])).toEqual(['Album 001', '2. Second']);
        await back(el);
        expect([heading(el), crumbs(el)]).toEqual(['Albums', ['Library', 'Albums']]);
    });

    it('run without the phone hearing of it, is not run again by the next tap', async () => {
        const el = await menu();
        core.losesNext = true;
        await open(el, 'Queue');
        await open(el, 'Queue');                  // the menu is closed at Roon
        expect(core.ran).toHaveLength(1);
        expect(heading(el)).toBe('Album 001');
        await open(el, 'Play Album', 'Queue');
        expect(core.ran).toHaveLength(2);
    });

    it('leaves the reader where they went while it was on its way', async () => {
        const el = await menu();
        let land;
        api.apiPost.mockImplementationOnce(async (url) => {
            const answer = await core.post(url);
            await new Promise((r) => { land = r; });
            return answer;
        });
        await open(el, 'Queue');                  // run, and slow to say so
        await press(el, '.lib-browser-crumb-root');
        land();
        await settle(el);
        expect(showToast.mock.calls).toEqual([['success', 'Added to queue', 'Album 001']]);
        expect([heading(el), crumbs(el)]).toEqual(['Explore', []]);
    });

    it('refused once the reader has gone elsewhere, leaves them there too', async () => {
        const el = await menu();
        let refuse;
        api.apiPost.mockImplementationOnce(() => new Promise((_, no) => { refuse = () => no(refusal(410, CLOSED)); }));
        await open(el, 'Queue');
        await press(el, '.lib-browser-crumb-root');
        const asked = core.asked.length;
        refuse();
        await settle(el);
        expect(showToast.mock.calls).toEqual([['error', 'Add failed', CLOSED]]);
        expect(core.asked).toHaveLength(asked);
        expect(heading(el)).toBe('Explore');
    });

    // Opened through a zone, they are that zone's.
    it.each([
        ['an album', ['Library', 'Albums', 'Album 001', 'Play Album']],
        ['a track', ['Library', 'Albums', 'Album 001', '2. Second']],
    ])('are opened again for another zone: those of %s give way to its page', async (_, path) => {
        const el = await menu(path);
        core.asked = [];
        el.zoneId = 'z2';
        await settle(el);
        expect(core.asked).toEqual([{ level: '3' }]);
        expect([heading(el), crumbs(el)]).toEqual(['Album 001', ['Library', 'Albums', 'Album 001']]);

        await open(el, path.at(-1), 'Queue');
        expect(core.zones.at(-1)).toBe('z2');
        expect([core.ran, core.ranIn]).toEqual([[[...path, 'Queue']], ['z2']]);
        expect(showToast.mock.calls.map((call) => call[0])).toEqual(['success']);
    });

    it('wait for the browser to be shown again, and stay if their zone is the one chosen again', async () => {
        const el = await menu();
        const at = [];
        core.asked = [];
        for (const zones of [['z2', 'z1'], ['z2']]) {
            el.visible = false;
            await settle(el);
            for (const zone of zones) {
                el.zoneId = zone;
                await settle(el);
            }
            expect(core.asked).toEqual([]);
            el.visible = true;
            await settle(el);
            at.push([titles(el)[0], core.asked.length]);
        }
        expect(at).toEqual([['Play Now', 0], ['Play Album', 1]]);
    });

    it('stay when Roon does not say where they came from: asked once', async () => {
        const el = await menu();
        core.asked = [];
        core.down = refusal(503, 'Roon did not answer: try again');
        el.zoneId = 'z2';
        await settle(el);
        expect(core.asked).toEqual([{ level: '3' }]);
        expect(showToast.mock.calls).toEqual([['error', 'Not opened', 'Roon did not answer: try again']]);
        expect(titles(el)).toContain('Play Now');
    });

    it('that come once another zone was chosen give way as well', async () => {
        const el = await menu(['Library', 'Albums', 'Album 001']);
        let land;
        api.apiGet.mockImplementationOnce((url) => {
            const answered = core.get(url);
            return new Promise((resolve) => { land = () => resolve(answered); });
        });
        await open(el, 'Play Album');
        el.zoneId = 'z2';
        await settle(el);
        land();
        await settle(el);
        expect([heading(el), titles(el)[0]]).toEqual(['Album 001', 'Play Album']);
    });

    it('are left all the same when the reader was leaving them, and Roon refused', async () => {
        const el = await menu();
        let refuse;
        api.apiGet.mockImplementationOnce(() => new Promise((_, no) => {
            refuse = () => no(refusal(503, 'Roon did not answer: try again'));
        }));
        await back(el);                           // on its way
        core.asked = [];
        el.zoneId = 'z2';
        await settle(el);
        expect(core.asked).toEqual([]);
        refuse();
        await settle(el);
        expect(core.asked).toEqual([{ level: '3' }]);
        expect([heading(el), titles(el)[0]]).toEqual(['Album 001', 'Play Album']);
    });

    it('running when another zone is chosen, end as ever: Roon is asked nothing more', async () => {
        const el = await menu();
        let land;
        api.apiPost.mockImplementationOnce(async (url) => {
            const answer = await core.post(url);
            await new Promise((r) => { land = r; });
            return answer;
        });
        await open(el, 'Queue');
        core.asked = [];
        el.zoneId = 'z2';
        await settle(el);
        land();
        await settle(el);
        expect(core.asked).toEqual([]);
        expect(core.ranIn).toEqual(['z1']);
        expect([heading(el), titles(el)[0]]).toEqual(['Album 001', 'Play Album']);
    });

    it('names a track by its title, and an album whose title starts with "Play" too', async () => {
        let el = await menu(['Library', 'Albums', 'Album 001', '2. Second']);
        await open(el, 'Queue');
        el = await menu(['Library', 'Albums', 'Play Blue', 'Play Album'], tree([album('Play Blue')]));
        await open(el, 'Queue');
        expect(showToast.mock.calls.map((call) => call[2])).toEqual(['2. Second', 'Play Blue']);
    });

    it('starts a radio without opening the player, as before', async () => {
        const el = await menu();
        const opened = player(el);
        await open(el, 'Start Radio');
        expect(core.ran).toHaveLength(1);
        expect(opened).not.toHaveBeenCalled();
    });

    it('refused, says why and opens no player', async () => {
        const el = await menu();
        const opened = player(el);
        core.down = refusal(503, 'Roon: Zone is busy');
        await open(el, 'Play Now');
        await open(el, 'Queue');
        expect(showToast.mock.calls).toEqual([
            ['error', 'Playback failed', 'Roon: Zone is busy'], ['error', 'Add failed', 'Roon: Zone is busy']]);
        expect(opened).not.toHaveBeenCalled();
        expect(titles(el)).toContain('Play Now');
    });

    it('no longer there, brings the reader back to the top with why', async () => {
        const el = await menu();
        core.restart();
        await open(el, 'Play Now');
        expect(showToast.mock.calls).toEqual([['error', 'Playback failed', CLOSED], ['info', 'Not opened', CLOSED]]);
        expect([heading(el), crumbs(el)]).toEqual(['Explore', []]);
        expect(core.ran).toEqual([]);
    });

    it('runs one at a time', async () => {
        const el = await menu();
        const [now, , queue] = rows(el);
        now.click();
        queue.click();
        now.querySelector('button').click();
        await settle(el);
        expect(api.apiPost).toHaveBeenCalledTimes(1);     // Roon, too, would have refused the others
        expect(core.ran).toHaveLength(1);
    });
});

describe('ag-library-roon-browser — rows that open on nothing', () => {
    it('"No Results" shows no chevron, and leaves the list as it is', async () => {
        const el = await mount(tree([]));
        await open(el, 'My Live Radio');
        expect(rows(el)[0].querySelector('.lib-browser-right svg')).toBeNull();
        await open(el, 'No Results');
        expect(titles(el)).toEqual(['No Results']);
        expect(crumbs(el)).toEqual(['My Live Radio']);
        expect(showToast).not.toHaveBeenCalled();
    });

    it('a title in the list, which Roon says is not to be tapped, asks nothing', async () => {
        const el = await mount([{ title: 'Recently added', hint: 'header' }, list('Library')]);
        core.asked = [];
        await open(el, 'Recently added');
        expect(core.asked).toEqual([]);
        expect(rows(el).map((row) => row.querySelector('.lib-browser-right svg') !== null)).toEqual([false, true]);
    });
});
