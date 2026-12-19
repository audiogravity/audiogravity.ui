/**
 * @module ManageLink
 * @description The way from a choice screen of the library to its Manage screen.
 *
 * The Sources and Outputs tabs only choose: what to listen to, and where it plays. What
 * is set once and seldom touched again — the streaming accounts, the media servers,
 * which HQPlayer, the network speakers the box knows — is done in Manage
 * (ag-library-manage), reached from the top bar of either tab. Where a choice screen has
 * nothing to offer until something is set there — no HQPlayer chosen, a service not
 * signed in, no speaker known yet — it says where, and a tap opens Manage on that
 * section.
 *
 * Template and event helpers rather than a component, as network-speaker-rows.js: the
 * screens that use them keep their own state, and the request bubbles from where it
 * starts to the page (ag-library-page), which opens Manage.
 *
 * @dependency css/components/library-manage.css (.lib-manage-link)
 */

import { html } from 'lit';
import { iconSettings } from '../../ag-icons.js';

/** The event that asks the page to open Manage. Bubbles; detail: { section }. */
export const MANAGE_EVENT = 'lib-manage';

/**
 * Ask the page to open Manage, on a section.
 *
 * @param {EventTarget} from - Where the request starts: it bubbles up to the page.
 * @param {string} [section] - The section to bring under the top bar — its `data-manage`
 *   key in ag-library-manage (`src_qobuz`, `upnp`, `hqplayer`, `speakers`…) — or '' for
 *   the top of the screen.
 * @returns {void}
 */
export function openManage(from, section = '') {
    from.dispatchEvent(new CustomEvent(MANAGE_EVENT, { bubbles: true, detail: { section } }));
}

/**
 * A line that leads to Manage: what is missing here, then where it is done.
 *
 * @param {{lead: string, section: string}} link - `lead`: the words before "⚙ Manage";
 *   `section`: the section Manage opens on (see openManage).
 * @returns {import('lit').TemplateResult}
 */
export function manageLink({ lead, section }) {
    return html`
        <button class="lib-manage-link plain-btn" @click=${(e) => openManage(e.currentTarget, section)}>
            ${lead}
            <span class="lib-manage-link-go">
                <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
                     stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                     aria-hidden="true">${iconSettings}</svg>Manage
            </span>
        </button>
    `;
}
