/**
 * @module AgLibraryRoonBrowser
 * @description Generic Roon hierarchy browser. Navigates the Roon browse tree with
 * GET /api/library/roon-browse:
 *   - nothing           → back to the top
 *   - item_key=X        → into X
 *   - level=D, offset=N → the rows from the Nth on of the list D levels deep. That is how the
 *                         list on screen is read on, and how Back shows the one above: Roon
 *                         keeps both open, and asked twice it answers the same
 * Each browser gives a name of its own (`session`), so that two of them — a phone, a
 * tablet — walk each its own way.
 * Action items (Play Now, Queue, etc.) are executed via a dedicated
 * POST /api/library/roon-action call.
 *
 * @element ag-library-roon-browser
 *
 * @attr {string} source-id  - Active source ID (e.g. 'src_mono-sgen')
 * @attr {string} zone-id    - Roon zone ID (required)
 * @attr {boolean} visible   - Whether the browser is on screen: it asks Roon nothing before
 *
 * @fires lib-open-np        - Bubbles. No detail — navigate to Now Playing after play action
 * @fires lib-roon-back      - Bubbles. No detail — user pressed back at root level
 *
 * @dependency css/components/library-browser.css
 */
import { LitElement, html, nothing } from 'lit';
import { apiGet } from '../../api.js';
import { getUserFriendlyError, showToast } from '../../ui-helpers.js';
import { coverUrl, loadWithState } from '../utils-lit.js';
import { playWithFeedback, queueWithFeedback, roonAction } from '../../library-api.js';
import { PagedRowsController, PAGE_SIZE } from '../../core/PagedRowsController.js';
import { ROON_ZONE_NEEDED } from '../library-constants.js';
import { iconChevronRight, iconPlay } from '../../ag-icons.js';
import '../atoms/ag-library-cover.js';
import '../molecules/ag-library-browser-topbar.js';
import '../molecules/ag-library-breadcrumbs.js';

/** What the core answers when Roon has closed the list asked about: it can only be opened again. */
const LIST_CLOSED = 410;

/** A name no other browser bears. */
const newSession = () => Array.from(
    crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

export class AgLibraryRoonBrowser extends LitElement {
    static properties = {
        sourceId:    { type: String, attribute: 'source-id' },
        zoneId:      { type: String, attribute: 'zone-id' },
        visible:     { type: Boolean },
        _stack:      { state: true },  // [{title, menu, zone?}] — the crumbs; none at the root
        _levelTitle: { state: true },
        _loading:    { state: true },
        _error:      { state: true },
        _acting:     { state: true },  // item key currently being executed
    };

    createRenderRoot() { return this; }

    constructor() {
        super();
        this.sourceId    = '';
        this.zoneId      = '';
        this.visible     = false;
        this._stack      = [];
        this._levelTitle = '';
        this._loading    = false;
        this._error      = null;
        this._acting     = null;
        this._session    = newSession();
        /** Whether the tree is still to be read. */
        this._unread     = true;
        /** The rows of the level on screen. */
        this._pages      = new PagedRowsController(this, {
            sentinelId: 'lib-roon-sentinel',
            fetchPage: (offset) => this._ask({ offset: String(offset), level: String(this._stack.length) }),
        });
    }

    /**
     * Map a Roon action item title to the matching fallback glyph name
     * supported by ag-library-cover.
     */
    _fallbackForAction(title) {
        const t = title.toLowerCase();
        if (t.includes('radio')) return 'radio';
        if (t.includes('next') || (t.includes('add') && !t.includes('queue'))) return 'next';
        if (t.includes('queue') || t.includes('add')) return 'queue';
        return 'play';
    }

    /**
     * Read the tree once it is on screen, and again when it is shown after a failure. The
     * page keeps the browser mounted: reading it with the page asked Roon at every start of
     * the app, and took one of the few places the core keeps there, for a list few open.
     *
     * Another zone — it may have been chosen on another screen — leaves the reader where they
     * are: the tree is the same through every zone, a list opened through one goes on through
     * another (a real Roon, 2026-12-27), and each request names the one it is for. Only a tree
     * with nothing on screen is read again.
     *
     * @param {Map<string, unknown>} changed - Lit's changed-properties map.
     * @returns {void}
     */
    updated(changed) {
        if (changed.has('sourceId') || (changed.has('zoneId') && !this._pages.rows.length)) this._unread = true;
        if (!this.visible || !this.zoneId) return;
        if (this._unread || (changed.has('visible') && this._error)) {
            this._unread = false;
            Promise.resolve().then(() => {
                this._applyLevel({}, []);
                this._browseReset();
            });
        } else {
            this._leaveMenuOfAnotherZone();
        }
    }

    /**
     * Go back up from a list of actions opened through another zone than the one chosen since:
     * tapped again, its row opens it through this one. Once only: refused, the list stays.
     *
     * @returns {void}
     */
    _leaveMenuOfAnotherZone() {
        const open = this._stack.at(-1);
        if (!open?.zone || open.zone === this.zoneId || this._loading || this._acting) return;
        open.zone = this.zoneId;
        Promise.resolve().then(() => this._browseBack());
    }

    /**
     * Ask the core for a move, or for more rows of the list open.
     *
     * @param {Record<string, string>} what - The parameters that say which (see the module).
     * @returns {Promise<{title?: string, total?: number, level?: number, items?: object[],
     *   action?: string}>} The level, or the `action` a row came to when it was not a list.
     */
    _ask(what) {
        const params = new URLSearchParams({
            zone_id: this.zoneId, session: this._session, limit: String(PAGE_SIZE), ...what,
        });
        return apiGet(`/library/roon-browse?${params}`);
    }

    /**
     * Go to another level, and list it.
     *
     * Refused, the list on screen stays and a toast says why; where there is none yet, the
     * reason takes its place. A list Roon has closed — it restarted, or many browsers were
     * opened since — is not one to stay on: the tree is opened again, from its top.
     *
     * @param {Record<string, string>} what - The move, as {@link _ask} takes it.
     * @param {Array<{title: string, menu: boolean, zone?: string}>} [crumbs] - The way there.
     *   The core says how deep the level is, and what is beyond it is cut.
     */
    async _move(what, crumbs = this._stack) {
        await loadWithState(this, async (isLatest) => {
            let level;
            try {
                level = await this._ask(what);
            } catch (e) {
                const closed = e.status === LIST_CLOSED;
                if (!isLatest() || !(closed || this._pages.rows.length)) throw e;
                const why = getUserFriendlyError(e);
                if (!closed) {
                    showToast('error', 'Not opened', why);
                    return;
                }
                // An info leaves by itself: the tree is opened again, nothing is left to do.
                showToast('info', 'Not opened', why);
                this._applyLevel({}, []);
                level = await this._ask({});
            }
            // Not a list: a row that ran something, or "No Results". The one open still is.
            if (isLatest() && !level.action) this._applyLevel(level, crumbs);
        });
    }

    /** Apply a browse response to component state. */
    _applyLevel(level, crumbs) {
        this._stack      = crumbs.slice(0, level.level ?? 0);
        this._levelTitle = level.title ?? '';
        this._pages.show(level);
    }

    /** Reset to root level. */
    async _browseReset() {
        if (this.zoneId) await this._move({});
    }

    /**
     * Navigate into an item.
     * @param {{id: string, title: string, subtitle?: string, hint?: string}} item
     */
    async _browseInto(item) {
        // One move at a time: Roon starts each from where the one before it ended.
        if (this._loading || !item.id || item.hint === 'header') return;
        const actions = item.hint === 'action_list';
        await this._move({ item_key: item.id }, [...this._stack, {
            title: item.title,
            menu: actions && !item.subtitle,             // "Play Album", on an album's page
            zone: actions ? this.zoneId : undefined,     // the one these actions are for
        }]);
    }

    /** Go back one level. */
    async _browseBack() {
        if (this._stack.length === 0) {
            this.dispatchEvent(new CustomEvent('lib-roon-back', { bubbles: true }));
            return;
        }
        if (!this._loading) await this._move({ level: String(this._stack.length - 1) });
    }

    /**
     * Execute a Roon action item (Play Now, Queue, etc.)
     *
     * Roon closes the menu of an action it has run, and goes back to the list it was opened
     * from: that list is shown. Left on the menu, the reader had the next tap refused.
     *
     * @param {{id: string, title: string}} item
     */
    async _executeAction(item) {
        if (!this.zoneId || !item.id || this._acting) return;
        this._acting = item.id;
        const adds = ['next', 'queue'].includes(this._fallbackForAction(item.title));
        const crumbs = this._stack;
        let closed = false;
        const run = async () => {
            try {
                const answer = await roonAction(this.zoneId, item.id, this._session, crumbs.length);
                // Unless the reader has gone elsewhere meanwhile: another zone, the top.
                if (answer.list && this._stack === crumbs) this._applyLevel(answer.list, crumbs);
                return answer;
            } catch (e) {
                closed = e.status === LIST_CLOSED;
                throw e;
            }
        };
        try {
            if (adds) {
                // Named after the album or the track these actions are for, not "Play Album".
                await queueWithFeedback(run, this._stack.filter((c) => !c.menu).at(-1)?.title);
            } else if (await playWithFeedback(run) && item.title.toLowerCase().includes('play')) {
                this.dispatchEvent(new CustomEvent('lib-open-np', { bubbles: true }));
            }
            // The menu was closed already: its action was run by a first request whose answer
            // was lost, for one. The list it was opened from may well be there still.
            if (closed && this._stack === crumbs) {
                await this._move({ level: String(Math.max(0, crumbs.length - 1)) });
            }
        } finally {
            this._acting = null;
        }
    }

    /** Handle tap on any item. */
    _onItemTap(item) {
        if (item.hint === 'action') {
            this._executeAction(item);
        } else {
            this._browseInto(item);
        }
    }

    _renderItem(item) {
        const cover    = item.image_key ? coverUrl(`roon:${item.image_key}`) : '';
        const isAct    = item.hint === 'action';
        const isBusy   = this._acting === item.id;
        const opens    = item.hint === 'list' || item.hint === 'action_list';
        const fallback = isAct ? this._fallbackForAction(item.title) : 'list';

        return html`
            <div
                class="lib-browser-row ${isAct ? 'action' : ''} ${isBusy ? 'busy' : ''}"
                @click=${() => !isBusy && this._onItemTap(item)}
            >
                <ag-library-cover
                    cover=${cover}
                    fallback=${fallback}
                    class=${isAct ? 'lib-browser-cv--act' : ''}
                ></ag-library-cover>
                <div class="lib-browser-meta">
                    <span class="lib-browser-t">${item.title}</span>
                    ${item.subtitle ? html`<span class="lib-browser-st">${item.subtitle}</span>` : nothing}
                </div>
                <div class="lib-browser-right">
                    ${isAct
                        ? html`<button class="lib-lr-add" ?disabled=${isBusy}
                                @click=${(e) => { e.stopPropagation(); !isBusy && this._onItemTap(item); }}>
                                ${isBusy
                                    ? html`<span style="font-size: var(--font-size-xxs);font-family:var(--font-mono)">…</span>`
                                    : html`<svg viewBox="0 0 24 24" width="14" height="14"
                                            fill="currentColor" stroke="none">
                                            ${iconPlay}
                                        </svg>`
                                }
                            </button>`
                        : opens
                            ? html`<svg viewBox="0 0 24 24" width="12" height="12"
                                    fill="none" stroke="currentColor" stroke-width="2"
                                    stroke-linecap="round">
                                    ${iconChevronRight}
                                  </svg>`
                            : nothing
                    }
                </div>
            </div>
        `;
    }

    render() {
        const { _loading, _error, _levelTitle } = this;
        const { rows } = this._pages;

        if (!this.zoneId) return html`<div class="lib-empty">${ROON_ZONE_NEEDED}</div>`;
        if (_loading)     return html`<div class="lib-loading">Loading…</div>`;

        return html`
            <ag-library-browser-topbar
                heading=${_levelTitle || 'Browse'}
                @browser-back=${() => this._browseBack()}
                @browser-refresh=${() => this._browseReset()}
            ></ag-library-browser-topbar>
            <ag-library-breadcrumbs
                .stack=${this._stack}
                root-label="Root"
                @breadcrumb-root=${() => this._browseReset()}
            ></ag-library-breadcrumbs>
            ${_error ? html`<div class="lib-empty">Error: ${_error}</div>`
                : rows.length === 0
                    ? html`<div class="lib-empty">No items</div>`
                    : html`${rows.map(item => this._renderItem(item))}${this._pages.end()}`
            }
            <div style="height:12px"></div>
        `;
    }
}

customElements.define('ag-library-roon-browser', AgLibraryRoonBrowser);
