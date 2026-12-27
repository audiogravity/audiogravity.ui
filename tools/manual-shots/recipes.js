/**
 * @module manual-shots/recipes
 * @description How each figure of the user manual is taken: which tab it starts from, what
 * it frames, and what is staged for it. One recipe per `images/ios-<name>.webp` the
 * manual shows — js/manual-shots.test.js fails when a figure has none.
 *
 * A recipe opens panels through the components' own state (`_setView('outputs')`,
 * `_showInitModal = true`…) rather than by clicking: some panels have no button on a
 * box that is already set up. It never uses `_onSourceSelect`, which POSTs
 * /player/source — taking a picture must not change the active source.
 *
 * Staged, never real: what a figure shows that the box cannot be put into without
 * consequence is set in the page only — a response rewritten on its way in
 * (`page.route`), or a component's state. Nothing is ever written to the core.
 *
 * `needs` says what the lab must provide; `'playback'` marks the figures taken from
 * what plays now, which capture.js leaves out unless asked (README.md, "Figures taken
 * from what plays now").
 */

/**
 * @typedef {object} Clip
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {object} Shot
 * @property {Clip} clip - What the figure frames, in CSS pixels.
 * @property {Clip[]} [blur] - Boxes to hide, in CSS pixels (page coordinates).
 */

/**
 * @typedef {object} Recipe
 * @property {?string} tab - The app's tab (location hash); null for a page of its own.
 * @property {string} [path='/'] - The page to load.
 * @property {'dev'|'lan'|'prod'} [instance='dev'] - Which instance serves it (harness.instanceUrls()).
 * @property {boolean} [session=true] - Whether the admin session is seeded.
 * @property {number} [width=375] - Window width in CSS pixels; the phone on its side is
 *   812 × 375 (SIDEWAYS).
 * @property {number} [height=812] - Window height in CSS pixels: a clip must fit inside it.
 * @property {number} [settle=7000] - Milliseconds to let the page settle after loading.
 * @property {string[]} [needs] - What the lab must provide.
 * @property {(page: import('playwright').Page) => Promise<void>} [stage] - Set before loading (routes).
 * @property {(page: import('playwright').Page) => Promise<Shot>} run - Frame the figure.
 */

import process from 'node:process';
import { PHONE, endBefore, union } from './harness.js';

/** Tells capture.js to leave a recipe out unless --playback is given. */
export const PLAYBACK = 'playback';

/** The phone on its side: a recipe's window, spread into it (`...SIDEWAYS`). */
const SIDEWAYS = Object.freeze({ width: PHONE.height, height: PHONE.width });

/** The library page, for the views opened through its state. */
const LIB = "document.querySelector('ag-library-page')";

/**
 * The speakers the network speaker figures show selected and playing — staged, by the
 * names the dev core knows them by (GET /player/outputs).
 */
const CAST_SPEAKER = process.env.AG_CAST_SPEAKER || 'Salon';
const AIRPLAY_SPEAKER = process.env.AG_AIRPLAY_SPEAKER || 'AD HomePod';

/**
 * The box of a rendered element.
 *
 * @param {import('playwright').Locator} locator - The element.
 * @param {object} [options]
 * @param {boolean} [options.scroll=false] - Scroll it into view first.
 * @returns {Promise<Clip>}
 * @throws {Error} When the element is not rendered.
 */
async function boxOf(locator, { scroll = false } = {}) {
    if (scroll) await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error(`nothing rendered for ${locator}`);
    return box;
}

/**
 * The box of an element a page may or may not show, or null when it shows none.
 *
 * For a row a live card can drop between two readings: boxOf() would wait the page's
 * whole timeout for it and fail the figure, where its absence only means there is
 * nothing to frame around.
 *
 * @param {import('playwright').Locator} locator - The element.
 * @returns {Promise<?Clip>}
 */
async function boxIfShown(locator) {
    if (!(await locator.count())) return null;
    return locator.first().boundingBox({ timeout: 1000 }).catch(() => null);
}

/**
 * The box of the nth element matching a selector.
 *
 * @param {import('playwright').Page} page - The page.
 * @param {string} selector - CSS selector.
 * @param {number} [nth=0] - Which match.
 * @param {object} [options] - As boxOf().
 * @returns {Promise<Clip>}
 */
function box(page, selector, nth = 0, options) {
    return boxOf(page.locator(selector).nth(nth), options);
}

/**
 * The whole window: the figures that show a full phone screen.
 *
 * @param {import('playwright').Page} page - The page.
 * @returns {Clip}
 */
function fullWindow(page) {
    const { width, height } = page.viewportSize();
    return { x: 0, y: 0, width, height };
}

/**
 * Wait until the HQPlayer card shows HQPlayer's volume rather than its dash.
 *
 * The card reads the status once it shows, and HQPlayer Desktop across the LAN
 * takes ~2.5 s to answer (2.57 s on 2026-10-18): taken 0.8 s after the card showed
 * it connected, the figure showed a dash for the volume, and no mode beside the name.
 *
 * @param {import('playwright').Page} page - The Library tab.
 * @returns {Promise<void>}
 */
async function hqplayerVolumeShown(page) {
    await page.waitForFunction(() => {
        const value = document.querySelector('ag-hqplayer-output .lib-hqp-vol-val');
        return value && value.textContent.trim() !== '—';
    }, null, { timeout: 15000 });
}

/**
 * Open the config editor of the profile tile whose text contains `name`.
 *
 * @param {import('playwright').Page} page - The Config tab.
 * @param {string} name - Part of the tile's text, e.g. "Music Player".
 * @returns {Promise<void>}
 */
async function openConfigEditor(page, name) {
    await page.locator('ag-config-card', { hasText: name }).getByRole('button', { name: /edit config/i }).click();
    await page.waitForTimeout(3500);
}

/**
 * The value of a licence-panel row, found by its label ("Device ID", "Order ID").
 *
 * @param {import('playwright').Page} page - The Admin tab.
 * @param {string} label - The row's label.
 * @returns {Promise<Clip>}
 */
function licenceValue(page, label) {
    const row = page.locator('ag-license-status .profile-info-row', {
        has: page.locator('.info-label', { hasText: new RegExp(`^${label}$`) }),
    });
    return boxOf(row.locator('code'));
}

/**
 * Open the fullscreen player.
 *
 * @param {import('playwright').Page} page - A page of the app.
 * @param {string} [source] - A source id; without one, it follows what plays now.
 * @returns {Promise<Shot>}
 */
async function fullscreenPlayer(page, source) {
    await page.evaluate((s) => document.querySelector('ag-now-playing-fullscreen')._openPlayer(s), source);
    await page.waitForTimeout(5000);
    return { clip: fullWindow(page) };
}

/**
 * Wait until a level meter follows the music: the core says its levels are live, then
 * the needles get the time to rise to them (99 % of the way in 300 ms, ag-vu-meter.js).
 *
 * @param {import('playwright').Page} page - A page of the app.
 * @param {string} selector - The meter, an ag-vu-meter.
 * @returns {Promise<void>}
 */
async function meterLive(page, selector) {
    await page.waitForFunction((sel) => document.querySelector(sel)?._status?.state === 'live',
        selector, { timeout: 15000 });
    await page.waitForTimeout(1500);
}

/**
 * A licence in its trial, with the synthetic Device ID of the component's story: this
 * box holds a real licence, and a trial cannot be restored without deleting it.
 */
const TRIAL_LICENCE = Object.freeze({
    status: 'trial',
    days_remaining: 22,
    trial_days_total: 30,
    device_id: `${'abc123def456'.repeat(5)}abcd`,
    issued: null,
    pro: true,
});

/**
 * A box whose trial has ended without a licence, as the core reports it
 * (modules/license/service.py): the Starter Edition, Pro closed. Every padlock the app
 * draws follows from this answer. Same synthetic Device ID as the trial's.
 */
const STARTER_LICENCE = Object.freeze({
    status: 'starter',
    days_remaining: 0,
    trial_days_total: 30,
    device_id: TRIAL_LICENCE.device_id,
    issued: null,
    message: 'Trial expired. Audiogravity is running in Starter Edition.',
    pro: false,
});

/** A key of the right shape that belongs to no one: the figures never show a real one. */
const EXAMPLE_KEY = 'AG-7Q4M-K2XD-9PLW-3HTR';

/** Longer than the stepper bars' colour transition (--transition-normal, 250ms). */
const STEP_TRANSITION_MS = 600;

/**
 * Stage the licence figures: this box reports `licence` — the trial by default, or the
 * Starter Edition — with its synthetic Device ID and, when `check` is given, the licence
 * server's answer to a key check is that — the example key matches no order. The fields
 * are those the core's CheckKeyResponse carries. Neither has a licence for the server to
 * check, and the badge beside it says so: the dev core's own verdict is about the licence
 * it really holds.
 *
 * @param {import('playwright').Page} page - Any tab: every component reads the licence the
 *   tab bar reads.
 * @param {?object} [check] - What /license/check answers, over a valid lifetime licence.
 * @param {object} [licence=TRIAL_LICENCE] - What /license/status answers.
 * @returns {Promise<void>}
 */
async function stageLicence(page, check = null, licence = TRIAL_LICENCE) {
    await page.route(/\/license\/status(\?|$)/, (route) => route.fulfill({ json: licence }));
    await page.route(/\/license\/online-status(\?|$)/, (route) => route.fulfill({
        json: { checked: true, valid: null, status: 'no_license', announcements: [], update: { available: false } },
    }));
    if (!check) return;
    await page.route(/\/license\/check(\?|$)/, (route) => route.fulfill({
        json: { valid: true, key: EXAMPLE_KEY, plan: 'lifetime', expires_at: null, ...check },
    }));
}

/**
 * Stage a Starter box: the licence the core reports once a trial has ended without one.
 *
 * @param {import('playwright').Page} page - Any tab.
 * @returns {Promise<void>}
 */
function stageStarter(page) {
    return stageLicence(page, null, STARTER_LICENCE);
}

/**
 * MPD's DSD switches as the guided setup leaves them on a reader's box: DoP off, the
 * DAC's volume at full during DSD. The lab box sends DoP (its own MPD configuration);
 * the rest of the status is the dev core's, rewritten on its way in.
 *
 * @param {import('playwright').Page} page - The page, before it loads.
 * @returns {Promise<void>}
 */
async function stageDsdDefaults(page) {
    await page.route(/\/audio-stack\/status(\?|$)/, async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        for (const service of json.services || []) {
            if (service.service_id === 'mpd') Object.assign(service, { dop: false, dsd_full_volume: true });
        }
        await route.fulfill({ response, json });
    });
}

/**
 * Stage a network speaker selected and playing: the box's outputs as the dev core lists
 * them, with that speaker the active one — and the box's own output no longer —, and the
 * speaker's status playing at `volume`. Playing there for real would sound in a room of
 * the lab; the figure only needs what the card is told. Every network speaker is given
 * an address of a home network, 192.168.1.20 on: the line under each name prints it, and
 * the lab's own addresses stay out of the published figures.
 *
 * @param {import('playwright').Page} page - The page, before it loads.
 * @param {object} speaker
 * @param {string} speaker.type - Its `type` in GET /player/outputs: `cast_renderer`, `airplay_renderer`.
 * @param {string} speaker.routePrefix - Its card's routes: `/cast-renderer`, `/airplay-renderer`.
 * @param {string} speaker.name - Its name, among the speakers the dev core knows.
 * @param {number} [speaker.volume=40] - The volume its status reports.
 * @param {boolean} [speaker.unpaired=false] - Show the AirPlay speakers that ask for a code
 *     as they are before their first pairing, whatever pairing the dev core holds.
 * @returns {Promise<void>}
 */
async function stageSpeakerPlaying(page, { type, routePrefix, name, volume = 40, unpaired = false }) {
    await page.route(/\/player\/outputs(\?|$)/, async (route) => {
        const response = await route.fetch();
        const outputs = await response.json();
        let next = 20;
        for (const output of outputs) {
            const chosen = output.type === type && output.friendly_name === name;
            output.active = chosen;
            if (chosen) output.reachable = true;
            // A Cast or AirPlay speaker says where it is by its host, a UPnP renderer by
            // the address of its description.
            if (output.host) output.host = `192.168.1.${next++}`;
            if (output.location) {
                const url = new URL(output.location);
                url.hostname = `192.168.1.${next++}`;
                output.location = url.href;
            }
            if (unpaired && output.access === 'pin') output.access_granted = false;
        }
        await route.fulfill({ response, json: outputs });
    });
    await page.route(new RegExp(`${routePrefix}/[^/]+/status(\\?|$)`), (route) => route.fulfill({
        json: { connected: true, reachable: true, transport_state: 'PLAYING', volume, renderer_name: name },
    }));
}

/**
 * Keep the speaker cards of the open view on what is staged for them. The dev core's
 * status stream says no speaker of theirs plays, and one event of it puts a card back as
 * the box is: unsubscribed from it, each card reads its speakers again, through the
 * staged routes.
 *
 * @param {import('playwright').Page} page - The library, the cards shown.
 * @param {string} tag - The cards' element: `ag-cast-renderer-card`, `ag-airplay-renderer-card`.
 * @param {string} name - The staged speaker, which must come out of it selected.
 * @returns {Promise<void>}
 * @throws {Error} When no card shows that speaker selected: the dev core does not know it.
 */
async function speakerCardsStaged(page, tag, name) {
    await page.evaluate(async (t) => {
        for (const card of document.querySelectorAll(`.lib-view.active ${t}`)) {
            card._unsubscribeStatus?.();
            card._unsubscribeStatus = null;
            await card._load();
        }
    }, tag);
    // The card's state rather than its indicator: a speaker row sets the indicator's label
    // as a property, which no attribute selector sees.
    await page.waitForFunction((t) => [...document.querySelectorAll(`.lib-view.active ${t}`)]
        .some((card) => card._activeId && card._status), tag, { timeout: 10000 }).catch(() => {
        throw new Error(`${name} is not among the speakers of ${tag}: name one the dev core knows`);
    });
    await page.waitForTimeout(500);
}

/**
 * HQPlayer Desktop on the network, chosen and used as the output, as the lab's Mac runs
 * it (the figure taken from it on 2026-10-18), and its status: SDM at DSD128, the volume
 * at −6 dB over the range set in HQPlayer. The same payloads as the card's stories.
 */
const HQPLAYER_DESKTOP = Object.freeze({
    host: '10.0.4.200', port: 4321, local: false, web_port: null, no_output: false,
    configured_host: '10.0.4.200', configured_port: 4321,
    available: true, naa_available: true, use_as_output: true,
    active_filter: 'sinc-short', active_mode: 'SDM (DSD)',
    product: 'Signalyst HQPlayer Desktop', engine_version: '5.28.1', major: 5,
    naa_version: '5.1.8-68', pairing_ok: true,
});
const HQPLAYER_DESKTOP_STATUS = Object.freeze({
    available: true, state: 'stopped', active_filter: 'sinc-short', active_shaper: 'ASDM5',
    active_mode: 'SDM (DSD)', active_rate: 5644800,
    volume_db: -6, volume_min_db: -60, volume_max_db: -3, volume_fixed: false,
});

/**
 * HQPlayer Embedded running on the box, the Mac's HQPlayer kept for when it stops — the
 * figure taken from the box the same day —, and its volume at −3 dB over the range of
 * hqplayerd.xml's defaults.
 */
const HQPLAYER_EMBEDDED = Object.freeze({
    ...HQPLAYER_DESKTOP,
    host: '127.0.0.1', local: true, web_port: 8088, naa_available: false,
    product: 'Signalyst HQPlayer Embedded', engine_version: '6.2.6', major: 6,
    naa_version: null, pairing_ok: null,
});
const HQPLAYER_EMBEDDED_STATUS = Object.freeze({ ...HQPLAYER_DESKTOP_STATUS, volume_db: -3, volume_max_db: 0 });

/**
 * Stage an HQPlayer: what GET /hqplayer/connection and /hqplayer/status answer. The lab's
 * Mac answers only when it has started under macOS, and HQPlayer Embedded is not on the
 * dev box; turning "Use as output" on for real would route every play of the box there.
 *
 * @param {import('playwright').Page} page - The page, before it loads.
 * @param {object} connection - The connection, as the core reports it.
 * @param {object} status - HQPlayer's status.
 * @returns {Promise<void>}
 */
async function stageHqplayer(page, connection, status) {
    await page.route(/\/hqplayer\/connection(\?|$)/, (route) => route.fulfill({ json: connection }));
    await page.route(/\/hqplayer\/status(\?|$)/, (route) => route.fulfill({ json: status }));
}

/**
 * Keep the HQPlayer card of the Outputs tab on what is staged: the dev box runs no NAA,
 * and the card takes the box's service events to mark it offline. Unhooked from them, it
 * reads the staged connection again — and its volume, which it reads once it shows.
 *
 * @param {import('playwright').Page} page - The Outputs tab, the card shown.
 * @returns {Promise<void>}
 */
async function hqplayerCardStaged(page) {
    await page.evaluate(async () => {
        const card = document.querySelector('.lib-view.active ag-hqplayer-output');
        window.EventEmitter?.off('service-metrics-sse', card._boundHandleNaaMetrics);
        await card._loadConnection();
    });
    // Its frame, not a word: connected and idle, the card says nothing (a word only when
    // something happens or something blocks).
    await page.locator('.lib-view.active ag-hqplayer-output .lib-hqp-card.connected')
        .waitFor({ timeout: 10000 });
    await hqplayerVolumeShown(page);
    await page.waitForTimeout(500);
}

/**
 * Stage the streaming accounts as a subscriber's read: HIGHRESAUDIO's signed in under an
 * example address — the lab's is a real person's —, and HIGHRESAUDIO's and Tidal's with a
 * subscription — the lab's have none, and their lines would say so, on a figure that only
 * shows where the accounts are. The rest is the dev core's.
 *
 * @param {import('playwright').Page} page - The page, before it loads.
 * @returns {Promise<void>}
 */
async function stageAccounts(page) {
    const rewrite = (pattern, change) => page.route(pattern, async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        await route.fulfill({ response, json: json?.connected ? { ...json, ...change } : json });
    });
    await rewrite(/\/highresaudio\/connection(\?|$)/,
        { username: 'listener@example.com', has_subscription: true });
    await rewrite(/\/tidal\/connection(\?|$)/, { has_subscription: true });
}

/**
 * Stage what the player holds: the dev core's player state, rewritten by `change`, answered
 * both to the snapshot the library reads as it opens and to the stream it follows next —
 * one event, then a stream silent for an hour. Playing for real would sound in a room of
 * the lab, and whatever plays there would show through.
 *
 * The state is read once, by whichever of the two requests comes first: the stream carries
 * its session in its address (`?token=`), the snapshot in its header.
 *
 * @param {import('playwright').Page} page - The page, before it loads.
 * @param {(state: object) => void} change - Rewrites the dev core's state in place.
 * @returns {Promise<void>}
 */
async function stagePlayerState(page, change) {
    let staged = null;
    const read = (route) => staged ??= (async () => {
        const request = route.request();
        const url = new URL(request.url());
        const headers = { ...request.headers(), accept: 'application/json' };
        const token = url.searchParams.get('token');
        if (token) headers.authorization = `Bearer ${token}`;
        url.pathname = url.pathname.replace(/\/player\/state(\/snapshot)?$/, '/player/state/snapshot');
        url.search = '';
        const state = await (await route.fetch({ url: url.toString(), headers })).json();
        change(state);
        return state;
    })();
    /** Answer a request with the staged state, or say why there is none (stagingFailures). */
    const answer = (respond) => async (route) => {
        let state;
        try {
            state = await read(route);
        } catch (err) {
            stagingFailures.set(page, err);
            await route.abort().catch(() => {});
            return;
        }
        await respond(route, state);
    };
    await page.route(/\/player\/state\/snapshot(\?|$)/, answer((route, state) => route.fulfill({ json: state })));
    await page.route(/\/player\/state(\?|$)/, answer((route, state) => route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
        body: `retry: 3600000\nevent: state\ndata: ${JSON.stringify(state)}\n\n`,
    })));
}

/**
 * Qobuz playing on the box's own converter, as the player holds it — the track of the
 * example listening history (exampleHistory). It is what the chain line over Sources and
 * Outputs says, the source Sources shows selected and the output Outputs shows in use.
 * The rest is the dev core's: its sources, its converter's name.
 *
 * @param {object} state - The dev core's player state, rewritten in place.
 * @returns {void}
 */
function qobuzPlayingOnTheBox(state) {
    const outputs = state.outputs ?? [];
    const output = outputs.find((o) => o.type === 'local') ?? outputs[0] ?? null;
    const dac = output?.name || state.output_label || 'DAC';
    Object.assign(state, {
        source_id: 'src_mpd', control_id: 'src_mpd', content_source_id: 'src_qobuz', content_item_id: null,
        source_name: 'Qobuz', origin: 'qobuz', origin_name: null,
        title: 'So What', artist: 'Miles Davis', album: 'Kind of Blue', cover_token: null,
        playback_status: 'Playing', playing: true, elapsed: 62, duration: 562,
        zone_id: null, zone_display_name: null, zone_elsewhere: false, output_id: null,
        format: { format: '24bit', sample_rate: '96kHz', bitrate: null, codec: 'FLAC', dsd_delivery: null },
        output_label: dac,
        signal_path: ['Qobuz', 'MPD', dac].map((label) => ({ label, active: true, link: null })),
        outputs: outputs.map((o) => (o === output
            ? { ...o, active: true, reachable: true, transport_state: 'PLAYING', error: null }
            : { ...o, active: false })),
        active_output_id: output?.id ?? null,
    });
    for (const source of state.sources ?? []) {
        Object.assign(source, source.source_id === 'src_mpd'
            ? { active: true, playing: true, playback_status: 'Playing', origin: 'qobuz',
                content_source_id: 'src_qobuz', title: state.title, artist: state.artist,
                album: state.album, cover_token: null }
            : { active: false, playing: false, playback_status: null });
    }
}

/**
 * Nothing in the player: the queue stopped, no source playing or paused — the chain line
 * greyed, and no source said to play.
 *
 * @param {object} state - The dev core's player state, rewritten in place.
 * @returns {void}
 */
function nothingInThePlayer(state) {
    Object.assign(state, {
        source_id: null, control_id: null, content_source_id: null, content_item_id: null,
        source_name: null, origin: null, origin_name: null,
        title: null, artist: null, album: null, cover_token: null,
        playback_status: null, playing: false, elapsed: null, duration: null,
        zone_id: null, zone_display_name: null, zone_elsewhere: false, output_id: null,
        format: null, signal_path: [],
        outputs: (state.outputs ?? []).map((o) => ({ ...o, transport_state: 'STOPPED' })),
    });
    for (const source of state.sources ?? []) {
        Object.assign(source, { active: false, playing: false, playback_status: null });
    }
}

/**
 * Wait until the chain line of the open view says what is staged.
 *
 * @param {import('playwright').Page} page - The library, the view open.
 * @param {string} word - The state the line must say: `Playing`, `Stopped`…
 * @returns {Promise<void>}
 * @throws {Error} When it never does — with the staging's failure when there was one.
 */
async function chainLineSays(page, word) {
    await page.locator('.lib-view.active ag-chain-line .ag-cl-word', { hasText: word })
        .waitFor({ timeout: 10000 }).catch((err) => {
            const failure = stagingFailures.get(page);
            throw failure ? new Error(`could not stage the player: ${failure.message.split('\n')[0]}`) : err;
        });
}

/**
 * Open the licence window with its LICENSE KEY button, and wait for its Device ID.
 *
 * @param {import('playwright').Page} page - The Admin tab.
 * @returns {Promise<import('playwright').Locator>} The activation steps.
 */
async function openLicenceWindow(page) {
    await page.locator('ag-license-status button', { hasText: 'LICENSE KEY' }).click();
    const activation = page.locator('ag-license-activation');
    await activation.waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelector('ag-license-activation')?._deviceId);
    return activation;
}

/**
 * The tab menu of a phone, Library unfolded into its views.
 *
 * @param {import('playwright').Page} page - The Library tab.
 * @returns {Promise<Shot>}
 */
async function tabMenu(page) {
    await page.evaluate(() => { document.querySelector('ag-tabs')._sidebarHidden = false; });
    await page.waitForTimeout(800);
    // Unfolded by a tap, as a reader would — the column opens on Library folded.
    await page.locator('ag-tabs .tab-btn[data-tab="library"]').click();
    await page.waitForTimeout(800);
    const column = await box(page, 'ag-tabs');
    const views = await box(page, 'ag-tabs ag-lib-tabbar.lib-menu');
    // The pointer left on the entry would keep it under its hover tint. It moves
    // to the empty column under the views, not out of it: leaving the column
    // closes it half a second later (ag-tabs, mouseleave).
    await page.mouse.move(column.x + column.width / 2, views.y + views.height + 60);
    await page.waitForTimeout(400);
    // The column down to the library's views: below them it is empty down to
    // Manual, at its foot.
    return { clip: { x: column.x, y: column.y, width: column.width, height: views.y + views.height + 16 - column.y } };
}

/**
 * Open the library's Sources view.
 *
 * @param {import('playwright').Page} page - The Library tab.
 * @returns {Promise<Clip>} The box of the whole view.
 */
async function sourcesView(page) {
    await page.evaluate(`${LIB}._setView('library')`);
    await page.waitForTimeout(4000);
    return box(page, '.lib-view.active ag-library-sources');
}

/**
 * Open the library's Outputs tab for a source of the given kind.
 *
 * The tab offers what its source can play to — Roon's zones for Roon, the box's connectors,
 * HQPlayer and the network speakers for what plays through the box's queue — and is handed
 * the transport on arrival: with Roon playing in the lab, the box's connectors would not be
 * on it. Set through the page's state, as a pick in Sources would, without that pick's
 * POST /player/source.
 *
 * @param {import('playwright').Page} page - The Library tab.
 * @param {string} [kind='library'] - The `kind` of the source, as the player state lists it.
 * @returns {Promise<Clip>} The box of the whole tab.
 * @throws {Error} When the box lists no source of that kind.
 */
async function outputsView(page, kind = 'library') {
    const found = await page.evaluate(`(() => {
        const l = ${LIB};
        const source = (l._rawSources ?? []).find((s) => s.kind === ${JSON.stringify(kind)});
        if (!source) return false;
        l._outputsSourceId = source.source_id;
        l._setView('outputs');
        return true;
    })()`);
    if (!found) throw new Error(`no ${kind} source on this box`);
    await page.waitForTimeout(4000);
    return box(page, '.lib-view.active ag-library-outputs');
}

/**
 * The licence panel, once its badge is drawn.
 *
 * @param {import('playwright').Page} page - The Admin tab.
 * @returns {Promise<Shot>}
 */
async function licencePanel(page) {
    await page.locator('ag-license-status ag-license-badge').first().waitFor({ timeout: 15000 });
    const panel = await box(page, 'ag-license-status');
    // What follows can start inside the panel's last, fractional pixel: widened to a whole
    // pixel, the figure took a stroke of it (the NEW USER button's border, on Starter).
    const next = await boxIfShown(page.locator('ag-license-status + *'));
    const end = panel.y + panel.height;
    return { clip: { ...panel, height: (next ? Math.min(end, Math.floor(next.y)) : end) - panel.y } };
}

/**
 * An example listening history for the Stats figure: a household's month, summed as the
 * core sums one. The dev box's own history is a few listens, which draw nothing to read;
 * this one is set in the page (`/listening/summary` rewritten), never written to the core.
 *
 * Evenings every day, mornings on weekdays, afternoons at the weekend, late on Friday and
 * Saturday; two days away from home.
 *
 * @param {Date} [now] - Today, for the days of the period.
 * @returns {object} A `ListeningSummary` for the last 30 days.
 */
export function exampleHistory(now = new Date()) {
    // Minutes per hour of the week, on average per week, Monday first.
    const week = Array.from({ length: 7 }, (_, day) => {
        const weekend = day >= 5;
        return Array.from({ length: 24 }, (_, hour) => {
            let minutes = 0;
            if (hour < 2) minutes = day === 4 || day === 5 ? 7 : 0;
            else if (hour >= 7 && hour <= 8) minutes = weekend ? 0 : 6;
            else if (hour >= 10 && hour <= 13) minutes = weekend ? 11 : 1;
            else if (hour >= 14 && hour <= 18) minutes = weekend ? 16 : 0;
            else if (hour >= 19 && hour <= 21) minutes = 19;
            else if (hour >= 22) minutes = day === 4 || day === 5 ? 26 : 10;
            return minutes * 60;
        });
    });
    const perWeekday = week.map(hours => hours.reduce((a, b) => a + b, 0));
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const away = new Set([11, 12]);                 // days back from today
    const swing = [1, 0.8, 1.15, 0.9, 1.05, 1.2, 0.85];
    const buckets = Array.from({ length: 30 }, (_, i) => {
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (29 - i));
        const back = 29 - i;
        const seconds = away.has(back) ? 0 : Math.round(perWeekday[(day.getDay() + 6) % 7] * swing[i % 7]);
        return { start: iso(day), seconds };
    });
    const total = buckets.reduce((s, b) => s + b.seconds, 0);
    const share = (x) => Math.round(x * total);
    const listens = Math.round(total / 265);
    return {
        period: '30d', unit: 'day', recording: true, since: '2025-03-03',
        total_seconds: total, listens, albums: Math.round(listens / 9),
        active_days: buckets.filter(b => b.seconds).length, days: 30, buckets,
        sources: [['Qobuz', 0.41], ['Local Library', 0.29], ['Radio', 0.13], ['HIGHRESAUDIO', 0.09],
                  ['Tidal', 0.05], ['AirPlay', 0.03]].map(([label, s]) => ({ label, seconds: share(s) })),
        outputs: [{ label: 'Heed Abacus', seconds: share(0.78) }, { label: 'Living room', seconds: share(0.22) }],
        quality: [{ key: 'dsd', seconds: share(0.05) }, { key: 'hires', seconds: share(0.44) },
                  { key: 'cd', seconds: share(0.38) }, { key: 'lossy', seconds: share(0.13) }],
        genres: [['Jazz', 0.27], ['Classical', 0.19], ['Electronic', 0.14], ['Rock', 0.12], ['Soul', 0.06],
                 ['Folk', 0.04]].map(([label, s]) => ({ label, seconds: share(s), kind: 'genre' }))
            .concat([{ label: null, seconds: share(0.06), kind: 'other' },
                     { label: null, seconds: share(0.12), kind: 'unknown' }]),
        week_hours: week,
        top_artists: [['Miles Davis', 0.05, 38], ['Nils Frahm', 0.04, 31], ['Anna Calvi', 0.03, 22],
                      ['Bill Evans', 0.03, 19], ['Max Richter', 0.02, 14]]
            .map(([artist, s, plays]) => ({ artist, seconds: share(s), plays })),
        top_albums: [{ album: 'Kind of Blue', artist: 'Miles Davis', seconds: share(0.03), plays: 6 }],
        top_tracks: [{ title: 'So What', artist: 'Miles Davis', album: 'Kind of Blue', seconds: share(0.01), plays: 7 }],
        recent: [
            { started_at: new Date(now.getTime() - 600e3).toISOString(), seconds: 540, title: 'So What',
              artist: 'Miles Davis', album: 'Kind of Blue', live: false, source: 'Qobuz', output: 'Heed Abacus' },
        ],
    };
}

/** Where "Release notes" points in the staged update — not visible in the figure. */
const RELEASE_NOTES_URL = 'https://audiogravity.app/releases';

/**
 * Why a page's staging failed, for its recipe to say so. A response rewritten on its
 * way in fails inside a route handler, where an error reaches nobody: the page would
 * only wait for what never comes, and the recipe fail on an unrelated timeout.
 * @type {WeakMap<import('playwright').Page, Error>}
 */
const stagingFailures = new WeakMap();

/** @type {Record<string, Recipe>} Keyed by figure: `software` is images/ios-software.webp. */
export const RECIPES = {
    software: {
        tab: 'audio-software', height: 2200,
        async run(page) {
            const p = await box(page, 'ag-audio-software-page');
            const third = await box(page, 'ag-package-card', 2);
            return { clip: { x: p.x, y: p.y, width: p.width, height: third.y + third.height + 4 - p.y } };
        },
    },
    guided: {
        tab: 'config', height: 2200,
        stage: stageDsdDefaults,
        async run(page) {
            await openConfigEditor(page, 'Music Player');
            const field = await box(page, '.ag-guided-field');
            const actions = await box(page, '.ag-guided-actions');
            return { clip: union(field, actions) };
        },
    },
    'guided-dsd': {
        tab: 'config', height: 2200,
        stage: stageDsdDefaults,
        async run(page) {
            await openConfigEditor(page, 'Music Player');
            // The DSD heading and its two switches: DoP, and the DAC's volume during DSD.
            return { clip: await boxOf(page.locator('.ag-guided-field', {
                has: page.locator('ag-prov-dsd-volume-switch'),
            }).first()) };
        },
    },
    'network-mount': {
        tab: 'config', height: 2400,
        async run(page) {
            await openConfigEditor(page, 'Music Player');
            await page.locator('.ag-nmf-toggle').click();
            await page.waitForTimeout(2500);
            return { clip: await box(page, '.ag-nmf') };
        },
    },
    provisioning: {
        tab: 'config', height: 2600,
        async run(page) {
            await page.evaluate(() => { document.querySelector('ag-config-page')._showInitModal = true; });
            await page.waitForTimeout(5000);
            return { clip: await box(page, 'ag-audio-stack-provisioning') };
        },
    },
    'tab-menu': {
        // The tab menu of a phone, Library unfolded into its views. Six of them unless
        // the library's source is the radio, which has no albums to browse: four.
        tab: 'library', needs: ['a source other than the radio in the library'],
        run: tabMenu,
    },
    'tab-menu-starter': {
        // The same menu on a Starter box: the Pro tabs behind their padlocks.
        tab: 'library', needs: ['a source other than the radio in the library'],
        stage: stageStarter,
        run: tabMenu,
    },
    outputs: {
        // The tab's chain line, then the box's connectors, each named by the device it
        // feeds, down to the last of them: HQPlayer and the network speakers follow, in the
        // same tab. Staged: Qobuz playing on the box, so the line says so and the connector
        // in use is framed and says PLAYING (qobuzPlayingOnTheBox).
        tab: 'library', height: 1400,
        stage: (page) => stagePlayerState(page, qobuzPlayingOnTheBox),
        async run(page) {
            const tab = await outputsView(page);
            await chainLineSays(page, 'Playing');
            const line = await box(page, '.lib-view.active ag-chain-line');
            const last = await boxOf(page.locator('.lib-view.active ag-library-outputs .lib-out-card').last());
            const next = page.locator('.lib-view.active ag-library-outputs .lib-hqp-section').first();
            const end = endBefore(last, (await next.count()) > 0 ? await boxOf(next) : null, 14);
            const top = union(line, tab);
            return { clip: { ...top, height: end - top.y } };
        },
    },
    'cast-speakers': {
        // The Network speakers section of the Outputs tab down to its Cast card: the UPnP
        // renderers, then the Cast card with the selected speaker — its Disconnect and its
        // volume. The AirPlay card under it has a figure of its own. Staged: a speaker the
        // dev core knows, selected and playing (stageSpeakerPlaying).
        tab: 'library', height: 2600,
        needs: [`the Google Cast speaker ${CAST_SPEAKER} among the speakers the box knows`],
        stage: (page) => stageSpeakerPlaying(page,
            { type: 'cast_renderer', routePrefix: '/cast-renderer', name: CAST_SPEAKER }),
        async run(page) {
            await outputsView(page);
            await speakerCardsStaged(page, 'ag-cast-renderer-card', CAST_SPEAKER);
            // The last section of the tab; the window is tall enough to hold it unscrolled.
            const section = page.locator('.lib-view.active ag-library-outputs .lib-hqp-section').last();
            const top = await boxOf(section);
            const cast = await boxOf(section.locator('ag-cast-renderer-card'));
            // Halfway to the AirPlay card at most: a clip rounded out to whole pixels takes
            // the next box's border when it ends on it.
            const airplay = await boxIfShown(section.locator('ag-airplay-renderer-card'));
            return { clip: { ...top, height: endBefore(cast, airplay, 16) - top.y } };
        },
    },
    'airplay-speakers': {
        // The AirPlay card, at the end of the Network speakers section: the selected
        // speaker with its Disconnect and its volume, the other speakers the box knows —
        // then the line under the section, which leads to Manage, where new ones are
        // searched for. Staged, as 'cast-speakers'; an Apple TV the box is paired with is
        // shown asking for its code, as the text under the figure explains.
        tab: 'library', height: 2600,
        needs: [`the AirPlay speaker ${AIRPLAY_SPEAKER} among the speakers the box knows`],
        stage: (page) => stageSpeakerPlaying(page,
            { type: 'airplay_renderer', routePrefix: '/airplay-renderer', name: AIRPLAY_SPEAKER,
              unpaired: true }),
        async run(page) {
            await outputsView(page);
            await speakerCardsStaged(page, 'ag-airplay-renderer-card', AIRPLAY_SPEAKER);
            const section = page.locator('.lib-view.active ag-library-outputs .lib-hqp-section').last();
            const card = await boxOf(section.locator('ag-airplay-renderer-card'));
            const line = await boxOf(section.locator('.lib-manage-link'));
            const both = union(card, line);
            return { clip: { ...both, height: endBefore(line, null, 8) - both.y } };
        },
    },
    browse: {
        tab: 'library', height: 1400,
        needs: ['a Qobuz account signed in'],
        async run(page) {
            await page.evaluate(`(() => { const l = ${LIB}; l._sourceId = 'src_qobuz'; l._setView('browse'); l._refreshBrowse?.(); })()`);
            await page.waitForTimeout(7000);
            // The source's logo sits in .lib-context, a sibling of the browser.
            const both = union(await box(page, '.lib-view.active .lib-context'),
                await box(page, '.lib-view.active ag-library-browse'));
            return { clip: { ...both, height: Math.min(both.height, 445) } };
        },
    },
    sources: {
        // The tab's chain line, then the selected source, the other sources, the media
        // servers the box knows and, at the bottom, what the box receives. Staged: Qobuz
        // playing on the box (qobuzPlayingOnTheBox) — the source the page then selects.
        tab: 'library', height: 2600,
        needs: ['a Qobuz account signed in'],
        stage: (page) => stagePlayerState(page, qobuzPlayingOnTheBox),
        async run(page) {
            const s = await sourcesView(page);
            await chainLineSays(page, 'Playing');
            const both = union(await box(page, '.lib-view.active ag-chain-line'), s);
            return { clip: { ...both, height: Math.min(both.height, 1100) } };
        },
    },
    'sources-starter': {
        // A Starter box: the library's sources, the Pro ones behind their padlocks, down to
        // the last of them — above the next group. Staged: nothing in the player, and the
        // local library selected — a Pro source cannot be the selected one there.
        tab: 'library', height: 2600,
        async stage(page) {
            await stageStarter(page);
            await stagePlayerState(page, nothingInThePlayer);
        },
        async run(page) {
            await page.evaluate(`${LIB}._sourceId = 'src_mpd'`);
            const s = await sourcesView(page);
            const view = page.locator('.lib-view.active ag-library-sources');
            // Drawn for Starter only once the licence is read: its padlock cards say so.
            await view.locator('ag-pro-lock-card').first().waitFor({ timeout: 15000 });
            // "Other sources" under the selected one; "Sources" when none is selected.
            const group = view.locator('.lib-src-list > .lib-src-lbl', { hasText: /^\s*(Other sources|Sources)\s*$/ });
            const next = group.locator('xpath=following-sibling::*[contains(@class, "lib-src-lbl")][1]');
            const followed = (await next.count()) > 0;
            // The group's last card: the one before the next label, or the last of all.
            const last = followed
                ? next.locator('xpath=preceding-sibling::ag-library-source-card[1]')
                : group.locator('xpath=following-sibling::ag-library-source-card[last()]');
            const end = endBefore(await boxOf(last), followed ? await boxOf(next) : null, 16);
            return { clip: { ...s, height: end - s.y } };
        },
    },
    manage: {
        // Manage, as its button in Sources opens it: its title, the streaming accounts, the
        // media servers and their search. HQPlayer and the network speakers follow, further
        // down the same screen. The accounts are staged (stageAccounts).
        tab: 'library', height: 2600,
        needs: ['Qobuz, Tidal and HIGHRESAUDIO signed in', 'a media server among the known ones'],
        stage: stageAccounts,
        async run(page) {
            await sourcesView(page);
            await page.evaluate(`${LIB}._openManage()`);
            const manage = page.locator('.lib-view.active ag-library-manage');
            // Drawn once the known servers are read; the accounts read theirs meanwhile.
            await manage.locator('ag-upnp-servers-card .lib-upnp-discover').waitFor({ timeout: 15000 });
            await page.waitForTimeout(3000);
            const screen = await boxOf(manage);
            const servers = await boxOf(manage.locator('[data-manage="upnp"]'));
            const next = await boxIfShown(manage.locator('[data-manage="hqplayer"]'));
            return { clip: { ...screen, height: endBefore(servers, next, 16) - screen.y } };
        },
    },
    'media-server': {
        // A media server's albums, each row with its Play and "+", which play it whole.
        // Opened through the page's state: _fetchUpnpServerAndSwitch only reads the known
        // servers, where a source card's tap would POST /player/source.
        tab: 'library', height: 1400,
        needs: ['MinimServer among the known media servers'],
        async run(page) {
            const opened = await page.evaluate(async () => {
                const { apiGet } = await import('/js/api.js');
                const known = await apiGet('/library/upnp-known-servers');
                const server = known.find((s) => /minimserver/i.test(s.manufacturer ?? ''));
                return server
                    ? document.querySelector('ag-library-page')._fetchUpnpServerAndSwitch(server.id)
                    : false;
            });
            if (!opened) throw new Error('no MinimServer among the known media servers');
            const browser = page.locator('.lib-view.active ag-library-upnp-browser');
            await browser.locator('ag-upnp-item').first().waitFor({ timeout: 15000 });
            // The level of every album: MinimServer names it "<count> albums".
            await page.evaluate(() => {
                const el = document.querySelector('ag-library-upnp-browser');
                const albums = el._items.find((item) => /\balbums$/i.test(item.title));
                if (!albums) throw new Error('no "… albums" level at the server\'s root');
                el._browseInto(albums);
            });
            await page.waitForFunction(() => document.querySelector('ag-library-upnp-browser')?._items
                ?.some((item) => item.upnp_class?.startsWith('object.container.album.musicAlbum')),
            null, { timeout: 15000 });
            await page.waitForTimeout(4000);   // the covers
            // The server's name sits in .lib-context, a sibling of the browser. The figure
            // ends on the sixth album's bottom rule, never across a row.
            const both = union(await box(page, '.lib-view.active .lib-context'),
                await box(page, '.lib-view.active ag-library-upnp-browser'));
            const sixth = await box(page, '.lib-view.active ag-upnp-item', 5);
            return { clip: { ...both, height: sixth.y + sixth.height - both.y } };
        },
    },
    radio: {
        tab: 'library', height: 1400,
        async run(page) {
            await page.evaluate(`${LIB}._setView('radio')`);
            await page.waitForTimeout(4000);
            const r = await box(page, '.lib-view.active ag-library-radio');
            return { clip: { ...r, height: Math.min(r.height, 376) } };
        },
    },
    stats: {
        // The listening history, from its header down to the week's hours, with an
        // example month (exampleHistory) and a square tapped to show how one is read.
        tab: 'library', height: 1500,
        async stage(page) {
            await page.route(/\/listening\/summary(\?|$)/, (route) => route.fulfill({ json: exampleHistory() }));
            await page.route(/\/listening\/settings(\?|$)/, (route) =>
                route.fulfill({ json: { recording: true, listens: 4180, since: '2025-03-03' } }));
        },
        async run(page) {
            await page.evaluate(`${LIB}._setView('stats')`);
            const view = page.locator('.lib-view.active ag-library-stats');
            const hours = view.locator('ag-stats-hours');
            await hours.locator('.lib-stats-hours-grid').waitFor({ timeout: 15000 });
            // Saturday from 21:00: the readout above the grid names it.
            await hours.locator('.lib-stats-hours-row').nth(5).locator('button').nth(21).click();
            await page.waitForTimeout(500);
            const top = await boxOf(view.locator('.lib-stats-header'));
            // `has` reads its locator from inside the section: one built from the page
            // would match nothing there.
            const section = await boxOf(view.locator('.lib-stats-section', { has: page.locator('ag-stats-hours') }));
            // 12px of the page around it: the header's words and the grid's last column
            // would otherwise touch the figure's edge.
            const m = 12;
            return { clip: { x: section.x - m, y: top.y - m, width: section.width + 2 * m,
                             height: section.y + section.height - top.y + 2 * m } };
        },
    },
    'hqplayer-output': {
        // The HQPlayer card of the Outputs tab, HQPlayer Desktop used as the output: its
        // mode and rate, Use as output on, its volume, DSP. Staged (stageHqplayer).
        tab: 'library', height: 2600,
        stage: (page) => stageHqplayer(page, HQPLAYER_DESKTOP, HQPLAYER_DESKTOP_STATUS),
        async run(page) {
            await outputsView(page);
            await hqplayerCardStaged(page);
            return { clip: await box(page, '.lib-view.active ag-hqplayer-output') };
        },
    },
    'hqplayer-embedded-card': {
        // The same card while HQPlayer Embedded runs on the box: This box, Use as output on
        // and locked, the HQPlayer chosen before named for when it stops. Staged.
        tab: 'library', height: 2600,
        stage: (page) => stageHqplayer(page, HQPLAYER_EMBEDDED, HQPLAYER_EMBEDDED_STATUS),
        async run(page) {
            await outputsView(page);
            await hqplayerCardStaged(page);
            return { clip: await box(page, '.lib-view.active ag-hqplayer-output') };
        },
    },
    'hqplayer-embedded-install': {
        // The dialog prints the address the page was opened from.
        tab: 'audio-software', height: 812, instance: 'lan',
        async run(page) {
            await page.evaluate(() => {
                // Staged: once a box has set HQPlayer Embedded's web password, the dialog
                // says it is kept. A first install asks for one — what the figure shows.
                const p = document.querySelector('ag-audio-software-page');
                const pkg = p.packages.find((x) => x.id === 'hqplayerd');
                p._installDialogFor = { ...pkg, web_credentials: { ...pkg.web_credentials, already_set: false } };
            });
            await page.locator('ag-package-install-dialog .ag-pid-heading').first().waitFor({ timeout: 90000 });
            await page.waitForTimeout(1500);
            return { clip: await box(page, 'ag-package-install-dialog .modal-dialog') };
        },
    },
    'hqplayer-embedded-output': {
        tab: 'config', height: 1800,
        async run(page) {
            await openConfigEditor(page, 'HQPlayer Embedded');
            const editor = await box(page, 'ag-config-editor');
            const actions = await box(page, '.ag-guided-actions');
            return { clip: { x: editor.x, y: editor.y, width: editor.width, height: actions.y + actions.height - editor.y } };
        },
    },
    'config-editor': {
        tab: 'config', height: 1800,
        async run(page) {
            const p = await box(page, 'ag-config-page');
            const fourth = await box(page, 'ag-config-card', 3);
            return { clip: { x: p.x, y: p.y, width: p.width, height: fourth.y + fourth.height + 6 - p.y } };
        },
    },
    services: {
        tab: 'services', height: 1800,
        // The sparklines start as 30 zeros and gain a point every 10 s or so: minutes pass
        // before they say anything. AG_SERVICES_SETTLE (ms) lengthens the wait.
        settle: Number(process.env.AG_SERVICES_SETTLE) || 7000,
        async run(page) {
            const p = await box(page, 'ag-services-page');
            return { clip: { x: p.x, y: p.y, width: p.width, height: 900 } };
        },
    },
    'network-test': {
        tab: 'performance', height: 2600,
        async run(page) {
            // A real ping test, run from the box (~35 s).
            const test = page.locator('ag-network-test');
            await test.scrollIntoViewIfNeeded();
            await test.getByText(/PING/i).first().click();
            await page.waitForTimeout(500);
            await test.getByRole('button', { name: /^test$/i }).click();
            await page.waitForTimeout(35000);
            return { clip: await box(page, 'ag-network-test') };
        },
    },
    'cpu-cards': {
        tab: 'performance', height: 1400,
        // Each card draws one bar per sample, a sample every 2 to 30 s: minutes pass before
        // the bars say anything. AG_PERFORMANCE_SETTLE (ms) lengthens the wait. The first
        // two cards only: the buttons under the grid come after every core's card.
        settle: Number(process.env.AG_PERFORMANCE_SETTLE) || 7000,
        async run(page) {
            const cards = page.locator('ag-governor-card');
            await cards.first().waitFor({ timeout: 15000 });
            return { clip: union(await boxOf(cards.nth(0)), await boxOf(cards.nth(1))) };
        },
    },
    'latency-test': {
        tab: 'performance', height: 2600,
        // A real test, run on the box with its default settings — one thread, 10 000 loops,
        // about a second at real-time priority 99: not while music plays.
        needs: ['nothing playing'],
        async run(page) {
            const test = page.locator('ag-latency-test');
            await test.scrollIntoViewIfNeeded();
            await test.getByRole('button', { name: /^test$/i }).click();
            await test.locator('.result-chart').waitFor({ timeout: 60000 });
            await page.waitForTimeout(1500);        // the result's figures fade in
            return { clip: await box(page, 'ag-latency-test') };
        },
    },
    'system-info': {
        tab: 'system', height: 1400,
        async run(page) { return { clip: await box(page, 'ag-system-info') }; },
    },
    'system-actions': {
        tab: 'system', height: 1400,
        async run(page) { return { clip: await box(page, 'ag-system-actions', 0, { scroll: true }) }; },
    },
    'user-card': {
        tab: 'admin', height: 1400,
        async run(page) {
            // The card of whoever looks at the page shows them online — once the list of
            // connected users counts this very session, which takes a few seconds.
            const card = page.locator('ag-user-card').first();
            await card.locator('ag-status-indicator').waitFor({ timeout: 20000 }).catch(() => {
                throw new Error('the card never showed its online indicator');
            });
            return { clip: await boxOf(card) };
        },
    },
    settings: {
        tab: 'profiles', settle: 6000,
        async run(page) {
            await page.evaluate(() => { document.querySelector('ag-config-panel').active = true; });
            // The panel is opaque now, but its box ends on a fraction of a pixel and the
            // clip takes the next row: the page below printed a line of its text there.
            await page.evaluate(() => {
                document.querySelectorAll('ag-profiles-page').forEach((el) => { el.style.visibility = 'hidden'; });
            });
            await page.waitForTimeout(1500);
            return { clip: await box(page, 'ag-config-panel .config-modal') };
        },
    },
    license: {
        tab: 'admin', height: 1400,
        async stage(page) {
            await stageLicence(page);
        },
        run: licencePanel,
    },
    'license-starter': {
        // The panel of a Starter box: where every padlock leads.
        tab: 'admin', height: 1400,
        stage: stageStarter,
        run: licencePanel,
    },
    'license-active': {
        tab: 'admin', height: 1400,
        needs: ['an activated licence'],
        async run(page) {
            const shot = await licencePanel(page);
            // The Order ID is the licence key; the Device ID ties it to this box.
            return { ...shot, blur: [await licenceValue(page, 'Device ID'), await licenceValue(page, 'Order ID')] };
        },
    },
    'license-activation': {
        tab: 'admin', height: 1400,
        async stage(page) {
            await stageLicence(page, { status: 'available', activations_remaining: 1 });
        },
        async run(page) {
            const activation = await openLicenceWindow(page);
            await activation.locator('input').first().fill(EXAMPLE_KEY);
            await activation.getByRole('button', { name: /check key/i }).click();
            await activation.getByText('Key validated').waitFor({ timeout: 10000 });
            // The field is filled with the box's own name on the network: the lab's.
            const hostname = activation.getByPlaceholder(/audiogravity-server/);
            await hostname.fill('living-room');
            await hostname.blur();
            await page.waitForTimeout(STEP_TRANSITION_MS);
            return { clip: await boxOf(activation) };
        },
    },
    'license-activated': {
        tab: 'admin', height: 1400,
        async stage(page) {
            await stageLicence(page);
        },
        async run(page) {
            const activation = await openLicenceWindow(page);
            // Set in the component: a real activation would bind a licence to this box.
            await page.evaluate(async (key) => {
                const el = document.querySelector('ag-license-activation');
                el._key = key;
                el._result = { license_key: key, activated_at: '2026-10-06', plan: 'lifetime', version_scope: '1' };
                el._step = 3;
                await el.updateComplete;
            }, EXAMPLE_KEY);
            await page.waitForTimeout(STEP_TRANSITION_MS);
            return { clip: await boxOf(activation) };
        },
    },
    'license-verify': {
        tab: 'admin', height: 1400,
        async stage(page) {
            await stageLicence(page, { status: 'already_activated', activations_remaining: 0 });
        },
        async run(page) {
            await openLicenceWindow(page);
            const verify = page.locator('ag-license-verify');
            await verify.locator('input').first().fill(EXAMPLE_KEY);
            await verify.getByRole('button', { name: /verify/i }).click();
            await verify.locator('.badge', { hasText: 'ACTIVE' }).waitFor({ timeout: 10000 });
            return { clip: await boxOf(verify, { scroll: true }) };
        },
    },
    'update-banner': {
        tab: 'admin', height: 1400,
        async stage(page) {
            // Staged: an update is on offer only when a newer release is out. The banner
            // offers the release the running version leads to (0.9.62-dev → 0.9.62).
            await page.route(/\/license\/online-status(\?|$)/, async (route) => {
                let response;
                try {
                    response = await route.fetch();
                    const body = await response.json();
                    const base = route.request().url().replace(/\/license\/online-status.*$/, '');
                    const status = await page.request.get(`${base}/status`, { headers: route.request().headers() });
                    const { version } = await status.json();
                    body.update = {
                        available: true,
                        latest: version.replace(/-.*$/, ''),
                        mandatory: false,
                        notes_url: body.update?.notes_url || RELEASE_NOTES_URL,
                    };
                    await route.fulfill({ response, json: body });
                } catch (err) {
                    stagingFailures.set(page, err);
                    // Let the page have what the core answered, or ask again unchanged.
                    await (response ? route.fulfill({ response }) : route.continue()).catch(() => {});
                }
            });
        },
        async run(page) {
            // Measured first: a banner with no update to offer still renders, empty — the
            // staging failure is what explains it.
            const shot = await box(page, 'ag-update-banner').then((clip) => ({ clip }), (err) => ({ err }));
            const failure = stagingFailures.get(page);
            if (failure) throw new Error(`could not offer an update in the page: ${failure.message.split('\n')[0]}`);
            if (shot.err) throw shot.err;
            return shot;
        },
    },
    login: {
        tab: null, path: '/login.html', instance: 'prod', session: false, settle: 5000,
        needs: ['a release installed on the box, served over HTTPS'],
        // The installed release, not the dev server: that one stamps "-DEV · LOCALHOST" on
        // the page, and the passkey button needs the secure context only HTTPS gives.
        async run(page) { return { clip: fullWindow(page) }; },
    },

    // ── Taken from what plays now (README.md) — last, so that nothing staged for them
    //    is undone by a later recipe ──
    'nowplaying-bar': {
        tab: 'library', needs: [PLAYBACK, 'a Qobuz track playing'],
        // The element itself has no height: its bar is fixed to the bottom of the window.
        async run(page) { return { clip: await box(page, 'ag-now-playing .now-playing-bar') }; },
    },
    'origin-badge': {
        tab: 'pipeline', needs: [PLAYBACK, 'a radio playing'],
        async run(page) {
            // The card of the stream that names what plays — with several streams on
            // the page, every box below comes from that one card.
            const card = page.locator('.amp-np-card', { has: page.locator('.amp-np-title') }).first();
            const frame = await boxOf(card);
            // The card down to its text, its artist and album lines whole: the badge
            // beside the transport is the subject. A radio whose format is known carries
            // it in a row under the text, and 22 px below the title cut that row in two:
            // the figure stops before it.
            const text = union(
                await boxOf(card.locator('.amp-np-title')),
                await boxIfShown(card.locator('.amp-np-artist')),
                await boxIfShown(card.locator('.amp-np-album')),
            );
            const format = await boxIfShown(card.locator('.amp-format-bar'));
            return { clip: { x: frame.x, y: frame.y, width: frame.width, height: endBefore(text, format, 22) - frame.y } };
        },
    },
    fullscreen: {
        tab: 'library', needs: [PLAYBACK, 'a track playing on the box'],
        run: (page) => fullscreenPlayer(page, 'src_mpd'),
    },
    'vu-meter': {
        tab: 'library', needs: [PLAYBACK, 'a track playing on the box'],
        async run(page) {
            const shot = await fullscreenPlayer(page, 'src_mpd');
            await page.evaluate(() => document.querySelector('ag-now-playing-fullscreen')._setCoverView('meters'));
            await meterLive(page, 'ag-now-playing-fullscreen ag-vu-meter');
            return shot;
        },
    },
    'vu-showcase': {
        // The phone on its side: the dials side by side, as on a tablet.
        tab: 'library', ...SIDEWAYS,
        needs: [PLAYBACK, 'a track playing on the box'],
        async run(page) {
            const shot = await fullscreenPlayer(page, 'src_mpd');
            await page.evaluate(() => document.querySelector('ag-now-playing-fullscreen')._openShowcase());
            await meterLive(page, 'ag-vu-showcase ag-vu-meter');
            return shot;
        },
    },
    'output-busy': {
        tab: 'library',
        needs: [PLAYBACK, 'the DAC held by another player, then Play pressed'],
        async run(page) {
            const shot = await fullscreenPlayer(page, 'src_mpd');
            // The app says it twice: a "Playback blocked" toast, which stays until it is
            // closed (an error's, ui-helpers.js), and the reason under the output. The
            // figure is the reason: the toast closed, as its reader would.
            await page.evaluate(() => document.querySelectorAll('#toastContainer ag-toast-notification')
                .forEach((toast) => toast.hide()));
            // Under the output, below a phone's fold since the cover gained its Cover | VU
            // meter switch: the player scrolled down to it.
            await page.evaluate(() => {
                const scroller = document.querySelector('ag-now-playing-fullscreen .npfs-scroll');
                scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'instant' });
            });
            await page.waitForTimeout(500);
            return shot;
        },
    },
    'cast-renderer': {
        tab: 'library', needs: [PLAYBACK, 'an album cast to a network renderer'],
        // No source named: the player opens on what plays now — the renderer's item.
        run: (page) => fullscreenPlayer(page),
    },
    'queue-mixed': {
        // A short window: with three tracks up next, a full-height phone left the middle
        // of the figure empty. The mini player follows the window's bottom.
        tab: 'library', height: 640,
        needs: [PLAYBACK, 'a queue mixing sources'],
        async run(page) {
            await page.evaluate(`${LIB}._setView('queue')`);
            await page.waitForTimeout(4000);
            const queue = await box(page, '.lib-view.active ag-library-queue');
            const { width, height } = page.viewportSize();
            return { clip: { x: 0, y: queue.y, width, height: height - queue.y } };
        },
    },
    'signal-chain': {
        tab: 'pipeline', needs: [PLAYBACK, 'a track playing on the box'],
        async run(page) { return { clip: fullWindow(page) }; },
    },
    'airplay-pairing': {
        // The window that asks for an Apple TV's code, once the TV shows it: tapping a
        // speaker that asks for a code, when the box holds no pairing with it. The pairing
        // started stays under way after the figure — end it (DELETE …/pairing), or finish it
        // with the code the TV shows.
        tab: 'library', height: 812,
        needs: [PLAYBACK, 'an Apple TV that asks for a code, the box holding no pairing with it'],
        async run(page) {
            await outputsView(page);
            const name = process.env.AG_PAIRING_SPEAKER || 'AD TV';
            await page.locator('.lib-view.active ag-airplay-renderer-card .lib-hqp-card',
                               { hasText: name }).first().click();
            // Shown once the TV has the code on its screen; the core waits 30 s for it.
            await page.locator('ag-modal.ag-apd input').waitFor({ timeout: 45000 });
            await page.waitForTimeout(500);
            return { clip: await boxOf(page.locator('ag-modal.ag-apd .modal-dialog')) };
        },
    },
    'pipeline-network-speaker': {
        // On a phone the Pipeline tab is the list: the speaker's card, then the chain
        // from the box to the speaker over the network.
        tab: 'pipeline', needs: [PLAYBACK, 'an album playing on a Google Cast speaker'],
        async run(page) {
            const list = await box(page, 'ag-mobile-pipeline');
            return { clip: { ...list, height: Math.min(list.height, 620) } };
        },
    },
};

/**
 * Whether a recipe is taken from what plays now.
 *
 * @param {Recipe} recipe - A recipe.
 * @returns {boolean}
 */
export function needsPlayback(recipe) {
    return (recipe.needs || []).includes(PLAYBACK);
}

/**
 * Which recipes a command line asks for.
 *
 * With no name, every figure — less those taken from what plays now, unless
 * `playback` says the lab is set for them. A name the table does not know, or a
 * playback figure named without `playback`, is an error: nothing should be taken
 * from a lab that was not staged for it.
 *
 * @param {Record<string, Recipe>} recipes - The table (RECIPES).
 * @param {string[]} names - Figures named on the command line.
 * @param {object} [options]
 * @param {boolean} [options.playback=false] - --playback was given.
 * @returns {{ run: string[], leftOut: string[], unknown: string[], refused: string[] }}
 *   `run` in table order; `leftOut` are the playback figures skipped when none was named.
 */
export function selectRecipes(recipes, names, { playback = false } = {}) {
    const known = Object.keys(recipes);
    const unknown = names.filter((n) => !known.includes(n));
    if (!names.length) {
        const leftOut = playback ? [] : known.filter((n) => needsPlayback(recipes[n]));
        return { run: known.filter((n) => !leftOut.includes(n)), leftOut, unknown, refused: [] };
    }
    const named = known.filter((n) => names.includes(n));
    const refused = playback ? [] : named.filter((n) => needsPlayback(recipes[n]));
    return { run: unknown.length || refused.length ? [] : named, leftOut: [], unknown, refused };
}
