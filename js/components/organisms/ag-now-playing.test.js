/**
 * Unit tests for ag-now-playing.js — auto-follow source logic.
 *
 * Tests the _onState auto-follow state machine in isolation, without
 * instantiating the full LitElement component (auth/DOM side-effects in jsdom).
 *
 * Covers:
 * - Default: _activeSourceIdx tracks the backend-active source automatically
 * - User override: manual swipe/navigation suspends auto-follow
 * - Override lifted: when user's chosen source stops playing, auto-follow resumes
 * - Index clamping: _activeSourceIdx is clamped when items shrink
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStylesheet, cssRuleBody, mediaBlock } from '../../test-utils.js';

// ---------------------------------------------------------------------------
// Simulate the _onState auto-follow logic from ag-now-playing.js
// ---------------------------------------------------------------------------

/**
 * Replicate the exact auto-follow block from AgNowPlaying._onState so tests
 * stay decoupled from the component's DOM/Lit rendering lifecycle.
 *
 * @param {object} state - Simulated component state (mutated in-place).
 * @param {Array}  items - New list of playing sources (already filtered).
 */
function applyOnState(state, items) {
    const prevShownId = state.items[state.activeIdx]?.source_id;

    state.items = items;

    if (state.activeIdx >= items.length) state.activeIdx = 0;

    if (state.userOverride) {
        if (!prevShownId || !items.find(s => s.source_id === prevShownId)) {
            state.userOverride = false;
        }
    }

    if (!state.userOverride) {
        const activeIdx = items.findIndex(s => s.active);
        if (activeIdx !== -1 && activeIdx !== state.activeIdx) {
            state.activeIdx = activeIdx;
        }
    }
}

/** Build a minimal playing SourceInfo. */
const src = (id, active = false) => ({ source_id: id, active, playing: true });

// ---------------------------------------------------------------------------

describe('AgNowPlaying — auto-follow (_onState)', () => {
    let s;

    beforeEach(() => {
        s = { items: [], activeIdx: 0, userOverride: false };
    });

    // --- default auto-follow ---

    it('follows the active source on first state', () => {
        applyOnState(s, [src('src_mpd', false), src('src_roon', true)]);
        expect(s.activeIdx).toBe(1);
    });

    it('auto-switches when the active source changes', () => {
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        expect(s.activeIdx).toBe(0);
        applyOnState(s, [src('src_mpd', false), src('src_roon', true)]);
        expect(s.activeIdx).toBe(1);
    });

    it('stays on active source when it remains active across ticks', () => {
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        expect(s.activeIdx).toBe(0);
    });

    it('clamps index to 0 when item count shrinks (no override)', () => {
        s.activeIdx = 2;
        applyOnState(s, [src('src_mpd', true)]);
        expect(s.activeIdx).toBe(0);
    });

    it('shows first item when no source is flagged active', () => {
        applyOnState(s, [src('src_mpd', false), src('src_roon', false)]);
        expect(s.activeIdx).toBe(0);
    });

    // --- user override ---

    it('respects override — does not auto-switch after manual navigation', () => {
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        // User swipes to Roon
        s.activeIdx = 1;
        s.userOverride = true;
        // Backend still reports MPD as active
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        expect(s.activeIdx).toBe(1);  // stays on user's choice
        expect(s.userOverride).toBe(true);
    });

    it('override is not lifted while user-chosen source is still playing', () => {
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        s.activeIdx = 1;
        s.userOverride = true;
        // Both sources still playing
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        expect(s.userOverride).toBe(true);
    });

    // --- override lifted ---

    it('lifts override and auto-follows when user-chosen source stops playing', () => {
        // Set up: user watching Roon (index 1)
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        s.activeIdx = 1;
        s.userOverride = true;
        // Roon disappears from playing sources
        applyOnState(s, [src('src_mpd', true)]);
        expect(s.userOverride).toBe(false);
        expect(s.activeIdx).toBe(0);  // auto-followed MPD
    });

    it('lifts override and follows new active source after chosen source stops', () => {
        applyOnState(s, [src('src_mpd', false), src('src_roon', true), src('src_shairport-sync', false)]);
        s.activeIdx = 1; // user on Roon
        s.userOverride = true;
        // Roon stops; AirPlay becomes active
        applyOnState(s, [src('src_mpd', false), src('src_shairport-sync', true)]);
        expect(s.userOverride).toBe(false);
        expect(s.activeIdx).toBe(1); // src_shairport-sync is now index 1
    });

    it('clamping also lifts override when items shrink below user index', () => {
        s.items = [src('src_mpd'), src('src_roon')];
        s.activeIdx = 1; // user on Roon
        s.userOverride = true;
        // Roon stops (index 1 gone → clamp to 0 then override lifted)
        applyOnState(s, [src('src_mpd', true)]);
        expect(s.userOverride).toBe(false);
        expect(s.activeIdx).toBe(0);
    });

    // --- regression: prevShownId must be read from OLD items before update ---
    // The production bug read prevShownId AFTER this._items = items, which caused
    // the clamped index to identify the wrong source and keep the override alive.

    it('prevShownId uses old items — override is lifted when chosen source disappears even after clamp', () => {
        // User is watching index 1 (Roon). Roon stops. New list = [MPD].
        // With the old buggy read: prevShownId would be items[0] = MPD (after clamp)
        // → find(MPD) succeeds → override NOT lifted. This test guards against that.
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        s.activeIdx = 1; // user on Roon
        s.userOverride = true;
        applyOnState(s, [src('src_mpd', true)]); // Roon gone, clamp fires
        expect(s.userOverride).toBe(false);      // override must be lifted
        expect(s.activeIdx).toBe(0);             // auto-followed MPD
    });

    it('dot-click sets userOverride — next auto-follow tick respects it', () => {
        // Simulates: user clicks a dot (sets userOverride=true + changes activeIdx)
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        // User clicks dot for Roon (index 1)
        s.activeIdx = 1;
        s.userOverride = true;
        // Backend still reports MPD as active → must NOT switch back
        applyOnState(s, [src('src_mpd', true), src('src_roon', false)]);
        expect(s.activeIdx).toBe(1);
        expect(s.userOverride).toBe(true);
    });
});

/**
 * The output each card names beside its source: the box's own by its connector, one
 * outside the box — a network speaker, the Roon zone of another room — by its name.
 * Through the real state and the real row: the block here before copied the component's
 * conditions, and tested the copy.
 */
describe('AgNowPlaying — the output each card names', () => {
    const DAC = { id: 'local', type: 'local', name: 'Heed Abacus', active: true };
    const SPEAKER = { id: 'uuid:m', type: 'upnp_renderer', name: 'Marantz', active: true };
    const IDLE_DAC = { ...DAC, active: false };
    const LIBRARY = { source_id: 'src_mpd', played_on: 'local', output_connector: 'usb' };
    const CAST = { source_id: 'upnp_renderer', played_on: 'uuid:m', output_connector: 'usb' };
    // Roon says of no zone where it plays; the core says whether it is another room's.
    const ROON = { source_id: 'src_mono-sgen', played_on: null, zone_id: 'z1',
        zone_display_name: 'Google Next', zone_elsewhere: true, output_connector: null };
    const ROON_HERE = { ...ROON, zone_display_name: 'Abacus', zone_elsewhere: false, output_connector: 'usb' };

    /**
     * What the cards say of their output, for these sources in the player.
     * @param {Array<object>} sources - Entries of the state's `sources[]`.
     * @param {Array<object>|undefined} outputs - The state's `outputs[]`.
     * @returns {Array<[string|null, string|null]>} Each card's name and connector.
     */
    function named(sources, outputs) {
        const el = npShell();
        el._extractDominantColor = () => {};
        el._onState({ outputs, sources: sources.map(item => (
            { playing: true, playback_status: 'Playing', title: 'So What', ...item })) });
        return el._items.map((item) => {
            const host = document.createElement('div');
            litRender(el._renderItem(item), host);
            const row = host.querySelector('.np-source-row');
            return [row.querySelector('.np-renderer-badge')?.textContent ?? null,
                row.querySelector('ag-connector-badge')?.connector ?? null];
        });
    }

    it('names the zone Roon plays in, in another room', () => {
        // Seen on a Roon Server box (2026-12-26): the card said "Roon" and nothing more.
        expect(named([ROON], [DAC])).toEqual([['→ Google Next', null]]);
    });

    it('names that zone, not the speaker chosen for the queue', () => {
        expect(named([ROON], [IDLE_DAC, SPEAKER])).toEqual([['→ Google Next', null]]);
    });

    it('names the box\'s own output by its connector', () => {
        expect(named([LIBRARY], [DAC])).toEqual([[null, 'usb']]);
        expect(named([ROON_HERE], [DAC])).toEqual([[null, 'usb']]);
    });

    it('names the network speaker, whose DAC is not behind the box\'s connector', () => {
        expect(named([CAST], [IDLE_DAC, SPEAKER])).toEqual([['→ Marantz', null]]);
    });

    it.each([['upnp_renderer'], ['cast_renderer'], ['airplay_renderer']])(
        'names each card\'s own output when several sources are in the player, one on a %s', (type) => {
            // The speaker is the active output, playing or paused: read for every card, it was
            // named over the music Roon plays on the box's DAC.
            const cast = { ...CAST, source_id: type, playback_status: 'Paused' };
            expect(named([cast, ROON_HERE], [IDLE_DAC, { ...SPEAKER, type }]))
                .toEqual([['→ Marantz', null], [null, 'usb']]);
        });

    it('names a card\'s output and another room\'s zone side by side', () => {
        expect(named([LIBRARY, ROON], [DAC])).toEqual([[null, 'usb'], ['→ Google Next', null]]);
    });

    it('names nothing it is not told', () => {
        expect(named([{ ...ROON_HERE, output_connector: null }], [DAC])).toEqual([[null, null]]);
        expect(named([{ ...LIBRARY, output_connector: null }], undefined)).toEqual([[null, null]]);
    });
});


// ---------------------------------------------------------------------------
// AgNowPlaying — control payload carries the routing handle (spec §3)
// ---------------------------------------------------------------------------

/**
 * Replicate the _sendControl body construction (routing part only).
 * @param {string} sourceId
 * @param {string} action
 * @param {number|null} volume
 * @param {object|null} item
 * @returns {object} POST body
 */
function buildControlBody(sourceId, action, volume = null, item = null) {
    const body = { source_id: sourceId, action };
    if (item?.control_id) body.control_id = item.control_id;
    if (action === 'seek' && volume !== null) {
        body.seek_position = volume;
    } else if (volume !== null) {
        body.volume = volume;
    }
    if (item?.zone_id) body.zone_id = item.zone_id;
    if (item?.output_id) body.output_id = item.output_id;
    return body;
}

describe('AgNowPlaying — control body routing handle', () => {
    it('sends control_id from the item alongside source_id', () => {
        const item = { source_id: 'upnp_renderer', control_id: 'upnp_renderer' };
        const body = buildControlBody('upnp_renderer', 'toggle', null, item);
        expect(body.control_id).toBe('upnp_renderer');
        expect(body.source_id).toBe('upnp_renderer');
    });

    it('omits control_id when the item has none (legacy fallback)', () => {
        const body = buildControlBody('src_mpd', 'toggle', null, { source_id: 'src_mpd' });
        expect(body.control_id).toBeUndefined();
        expect(body.source_id).toBe('src_mpd');
    });

    it('seek still maps to seek_position with the handle present', () => {
        const item = { source_id: 'src_mpd', control_id: 'src_mpd' };
        const body = buildControlBody('src_mpd', 'seek', 42, item);
        expect(body.seek_position).toBe(42);
        expect(body.volume).toBeUndefined();
        expect(body.control_id).toBe('src_mpd');
    });
});



// ---------------------------------------------------------------------------
// Volume in flight — the same race as the fullscreen player's
// ---------------------------------------------------------------------------
// This player showed no symptom, but carried the identical hole: no optimistic
// level, no guard, and the popover's 1.5 s hold as the only cover. These drive
// the REAL _sendControl and _onState — an earlier version replicated their
// wiring in helpers and would have missed both defects fixed here: a rollback
// applied on behalf of a stale command, and one mutating an item object that
// _onState had already replaced.

import { render as litRender, html } from 'lit';
import { AgNowPlaying } from './ag-now-playing.js';
import '../molecules/ag-playback-controls.js';
import { apiPost } from '../../api.js';

vi.mock('../../api.js', () => ({
    apiGet: vi.fn(async () => ({})),
    apiPost: vi.fn(async () => ({ success: true })),
}));

describe('AgNowPlaying — volume in flight (real _sendControl)', () => {
    function np(items) {
        const el = Object.create(AgNowPlaying.prototype);
        for (const [k, v] of Object.entries({ _items: items, _volumePending: undefined })) {
            Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
        }
        // Reactive properties too: their accessors expect a live element.
        for (const k of ['_license', '_outputs',
                         '_activeSourceIdx', '_userSourceOverride', '_hasItems']) {
            Object.defineProperty(el, k,
                { value: undefined, writable: true, configurable: true });
        }
        el.requestUpdate = () => {};
        el._reportHeight = () => {};   // measures a DOM node this shell has not got
        return el;
    }
    const mpd = () => ({ source_id: 'src_mpd', control_id: 'src_mpd', volume: 26 });

    beforeEach(() => { apiPost.mockReset(); apiPost.mockResolvedValue({ success: true }); });

    it('shows the level at once and arms the guard for that source', async () => {
        const item = mpd();
        const el = np([item]);
        await el._sendControl('src_mpd', 'set_volume', 60, item);
        expect(el._items[0].volume).toBe(60);
        expect(el._volumePending).toEqual(
            expect.objectContaining({ target: 60, sourceId: 'src_mpd' }));
    });

    it('rolls back a REFUSED level on the item currently in the list', async () => {
        // _onState replaces _items with fresh objects on every tick, so the
        // reference captured before the round trip can be detached by the time
        // the answer lands — mutating it would roll back nothing at all.
        const captured = mpd();
        const el = np([captured]);
        apiPost.mockImplementationOnce(async () => {
            el._items = [{ ...captured, volume: 60 }];   // an SSE tick lands
            return { success: false };
        });
        await el._sendControl('src_mpd', 'set_volume', 60, captured);
        expect(el._items[0].volume).toBe(26);
        expect(el._volumePending).toBeNull();
    });

    it('an older command refused does not undo a newer one', async () => {
        const item = mpd();
        const el = np([item]);
        let refuseFirst;
        apiPost.mockImplementationOnce(() => new Promise((res) => {
            refuseFirst = () => res({ success: false });
        }));
        const first = el._sendControl('src_mpd', 'set_volume', 40, item);
        await el._sendControl('src_mpd', 'set_volume', 60, el._items[0]);
        refuseFirst();
        await first;
        expect(el._items[0].volume).toBe(60);
        expect(el._volumePending.target).toBe(60);
    });

    it('never holds a level on a source the user was not adjusting', () => {
        // The dots let a second playing source be controlled; holding the wrong
        // one would pin a level onto music nobody touched.
        const el = np([mpd()]);
        el._volumePending = { target: 60, at: Date.now(), sourceId: 'src_mpd' };
        el._outputs = [];
        el._onState({
            source_id: 'src_hqplayer', volume: 12,
            sources: [{ source_id: 'src_hqplayer', active: true, playing: true, volume: 12 }],
        });
        expect(el._items[0].volume).toBe(12);
    });
});

/**
 * The badge is rendered inside the component's template, which these tests
 * deliberately do not mount (ag-now-playing pulls in auth and the DOM at import
 * time — see the module header). What can still be pinned down is the wiring,
 * and it is the wiring that was wrong: the atom has always accepted a specific
 * name and no call-site passed one, so a MinimServer stream read "UPnP" and a
 * station read "Radio" while both names sat in the payload.
 */
describe('the source badge is given the specific name, not just the kind', () => {
    const SOURCE = readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), 'ag-now-playing.js'),
        'utf8',
    );

    it('passes a name to every ag-source-badge it renders', () => {
        const badges = SOURCE.match(/<ag-source-badge[^>]*>/g) ?? [];

        expect(badges.length).toBeGreaterThan(0);
        for (const badge of badges) expect(badge).toMatch(/\.name=/);
    });

    it('takes that name from the shared resolver rather than a table of its own', () => {
        expect(SOURCE).toMatch(/import \{ originBadgeName \} from '\.\.\/library-constants\.js'/);
        expect(SOURCE).toMatch(/\.name=\$\{originBadgeName\(item\)\}/);
    });
});

/**
 * Repeat and shuffle belong to the fullscreen player.
 *
 * The playback bar is a glance at what is playing plus the transport; a second row of
 * mode buttons under the title crowded it, and the same two controls sit in the
 * fullscreen player. Pinned from the source for the same reason as above — the
 * component is not mounted here — and from both sides, so the two controls are not
 * lost from the whole app by a later tidy-up.
 *
 * Code is read with comments stripped: a `// BACKLOG: set_repeat …` pointer, which
 * CLAUDE.md rule 15 asks for, must not turn this file red. And every file is read
 * inside its own case — reading at describe level turns a renamed file into a
 * collection error that takes the unrelated auto-follow coverage down with it.
 */
describe('the playback bar leaves the playback modes to the fullscreen player', () => {
    const HERE = path.dirname(fileURLToPath(import.meta.url));

    /**
     * Read a source file with its comments blanked out, so assertions see code only.
     * @param {...string} segments - Path segments, relative to this directory.
     * @returns {string} the file's code, comments replaced by spaces
     */
    const code = (...segments) => readFileSync(path.join(HERE, ...segments), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, (c) => ' '.repeat(c.length))
        .replace(/\/\/[^\n]*/g, (c) => ' '.repeat(c.length))
        .replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));

    it('sends no repeat or shuffle control from the bar', () => {
        expect(code('ag-now-playing.js')).not.toMatch(/set_repeat|set_shuffle/);
    });

    it('carries neither icon, nor the rules that styled the buttons', () => {
        // An import or a class left behind is dead weight that reads as "still used".
        const bar = code('ag-now-playing.js');
        expect(bar).not.toMatch(/iconRepeat|iconShuffle/);
        expect(bar).not.toMatch(/np-mode-btn/);
        expect(code('..', '..', '..', 'css', 'components', 'now-playing.css'))
            .not.toMatch(/np-mode-btn|np-btn--active/);
    });

    it('still mounts the transport that carries them in the fullscreen player', () => {
        // The half that matters: asserting the molecule implements set_repeat proves
        // nothing if no screen renders the molecule any more.
        expect(code('ag-now-playing-fullscreen.js')).toMatch(/<ag-playback-controls/);
        expect(code('ag-now-playing-fullscreen.js'))
            .toMatch(/import '\.\.\/molecules\/ag-playback-controls\.js'/);
    });

    it('and that transport still offers both', () => {
        const controls = code('..', 'molecules', 'ag-playback-controls.js');
        expect(controls).toMatch(/set_repeat/);
        expect(controls).toMatch(/set_shuffle/);
    });

    it('keeps the bar at the height it had with the buttons', () => {
        // Asked for explicitly: the space freed is not taken back. The bar was sized by
        // its tallest content, so dropping the two buttons pulled it from 83px to 61px on
        // a desktop and 67px to 61px on a phone (measured on one track, both viewports).
        // The row carries 82/66 plus its 1px bottom border.
        const css = code('..', '..', '..', 'css', 'components', 'now-playing.css');
        const row = css.slice(css.indexOf('.np-row {'));
        expect(row.slice(0, row.indexOf('}'))).toMatch(/min-height:\s*82px/);

        const phone = css.slice(css.search(/@media\s*\(width\s*<=\s*768px\)/));
        expect(phone.slice(0, phone.indexOf('\n}'))).toMatch(/min-height:\s*66px/);
    });
});

/**
 * A narrow bar gives the title its room.
 *
 * On an iPhone the title and the artist shared one line, in the 115px the four
 * buttons left, and had to scroll to be read. On a bar under 480px — the bar's own
 * width, a container query, so a tablet keeps everything — title and artist take a
 * line each. Previous left that bar from 2026-10-04 and came back on 2026-11-23, at
 * the user's request; the volume always stayed, asked for explicitly. Pinned from the
 * source, as above: the component is not mounted.
 */
describe('a narrow bar gives the title its room', () => {
    /**
     * The narrow-bar container query of now-playing.css, cut the way the height test
     * above cuts the phone block: up to the first brace closing at column 0.
     * @returns {string} the block's text
     */
    const narrowBlock = () => mediaBlock(readStylesheet('css', 'components', 'now-playing.css'),
        /@container\s*\(width\s*<\s*480px\)/);

    it('keeps every transport button, Previous included, and the volume', () => {
        const block = narrowBlock();
        expect(block).not.toMatch(/\.np-btn[^{]*\{[^}]*display:\s*none/);
        expect(block).not.toMatch(/\.np-controls[^{]*\{[^}]*display:\s*none/);
        expect(block).not.toMatch(/ag-volume-popover|avp-/);
    });

    it('gives title and artist a line each, cut with an ellipsis', () => {
        const block = narrowBlock();
        expect(cssRuleBody(block, '.np-track')).toMatch(/flex-direction:\s*column/);
        expect(cssRuleBody(block, '.np-track .ag-tm-artist')).toMatch(/text-overflow:\s*ellipsis/);
    });

    it('leaves the row above to the output\'s name, the source shown by its logo', () => {
        // Measured on a 375px iPhone: "→ Goo…" beside ROON, nothing beside LOCAL LIBRARY.
        const block = narrowBlock();
        const row = '.np-source-row:has(.np-renderer-badge)';
        expect(cssRuleBody(block, `${row} .ag-source-badge__label`)).toMatch(/display:\s*none/);
        // The logo is not cut in its turn by a long name, and HIGHRESAUDIO's, left out
        // beside its own name, is back.
        expect(cssRuleBody(block, `${row} .ag-source-badge`)).toMatch(/flex-shrink:\s*0/);
        expect(cssRuleBody(block, `${row} .ag-source-badge__icon:has(.lib-src-logo-hra)`)).toMatch(/display:\s*inline-flex/);
        // A card on the box's own output keeps its source's name: no other rule drops it.
        expect(block.match(/\.ag-source-badge__label\s*\{/g)).toHaveLength(1);
    });

    it('switches the marquee off, whatever was decided for a wider bar', () => {
        // The marquee is decided on render; a bar narrowed since — a rotation, a
        // resize — would keep sliding the stacked lines by a distance measured wide.
        expect(cssRuleBody(narrowBlock(), '.np-track.np-text--scroll')).toMatch(/animation:\s*none/);
    });
});

describe('AgNowPlaying — a play/pause tap sends the intent (real _sendControl)', () => {
    function np(items) {
        const el = Object.create(AgNowPlaying.prototype);
        for (const [k, v] of Object.entries({ _items: items, _volumePending: undefined })) {
            Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
        }
        for (const k of ['_license', '_outputs',
                         '_activeSourceIdx', '_userSourceOverride', '_hasItems']) {
            Object.defineProperty(el, k, { value: undefined, writable: true, configurable: true });
        }
        el.requestUpdate = () => {};
        el._reportHeight = () => {};
        return el;
    }

    beforeEach(() => { apiPost.mockReset(); apiPost.mockResolvedValue({ success: true }); });

    it.each([
        ['Playing', 'pause', 'Paused'],
        ['Paused', 'play', 'Playing'],
    ])('an item shown %s sends %s, then flips', async (status, sent, after) => {
        const item = { source_id: 'src_mpd', control_id: 'src_mpd', playback_status: status };
        const el = np([item]);
        await el._sendControl('src_mpd', 'toggle', null, item);
        expect(apiPost).toHaveBeenCalledWith('/audio_pipeline/control',
            expect.objectContaining({ action: sent, source_id: 'src_mpd' }));
        expect(el._items[0].playback_status).toBe(after);
    });

    it('still undoes the flip when the core refuses', async () => {
        const item = { source_id: 'src_mpd', control_id: 'src_mpd', playback_status: 'Paused' };
        const el = np([item]);
        apiPost.mockResolvedValueOnce({ success: false });
        await el._sendControl('src_mpd', 'toggle', null, item);
        expect(el._items[0].playback_status).toBe('Paused');
    });
});

/**
 * Previous / Next in the bar are greyed when they would go nowhere, never removed.
 *
 * The bar left them out whenever the source said they went nowhere. MPD said so for
 * the first time with the live-stream fix (its flags were always true before): on
 * the last track of an album Next vanished and Play slid into its place, under the
 * finger that had just tapped Next (measured on the captures: 540 → 628 px).
 */
describe('the bar greys Previous / Next rather than dropping them', () => {
    /**
     * The transport buttons drawn for one item: label, and whether each is greyed.
     * @param {object} item - The item rendered.
     * @returns {Array<[string, boolean]>}
     */
    function transport(item) {
        const el = npShell();
        const host = document.createElement('div');
        litRender(el._renderItem({ source_id: 'src_mpd', playback_status: 'Playing', title: 'So What', ...item }), host);
        return [...host.querySelectorAll('.np-controls > button')]
            .map((b) => [b.getAttribute('aria-label'), b.disabled]);
    }

    it('keeps both where they can go', () => {
        expect(transport({ origin: 'qobuz', duration: 545, can_prev: true, can_next: true }))
            .toEqual([['Previous', false], ['Pause', false], ['Next', false]]);
    });

    it('greys Next on the last track of an album, in its place', () => {
        expect(transport({ origin: 'qobuz', duration: 545, can_prev: true, can_next: false }))
            .toEqual([['Previous', false], ['Pause', false], ['Next', true]]);
    });

    it('greys both on a station played alone, each in its place', () => {
        expect(transport({ origin: 'radio', duration: null, can_prev: false, can_next: false }))
            .toEqual([['Previous', true], ['Pause', false], ['Next', true]]);
    });

    it('lights Next on a station another entry follows', () => {
        expect(transport({ origin: 'radio', duration: null, can_prev: false, can_next: true }))
            .toEqual([['Previous', true], ['Pause', false], ['Next', false]]);
    });

    // The full player's buttons (ag-playback-controls, fed the same can_prev / can_next
    // by ag-now-playing-fullscreen.js) are the reference the bar follows: the same flags
    // grey the same buttons, live station or not.
    it.each([
        ['a track in the middle of an album', { duration: 545, can_prev: true, can_next: true }],
        ['the last track of an album', { duration: 545, can_prev: true, can_next: false }],
        ['a station played alone', { origin: 'radio', live: true, can_prev: false, can_next: false }],
        ['a station another entry follows', { origin: 'radio', live: true, can_prev: false, can_next: true }],
        ['a station after another one', { origin: 'radio', live: true, can_prev: true, can_next: false }],
    ])('greys Previous / Next as the full player does, on %s', async (_name, item) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        try {
            litRender(html`<ag-playback-controls playing ?can-prev=${item.can_prev}
                ?can-next=${item.can_next} ?live=${!!item.live}></ag-playback-controls>`, host);
            const full = host.querySelector('ag-playback-controls');
            await full.updateComplete;
            const greyed = (label) => full.querySelector(`button[aria-label="${label}"]`).disabled;
            const bar = Object.fromEntries(transport(item));
            expect([bar.Previous, bar.Next]).toEqual([greyed('Previous'), greyed('Next')]);
        } finally {
            host.remove();
        }
    });

    it.each([
        ['a track', { origin: 'qobuz', duration: 545 }, true],
        // A station AG cast to a renderer that reports a length: live by AG's word,
        // as the full player shows it — no countdown, no knob to drag.
        ['a broadcast whose player reports a length', { origin: 'radio', duration: 3600, live: true }, false],
        ['a broadcast with no length', { origin: 'upnp', duration: null, live: true }, false],
    ])('draws a progress bar for %s only when it is no broadcast', (_name, item, bar) => {
        const el = npShell();
        const host = document.createElement('div');
        litRender(el._renderItem({ source_id: 'src_mpd', playback_status: 'Playing', title: 'X', ...item }), host);
        expect(!!host.querySelector('ag-progress-bar')).toBe(bar);
    });

    it('tells its bar the source, and no position as none', () => {
        // The bar tells a new play on the same source from another source's track by
        // it; and a position the source does not give must not read as 0, the track
        // starting again.
        const el = npShell();
        const host = document.createElement('div');
        litRender(el._renderItem({ source_id: 'src_airplay', playback_status: 'Playing', title: 'Song',
            duration: 240, elapsed: null }), host);
        const bar = host.querySelector('ag-progress-bar');
        expect(bar.source).toBe('src_airplay');
        expect(bar.serverElapsed).toBeNull();
    });

    it('draws a greyed button as inert', () => {
        const css = readStylesheet('css', 'components', 'now-playing.css');
        expect(cssRuleBody(css, '.np-btn:disabled')).toMatch(/opacity:\s*\.3/);
        expect(css).toMatch(/\.np-btn:hover:not\(:disabled\)/);
    });
});

describe('AgNowPlaying — the buttons on each edition', () => {
    const STARTER = { status: 'starter', pro: false };
    const PRO = { status: 'lifetime', pro: true };
    function np(items, license) {
        const el = Object.create(AgNowPlaying.prototype);
        for (const [k, v] of Object.entries({
            _items: items, _volumePending: undefined, _license: license, _outputs: [],
            _activeSourceIdx: 0, _userSourceOverride: false, _hasItems: true,
        })) Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
        el.requestUpdate = () => {};
        el._reportHeight = () => {};
        return el;
    }
    const library = { source_id: 'src_mpd', control_id: 'src_mpd', pro: false, playback_status: 'Playing' };
    const roon = { source_id: 'src_mono-sgen', control_id: 'src_mono-sgen', pro: true,
                   playback_status: 'Playing', zone_id: 'z1' };

    beforeEach(() => { apiPost.mockReset(); apiPost.mockResolvedValue({ success: true }); });

    it('plays the box\'s music on a Starter box', async () => {
        await np([library], STARTER)._sendControl('src_mpd', 'next', null, library);
        expect(apiPost).toHaveBeenCalledWith('/audio_pipeline/control', expect.objectContaining({ action: 'next' }));
    });

    it('leads to the licence panel for Roon on a Starter box, and sends nothing', async () => {
        const selectTab = vi.fn();
        const original = document.querySelector;
        document.querySelector = (sel) => (sel === 'ag-tabs' ? { selectTab } : null);
        try {
            await np([roon], STARTER)._sendControl('src_mono-sgen', 'next', null, roon);
            expect(apiPost).not.toHaveBeenCalled();
            expect(selectTab).toHaveBeenCalledWith('admin', { keepOpen: false });
        } finally {
            document.querySelector = original;
        }
    });

    it('controls Roon with Pro', async () => {
        await np([roon], PRO)._sendControl('src_mono-sgen', 'next', null, roon);
        expect(apiPost).toHaveBeenCalledOnce();
    });

    it('fades the buttons of a locked source only', () => {
        const el = np([library, roon], STARTER);
        expect(el._isLocked(roon)).toBe(true);
        expect(el._isLocked(library)).toBe(false);
        expect(np([roon], PRO)._isLocked(roon)).toBe(false);
    });
});

describe('AgNowPlaying — follows the box\'s licence', () => {
    // Its padlocks read `_license`; built for real, so its own LicenseController is what is
    // tested — removing it went unnoticed by the tests above, which set the field by hand.
    it('starts from the licence already read, and takes each new reading', async () => {
        const { setLicense } = await import('../../license-tiers.js');
        setLicense({ status: 'lifetime', pro: true });
        try {
            const el = document.createElement('ag-now-playing');
            expect(el._license).toEqual({ status: 'lifetime', pro: true });
            el._licenseCtl.handleEvent({ detail: { status: 'starter', pro: false } });
            expect(el._license).toEqual({ status: 'starter', pro: false });
        } finally {
            setLicense(null);
        }
    });
});

/**
 * The volume slider or the DSD padlock: decided by the shared helpers of player-utils,
 * which read whether the core says the volume acts on DSD (`volume_on_dsd`) — on a box
 * where MPD turns DSD into PCM before its volume, the slider stays. The full-screen
 * player asks them the same question; their own tests are in player-utils.test.js.
 */
describe('the slider or the DSD padlock comes from the shared helpers', () => {
    const SOURCE = readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), 'ag-now-playing.js'),
        'utf8',
    );

    it('shows them as showsVolumeControl and showsDsdLock say', () => {
        expect(SOURCE).toMatch(/\$\{showsVolumeControl\(item, item\.source_format\) \? html`\s*<ag-volume-popover/);
        expect(SOURCE).toMatch(/\$\{showsDsdLock\(item, item\.source_format\) \? html`<ag-dsd-lock>/);
    });

    it('decides nothing of its own about DSD and the volume', () => {
        expect(SOURCE).not.toMatch(/isSelfManagedDriver|isDsd\(/);
    });
});

/**
 * A rendering shell: the fields _renderItem and the touch handler read, with no live
 * element behind them (auth/DOM side-effects in jsdom).
 * @param {object} [extra] - Fields to set or override.
 * @returns {AgNowPlaying}
 */
function npShell(extra = {}) {
    const el = Object.create(AgNowPlaying.prototype);
    for (const [k, v] of Object.entries({
        _bgColors: new Map(), _brokenCovers: new Set(), _detailOpenId: null,
        _albumTracks: new Map(), _offline: false, _outputs: [],
        _items: [], _hasItems: true, _dismissed: false, _license: undefined,
        _formatNamed: new Set(), ...extra,
    })) {
        Object.defineProperty(el, k, { value: v, writable: true, configurable: true });
    }
    return el;
}

/** A track on a source that can seek. */
const SEEKABLE = { source_id: 'src_mpd', playback_status: 'Playing', title: 'So What',
    duration: 545, elapsed: 60, can_seek: true };

/**
 * Roon's format comes a few seconds into each track. On a computer the line under the title
 * went and came back at every track, and the title moved by 8px each time (measured in
 * Chromium, 2026-12-27). What named a format once keeps its line, blank until the next one.
 */
describe('the format line keeps its place from one track to the next', () => {
    const ROON = { source_id: 'src_mono-sgen', zone_id: 'z1', playback_status: 'Playing', title: 'So What' };
    const ALAC = 'ALAC | 16bit | 44.1kHz';
    const BLANK = String.fromCharCode(160);

    /**
     * What the format line says at each state the player receives, one after the other.
     * @param {Array<object>} items - The source as each state gives it.
     * @returns {Array<string|null>} The line's text; null where there is no line.
     */
    function lines(items) {
        const el = npShell();
        el._extractDominantColor = () => {};
        return items.map((item) => {
            el._onState({ outputs: [], sources: [{ playing: true, ...item }] });
            const host = document.createElement('div');
            litRender(el._renderItem(el._items[0]), host);
            return host.querySelector('.np-format')?.textContent ?? null;
        });
    }

    it('stays blank between two formats of the same source', () => {
        const next = { ...ROON, title: 'Freddie Freeloader' };
        expect(lines([{ ...ROON, source_format: ALAC }, next, { ...next, source_format: 'FLAC | 24bit | 96kHz' }]))
            .toEqual([ALAC, BLANK, 'FLAC | 24bit | 96kHz']);
    });

    it('stays while the next track is paused', () => {
        expect(lines([{ ...ROON, source_format: ALAC }, { ...ROON, playback_status: 'Paused' }]))
            .toEqual([ALAC, BLANK]);
    });

    it('is not drawn for a source that named none', () => {
        expect(lines([ROON])).toEqual([null]);
    });

    it('is not drawn for another room of Roon, which may never name one', () => {
        expect(lines([{ ...ROON, source_format: ALAC }, { ...ROON, zone_id: 'z2' }])).toEqual([ALAC, null]);
    });

    it('starts with nothing named', () => {
        expect(document.createElement('ag-now-playing')._formatNamed).toEqual(new Set());
    });
});

/**
 * The mini-player's progress bar shows the position and takes no finger. It runs along
 * the very bottom of a phone's screen, where the phone's own gestures start, and a touch
 * there moved the track without being meant to (user's report, 2026-11-10; measured in
 * Chromium the same day: a band 14px high, across the whole width, took the finger).
 * Moving in the track is the full-screen player's.
 */
describe('the bar shows the position, and moving in the track is the full player\'s', () => {
    beforeEach(() => { apiPost.mockReset(); apiPost.mockResolvedValue({ success: true }); });

    it('gives its bar no seek, even on a source that can seek', () => {
        const host = document.createElement('div');
        litRender(npShell()._renderItem(SEEKABLE), host);
        const bar = host.querySelector('ag-progress-bar');
        expect(bar).not.toBeNull();
        expect(bar.hasAttribute('can-seek')).toBe(false);
        expect(bar.canSeek).toBe(false);
    });

    it('moves nothing when a finger presses and drags along its bar', async () => {
        // The real path: the bar drawn in the page, a press on its track, a drag, a release.
        const host = document.createElement('div');
        document.body.appendChild(host);
        try {
            litRender(npShell()._renderItem(SEEKABLE), host);
            const bar = host.querySelector('ag-progress-bar');
            await bar.updateComplete;
            const seeks = vi.fn();
            bar.addEventListener('seek', seeks);
            bar.querySelector('.ag-pb-track')
                .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 40 }));
            window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200 }));
            window.dispatchEvent(new PointerEvent('pointerup', { clientX: 200 }));
            expect(seeks).not.toHaveBeenCalled();
            expect(apiPost).not.toHaveBeenCalled();
        } finally {
            host.remove();
        }
    });

    it('does nothing on a tap of its bar', () => {
        // A tap is a touch with no movement: no swipe to make of it, no seek either.
        const el = npShell({ _items: [SEEKABLE], _activeSourceIdx: 0 });
        const host = document.createElement('div');
        litRender(el._renderItem(SEEKABLE), host);
        el.querySelector = () => null;   // the bar a gesture moves: none in this shell
        const expand = vi.fn();
        window.addEventListener('np-expand', expand);
        try {
            const at = [{ clientX: 300, clientY: 809 }];
            el._handleTouchStart({ touches: at, target: host.querySelector('ag-progress-bar'), preventDefault() {} });
            el._handleTouchEnd({ changedTouches: at });
        } finally {
            window.removeEventListener('np-expand', expand);
        }
        expect(expand).not.toHaveBeenCalled();
        expect(el._dismissed).toBe(false);
        expect(el._activeSourceIdx).toBe(0);
        expect(apiPost).not.toHaveBeenCalled();
    });

    it('lets a swipe start on its bar, and keeps the buttons and the cover for a tap', () => {
        const el = npShell();
        const host = document.createElement('div');
        litRender(el._renderItem(SEEKABLE), host);
        el.querySelector = () => null;   // the bar a gesture moves: none in this shell
        const touch = (target) => {
            const e = { touches: [{ clientX: 100, clientY: 800 }], target, preventDefault: vi.fn() };
            el._handleTouchStart(e);
            return { ignored: el._touchIgnored, claimed: e.preventDefault.mock.calls.length > 0 };
        };
        expect(touch(host.querySelector('ag-progress-bar'))).toEqual({ ignored: false, claimed: true });
        expect(touch(host.querySelector('.np-controls button'))).toEqual({ ignored: true, claimed: false });
        expect(touch(host.querySelector('.np-cover-btn'))).toEqual({ ignored: true, claimed: false });
    });
});

/** A second source playing, so that a sideways swipe has somewhere to go. */
const OTHER = { source_id: 'src_airplay', playback_status: 'Playing', title: 'Blue in Green' };

/**
 * Drive the real touch handlers of a shell on a real bar: a finger put down, moved in six
 * steps with each animation frame run, then lifted (`touchend`) or taken over by the
 * system (`touchcancel`). Timers are run to the end, so a fold has had its delay.
 *
 * @returns {{ transforms: string[], after: string, expanded: number, el: object, bar: HTMLElement }}
 *   the bar's transform after each step, and once the touch is over; the bar itself
 */
function swipeBar({ from, to, end = 'touchend', items = [SEEKABLE] }) {
    const bar = document.createElement('div');
    bar.className = 'now-playing-bar';
    const el = npShell({ _items: items, _activeSourceIdx: 0, _userSourceOverride: false });
    el.querySelector = () => bar;
    const frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const expand = vi.fn();
    window.addEventListener('np-expand', expand);
    const transforms = [];
    try {
        const at = ([x, y]) => [{ clientX: x, clientY: y }];
        el._handleTouchStart({ touches: at(from), target: bar, preventDefault() {} });
        for (let i = 1; i <= 6; i++) {
            const point = [0, 1].map((k) => from[k] + ((to[k] - from[k]) * i) / 6);
            el._handleTouchMove({ touches: at(point), preventDefault() {} });
            frames.splice(0).forEach((f) => f());
            transforms.push(bar.style.transform);
        }
        if (end === 'touchend') el._handleTouchEnd({ changedTouches: at(to) });
        else el._handleTouchCancel({ changedTouches: at(to) });
        vi.runAllTimers();
    } finally {
        window.removeEventListener('np-expand', expand);
        vi.useRealTimers();
        vi.unstubAllGlobals();
        // A fold publishes the bar's height on the page (_reportHeight): not this test's to keep.
        document.documentElement.style.removeProperty('--now-playing-height');
    }
    return { transforms, after: bar.style.transform, expanded: expand.mock.calls.length, el, bar };
}

/**
 * Swiping the bar up opens the full-screen player on release. The bar used to follow the
 * finger upward at 30 % meanwhile, lifting off the bottom of the screen and leaving a strip
 * of page under it (user's iPhone capture, 2026-11-23: bar raised 14pt, nothing else moved).
 * It stays anchored now. Swiping it down to fold it still carries it with the finger: that
 * is the control case, proving the harness sees a moved bar.
 */
describe('the bar stays at the bottom while it is swiped up to open the full player', () => {
    const swipe = (fromY, toY) => swipeBar({ from: [200, fromY], to: [200, toY] });

    it('never moves the bar during an upward swipe, and opens the full player on release', () => {
        const { transforms, expanded } = swipe(790, 730);
        expect(transforms).toEqual(['', '', '', '', '', '']);
        expect(expanded).toBe(1);
    });

    it('hands the bar its stylesheet back once the full player opens', () => {
        // The touch froze the bar's transition and flagged a transform to come; neither
        // may outlive the swipe as an inline style.
        const { bar } = swipe(790, 730);
        expect([bar.style.transform, bar.style.transition, bar.style.willChange]).toEqual(['', '', '']);
    });

    it('still carries the bar down with the finger when it is swiped down to fold it', () => {
        const { transforms, expanded } = swipe(760, 820);
        expect(transforms.at(-1)).toBe('translate3d(0, 60px, 0)');
        expect(expanded).toBe(0);
    });
});

/**
 * The bar sits on the bottom edge of a phone, where the swipe home starts: the system can
 * take a touch over mid-swipe (also a call, Control Center), and then no touchend comes.
 * Nothing handled that, so the bar stayed where the finger had dragged it — down, or
 * sideways (read in the code, 2026-11-23; not seen on a phone). What the handler does is
 * put the bar back (`after`) and forget the gesture (`_gestureType`). The other checks
 * guard against a cancel taken for a release: each cancelled swipe is paired with the
 * same swipe lifted, which does fold or switch — so a cancel handled as a touchend would
 * fold or switch too, and fail here.
 */
describe('a swipe the system cancels puts the bar back and does nothing', () => {
    const DOWN = { from: [200, 760], to: [200, 820] };
    const LEFT = { from: [300, 780], to: [180, 780], items: [SEEKABLE, OTHER] };

    it('folds the bar when a downward swipe is lifted', () => {
        expect(swipeBar(DOWN).el._dismissed).toBe(true);
    });

    it('puts the bar back from a cancelled downward swipe, and does not fold it', () => {
        const { transforms, after, expanded, el } = swipeBar({ ...DOWN, end: 'touchcancel' });
        expect(transforms.at(-1)).toBe('translate3d(0, 60px, 0)');
        expect(after).toBe('');
        expect(el._dismissed).toBe(false);
        expect(el._gestureType).toBeNull();
        expect(expanded).toBe(0);
    });

    it('switches source when a sideways swipe is lifted', () => {
        expect(swipeBar(LEFT).el._activeSourceIdx).toBe(1);
    });

    it('puts the bar back from a cancelled sideways swipe, and keeps the source', () => {
        const { transforms, after, el } = swipeBar({ ...LEFT, end: 'touchcancel' });
        expect(transforms.at(-1)).toBe('translate3d(-120px, 0, 0)');
        expect(after).toBe('');
        expect(el._gestureType).toBeNull();
        expect(el._activeSourceIdx).toBe(0);
        expect(el._userSourceOverride).toBe(false);
    });

    it('opens nothing from a cancelled upward swipe', () => {
        const { expanded, el } = swipeBar({ from: [200, 790], to: [200, 730], end: 'touchcancel' });
        expect(expanded).toBe(0);
        expect(el._gestureType).toBeNull();
    });

    it('listens for the cancel as long as it listens for the touch', () => {
        const SOURCE = readFileSync(
            path.join(path.dirname(fileURLToPath(import.meta.url)), 'ag-now-playing.js'),
            'utf8',
        );
        const body = (name) => SOURCE.match(new RegExp(`\\n    ${name}\\(\\) \\{[\\s\\S]*?\\n    \\}`))[0];
        expect(body('connectedCallback'))
            .toContain("this.addEventListener('touchcancel', this._boundTouchCancel, { passive: true });");
        expect(body('disconnectedCallback'))
            .toContain("this.removeEventListener('touchcancel', this._boundTouchCancel, { passive: true });");
        expect(SOURCE).toContain('this._boundTouchCancel = this._handleTouchCancel.bind(this);');
    });
});

/**
 * A button shrinks and fades under the finger (css/components/press.css). The album-details
 * bubble used to be drawn inside the cover, and shrank and faded with it at every tap: it
 * turned see-through and its top jumped 23px for about 0.15 s (measured in Chromium,
 * 2026-11-10). It hangs beside the cover button now, inside nothing that takes the press.
 */
describe('the cover opens the album details, and only the cover takes the press', () => {
    const render = (open, extra = {}) => {
        const host = document.createElement('div');
        litRender(npShell({ _detailOpenId: open ? 'src_mpd' : null })
            ._renderItem({ ...SEEKABLE, album: 'Kind of Blue', ...extra }), host);
        return host;
    };

    it('makes the cover a button that says whether the details are open', () => {
        const closed = render(false).querySelector('.np-cover-wrap > button.np-cover-btn');
        expect(closed?.getAttribute('aria-label')).toBe('Album details');
        expect(closed?.getAttribute('aria-expanded')).toBe('false');
        expect(render(true).querySelector('.np-cover-btn').getAttribute('aria-expanded')).toBe('true');
    });

    it('hangs the bubble beside the cover button, inside nothing that takes the press', () => {
        const host = render(true);
        const bubble = host.querySelector('.np-detail-popover');
        expect(bubble).not.toBeNull();
        expect(bubble.parentElement.classList.contains('np-cover-wrap')).toBe(true);
        expect(bubble.closest('button, [role="button"]')).toBeNull();
        expect(render(false).querySelector('.np-detail-popover')).toBeNull();
    });

    it('puts no block inside the button when there is no cover to show', () => {
        // A button holds phrasing content: the placeholder is a span its class draws as a block.
        const button = render(false, { cover_token: null }).querySelector('.np-cover-btn');
        expect(button.querySelector('.np-cover--placeholder')?.tagName).toBe('SPAN');
        expect(button.querySelector('div')).toBeNull();
    });
});
