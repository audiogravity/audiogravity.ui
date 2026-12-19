import './ag-library-manage.js';
import { injectLibStyles } from './ag-library-page.js';

/**
 * The organism reads the box's licence, as the library's other views do: in Storybook
 * (no backend) it is set directly. The cards it mounts read their own routes, which
 * answer nothing here — each shows what it shows when the core does not answer.
 */

export default {
    title: 'Organisms/LibraryManage',
    component: 'ag-library-manage',
    parameters: {
        docs: {
            description: {
                component:
                    'The library\'s Manage screen, opened from the top bar of Sources and '
                    + 'Outputs: what is set once — the streaming accounts, the UPnP servers, '
                    + 'which HQPlayer, the network speakers the box knows — so that those '
                    + 'two tabs only choose. On a Starter box the Pro sections show their '
                    + 'padlock.',
            },
        },
    },
};

/** A box with Pro, as GET /license/status answers it. */
const PRO = { status: 'lifetime', pro: true };

/** A Starter box. */
const STARTER = { status: 'starter', pro: false };

/**
 * Mount the Manage screen with a fixed licence (no backend).
 * @param {object|null} license - The box's /license/status; null while it is not read.
 * @returns {HTMLElement} Wrapped, ready-to-render element.
 */
const mount = (license) => {
    injectLibStyles();
    const el = document.createElement('ag-library-manage');
    el._license = license;
    el.visible = true;   // on screen, as the page shows it once opened
    el.addEventListener('lib-manage-back', () => console.log('lib-manage-back'));
    const wrap = document.createElement('div');
    wrap.style.cssText =
        'background: var(--bg-primary); color: var(--text-primary); '
        + 'max-width: 430px; padding: var(--spacing-md);';
    wrap.appendChild(el);
    return wrap;
};

/** A box with Pro: every section, each card reading its own state. */
export const Default = { render: () => mount(PRO) };

/** A Starter box: the accounts, the media servers and HQPlayer behind their padlock. */
export const Starter = { render: () => mount(STARTER) };

/**
 * The licence not read yet: the network speakers alone, the Pro sections waiting rather
 * than showing a padlock a box with Pro would see flash.
 */
export const LicenceUnknown = { render: () => mount(null) };
