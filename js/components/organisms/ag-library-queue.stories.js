import './ag-library-queue.js';
import { injectLibStyles } from './ag-library-page.js';

/**
 * The organism normally fetches GET /api/library/queue on show; in Storybook
 * (no backend) `_load` is stubbed out and the queue state is set directly, so
 * the stories exercise the real render paths: current track, up-next rows,
 * per-source badges and the source filter bar (mixed queues only), and the
 * padlock of a streaming track on a box without Pro.
 *
 * The play/pause button reads the player state the view follows once shown; here no
 * stream runs, so a story hands the follower a state of its own (`player`), or none —
 * the button then stands greyed, as it does until the box's state is known.
 *
 * Each row of the box's queue carries the handle it moves by; in random order (`shuffle`
 * on the queue, as the core answers it) the handles are greyed. Up next lists what comes
 * after the track playing: the tracks before it are not shown — unless the queue repeats
 * (`repeat`), where they follow, in the order they will play again.
 *
 * With HQPlayer as the output or a network speaker selected, the queue is theirs
 * (`output` on the answer): the list AG sent them, whose tracks play at a tap but neither
 * move nor go — no handle, no removal, no Clear —, and a sentence instead of "Queue is
 * empty" when AG does not know that list.
 */

export default {
    title: 'Organisms/LibraryQueue',
    component: 'ag-library-queue',
    parameters: {
        docs: {
            description: {
                component:
                    'Playback queue view: current track, up-next list with '
                    + 'swipe-to-remove, and — when the queue mixes providers — '
                    + 'per-row source badges plus a display-only source filter.',
            },
        },
    },
};

/** Origins of the streaming services: the core marks their tracks `pro`. */
const STREAMING = ['qobuz', 'tidal', 'highresaudio'];

/** A box whose trial ended: the Starter edition. */
const STARTER = { status: 'starter', pro: false };

/** Build one queue item with the GET /library/queue shape. */
const item = (queueId, position, origin, title, artist, album, duration, extra = {}) => ({
    queue_id: queueId,
    position,
    is_current: false,
    origin,
    title,
    artist,
    album,
    duration,
    cover_token: `demo:${album ? album.toLowerCase().replace(/[^a-z0-9]+/g, '-') : origin}`,
    pro: STREAMING.includes(origin),
    ...extra,
});

const MIXED_ITEMS = [
    item(101, 0, 'qobuz', 'So What', 'Miles Davis', 'Kind of Blue', 545, { is_current: true }),
    item(102, 1, 'qobuz', 'Freddie Freeloader', 'Miles Davis', 'Kind of Blue', 589),
    item(103, 2, 'qobuz', 'Blue in Green', 'Miles Davis', 'Kind of Blue', 327),
    item(104, 3, 'radio', 'FIP', 'Live stream', null, null),
    item(105, 4, 'library', 'Take Five', 'The Dave Brubeck Quartet', 'Time Out', 324),
    item(106, 5, 'library', 'Blue Rondo à la Turk', 'The Dave Brubeck Quartet', 'Time Out', 404),
];

const SINGLE_ITEMS = [
    item(201, 0, 'library', 'So What', 'Miles Davis', 'Kind of Blue', 545, { is_current: true }),
    item(202, 1, 'library', 'Freddie Freeloader', 'Miles Davis', 'Kind of Blue', 589),
    item(203, 2, 'library', 'Blue in Green', 'Miles Davis', 'Kind of Blue', 327),
];

/**
 * The box's player as the player state lists it, in a given state.
 * @param {'Playing'|'Paused'} status - What it does.
 * @returns {object} A player state holding that one entry.
 */
const player = (status) => ({ sources: [{
    source_id: 'src_mpd', control_id: 'src_mpd', protocol: 'mpd', playing: true, playback_status: status,
}] });

/** HQPlayer as the player state lists it, playing. */
const HQPLAYER = { sources: [{
    source_id: 'src_hqplayer', control_id: 'src_hqplayer', protocol: 'hqplayer', playing: true,
    playback_status: 'Playing',
}] };

/** A network speaker as the player state lists it once stopped: an output, no source. */
const SPEAKER_STOPPED = { sources: [], outputs: [{
    id: 'uuid:living-room', type: 'upnp_renderer', name: 'Living room', reachable: true, active: true,
    transport_state: 'STOPPED',
}] };

/**
 * Mount the queue with a fixed state (no backend).
 * @param {Array<object>} items - Queue items (one flagged `is_current`).
 * @param {object} [license] - The box's /license/status; unread when omitted, which
 *   locks nothing.
 * @param {object} [state] - The player state the view would follow; none when omitted.
 * @param {object} [queue] - The rest of the answer: `shuffle`, `repeat`, and for a queue
 *   that plays elsewhere `output`, `output_name`, `known`.
 * @returns {HTMLElement} Wrapped, ready-to-render element.
 */
const mount = (items, license, state, { shuffle = false, repeat = false, ...queue } = {}) => {
    injectLibStyles();
    const el = document.createElement('ag-library-queue');
    el.sourceId = 'src_mpd';
    el._load = async () => {};
    el._queue = { items, shuffle, repeat, ...queue };
    if (license) el._license = license;
    // After the first render: that one tells the follower the view is not shown, and a
    // follower told so drops any state it held.
    if (state) el.updateComplete.then(() => { el._follow.state = state; el.requestUpdate(); });
    const wrap = document.createElement('div');
    wrap.style.cssText =
        'background: var(--bg-primary); color: var(--text-primary); '
        + 'max-width: 430px; min-height: 480px; padding: var(--spacing-md);';
    wrap.appendChild(el);
    return wrap;
};

/** Mixed providers: per-row source badges + the source filter bar. */
export const MixedSources = { render: () => mount(MIXED_ITEMS, undefined, player('Playing')) };

/** Single provider: no badges, no filter — the header already names it. */
export const SingleSource = { render: () => mount(SINGLE_ITEMS, undefined, player('Playing')) };

/** The music paused: the button of the track playing offers Play. */
export const Paused = { render: () => mount(SINGLE_ITEMS, undefined, player('Paused')) };

/** The player's state not known yet: the button stands greyed, in its place. */
export const PlayerStateUnknown = { render: () => mount(SINGLE_ITEMS) };

/** Random order: any track can come next, so all are listed, and the handles are greyed. */
export const Shuffle = { render: () => mount(SINGLE_ITEMS, undefined, player('Playing'), { shuffle: true }) };

/**
 * The second track playing: the first, before it in the queue, has played and is not
 * listed — Up next starts with what plays next.
 */
export const PlayedTracksNotListed = {
    render: () => mount(SINGLE_ITEMS.map((it, i) => ({ ...it, is_current: i === 1 })), undefined, player('Playing')),
};

/**
 * The same queue repeating: the first track plays again once the last has, so Up next
 * goes on with it after the last — the order they will play in.
 */
export const Repeat = {
    render: () => mount(SINGLE_ITEMS.map((it, i) => ({ ...it, is_current: i === 1 })), undefined,
        player('Playing'), { repeat: true }),
};

/**
 * The mixed queue on a box whose trial ended: the streaming tracks wear the Pro tint
 * and the padlock — their relay refuses them there and the player skips them. A tap
 * on a padlock leads to the licence panel; each track can still be removed.
 */
export const AfterTheTrial = { render: () => mount(MIXED_ITEMS, STARTER) };

/**
 * HQPlayer as the output: the list AG sent it. A tap on a track plays it there; no
 * handle, no removal, no Clear.
 */
export const OnHQPlayer = {
    render: () => mount(
        SINGLE_ITEMS.map(i => ({ ...i, queue_id: null, origin: 'qobuz' })),
        undefined, HQPLAYER,
        { output: 'hqplayer', output_name: 'HQPlayer Embedded', known: true },
    ),
};

/** A network speaker stopped from its own remote: its list stays, and Play goes on with it. */
export const OnASpeakerStopped = {
    render: () => mount(
        SINGLE_ITEMS.map(i => ({ ...i, queue_id: null, origin: 'qobuz' })),
        undefined, SPEAKER_STOPPED,
        { output: 'renderer', output_name: 'Living room', known: true },
    ),
};

/** A network speaker whose list AG does not know: restarted, or changed from elsewhere. */
export const OnASpeakerListUnknown = {
    render: () => mount([], undefined, undefined,
        { output: 'renderer', output_name: 'Living room', known: false }),
};
