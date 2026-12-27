/**
 * Unit tests for ag-license-status.js.
 *
 * Two halves, deliberately. The first tests pure functions that MIRROR the
 * component's security-critical logic — cheap, and enough for rules about values.
 * The second renders the component itself, because a mirror is blind to defects
 * that live in the template: an absent price once left "one-time payment of ,"
 * on the panel that asks the customer to buy, and no mirror could have seen it.
 *
 * Covers:
 * 1. _portalUrl validation: javascript: / data: URLs are rejected
 * 2. price display: numeric price formatted correctly, non-numeric rejected
 * 3. the purchase sentence: price is text-interpolated, not raw HTML
 * 4. rendered: the sentence survives a missing price, and states it only once
 * 5. rendered: the trial tile states the day count once, not three times
 * 6. rendered: a portal address that is not http(s) never becomes a link
 * 7. deleting the licence: what the password window says, and what is said afterwards
 * 8. restoring the licence tied to this box: where the button is offered, and what it says
 */
import { describe, it, expect, vi } from 'vitest';
import { render } from 'lit';

// --- Pure logic extracted from ag-license-status.js for isolated testing ---

/** Mirror of the _portalUrl validation added in the security fix. */
function isSafePortalUrl(url) {
    return /^https?:\/\//i.test(url || '');
}

/**
 * Mirror of _formatPrice from ag-license-status.js. It does NOT sanitise: a value
 * parseFloat cannot read comes back verbatim. What makes that safe is Lit, which
 * interpolates it as a text node — proved on the rendered component below, since a
 * mirror can say nothing about escaping.
 */
function formatPrice(price) {
    const amount = parseFloat(price);
    return isNaN(amount) ? price : `€${amount}`;
}

/**
 * Mirror of the Lit template string that used to use unsafeHTML. The price is now
 * interpolated in the purchase sentence only — the acquisition step that repeated it
 * says just "Click Pay with PayPal."
 */
function purchaseSentenceText(priceDisplay) {
    // After the fix this is a Lit template — price is a text node, not raw HTML.
    // We test that the price string is text-interpolated (no HTML parsing).
    return `one-time payment of ${priceDisplay}`;
}

// ---------------------------------------------------------------------------

describe('_portalUrl safety validation', () => {
    it('accepts https:// URLs', () => {
        expect(isSafePortalUrl('https://portal.audiogravity.app')).toBe(true);
    });

    it('accepts http:// URLs', () => {
        expect(isSafePortalUrl('http://10.0.4.254:3000/portal')).toBe(true);
    });

    it('rejects javascript: URLs', () => {
        expect(isSafePortalUrl('javascript:alert(1)')).toBe(false);
    });

    it('rejects data: URLs', () => {
        expect(isSafePortalUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    });

    it('rejects empty string', () => {
        expect(isSafePortalUrl('')).toBe(false);
    });

    it('rejects null / undefined', () => {
        expect(isSafePortalUrl(null)).toBe(false);
        expect(isSafePortalUrl(undefined)).toBe(false);
    });

    it('rejects protocol-relative URLs', () => {
        expect(isSafePortalUrl('//evil.example.com')).toBe(false);
    });
});

describe('_priceDisplay — price formatting', () => {
    it('formats a valid numeric price', () => {
        expect(formatPrice(29.99)).toBe('€29.99');
    });

    it('hands back a non-numeric price verbatim — it does not sanitise', () => {
        // Stated as it is, not as one might wish: the guard against a hostile value
        // is Lit's text interpolation, exercised on the rendered component below.
        expect(formatPrice('not-a-price')).toBe('not-a-price');
        expect(formatPrice('<script>alert(1)</script>')).toBe('<script>alert(1)</script>');
    });

    it('hands back null unchanged', () => {
        expect(formatPrice(null)).toBe(null);
    });
});

describe('the purchase sentence — price as text node', () => {
    it('embeds a valid price string correctly', () => {
        const priceDisplay = formatPrice(29.99);
        const text = purchaseSentenceText(priceDisplay);
        expect(text).toContain('29.99');
    });
});

// ---------------------------------------------------------------------------
// The rendered component. The mirrors above cannot see a defect in the template
// itself, which is where this one lived: the price was interpolated into the
// middle of a sentence, so an absent price left "one-time payment of ,".
// ---------------------------------------------------------------------------

/** Responses the mocked API hands back; each test sets them before rendering. */
const api = vi.hoisted(() => ({
    status: null, config: {}, upload: null,
    // Deleting: the core's answer, the password typed (null: cancelled), what was asked and said.
    remove: null, password: null, question: null, toasts: [],
    // Restoring: the core's answer.
    restore: null,
}));

vi.mock('../../api.js', () => ({
    apiGet: (path) => {
        if (path === '/license/status')         return Promise.resolve(api.status);
        if (path === '/license/public-config')  return Promise.resolve(api.config);
        return Promise.reject(new Error(`unmocked: ${path}`));
    },
    apiCall: (path, options) => (api.remove ? api.remove(path, options) : Promise.reject(new Error('unmocked'))),
    apiPost: (...args) => (api.restore ? api.restore(...args) : Promise.reject(new Error('unmocked'))),
    apiUpload: (path, file) => (api.upload ? api.upload(path, file) : Promise.reject(new Error('unmocked'))),
}));

vi.mock('../../ui-helpers.js', () => ({
    showPasswordConfirm: (title, message) => {
        api.question = message;
        return Promise.resolve(api.password);
    },
    showToast: (...args) => { api.toasts.push(args); },
    copyToClipboard: () => {},
    getUserFriendlyError: (err) => String(err?.message ?? err),
}));

await import('./ag-license-status.js');

/**
 * Render the panel and return its full text.
 * @param {Object|undefined} config Public config the licence server would return.
 * @param {Object} [status] Licence status the core would report; a running trial by default.
 */
async function panelText(config, status) {
    api.status = status
        ?? { status: 'trial', days_remaining: 2, trial_days_total: 45, device_id: 'abc' };
    api.config = config;
    const el = document.createElement('ag-license-status');
    document.body.appendChild(el);
    // connectedCallback awaits its fetches before the first render settles.
    await new Promise(r => setTimeout(r, 0));
    await el.updateComplete;
    const text = el.textContent.replace(/\s+/g, ' ');
    el.remove();
    return text;
}

describe('the purchase sentence when the licence server gives no price', () => {
    it('keeps a whole sentence — no dangling comma', async () => {
        const text = await panelText({});
        expect(text).toContain('Lifetime license — one-time payment, no subscription.');
        expect(text).not.toContain('payment of ,');
    });

    it('states the price when there is one', async () => {
        const text = await panelText({ license_price: '29' });
        expect(text).toContain('one-time payment of €29, no subscription.');
    });

    it('states the price once, not again in the steps', async () => {
        const text = await panelText({ license_price: '29', paypal_url: 'https://paypal.me/x' });
        expect(text).toContain('Click Pay with PayPal.');
        // split, not match(/g): match returns null on no match, so the assertion that
        // was meant to report "0 instead of 1" would die on null.length instead.
        expect(text.split('€29').length - 1).toBe(1);
    });

    it('renders a hostile price as inert text', async () => {
        // _formatPrice returns a non-numeric price verbatim, so the only thing standing
        // between /license/public-config and the DOM is Lit's text interpolation.
        const el = document.createElement('ag-license-status');
        api.status = { status: 'trial', days_remaining: 2, trial_days_total: 45, device_id: 'abc' };
        api.config = { license_price: '<img src=x onerror=alert(1)>' };
        document.body.appendChild(el);
        await new Promise(r => setTimeout(r, 0));
        await el.updateComplete;
        expect(el.querySelector('img')).toBe(null);
        expect(el.textContent).toContain('<img src=x onerror=alert(1)>');   // text, not markup
        el.remove();
    });

    it('states the price in the steps once the trial has ended', async () => {
        // The starter wording is about the trial ending and carries no figure, so the
        // steps must — otherwise the whole panel asks for a purchase without a price.
        const text = await panelText(
            { license_price: '29', paypal_url: 'https://paypal.me/x' },
            { status: 'starter', days_remaining: 0, trial_days_total: 30, device_id: 'abc',
              message: 'Trial expired.' },
        );
        expect(text).toContain('Click Pay with PayPal — one-time payment of €29.');
    });
});

/**
 * On a Starter box the sentence over the purchase steps read "Purchase a lifetime license
 * to continue." — as if the box stopped with the trial, when it carries on in the Starter
 * Edition, for free (2026-10-15).
 */
describe('the purchase sentence on a Starter box', () => {
    it('says a licence brings the Pro features back, not that the box stops', async () => {
        const text = await panelText({}, {
            status: 'starter', days_remaining: 0, trial_days_total: 30, device_id: 'abc',
            message: 'Trial expired. Audiogravity is running in Starter Edition.',
        });
        expect(text).toContain('Your trial has ended. A lifetime license brings the Pro features back.');
        expect(text).not.toContain('to continue');
    });
});

/**
 * The header carried an EDITIONS & LICENSE button that opened a hand-kept copy of the
 * editions and of the EULA. The editions are in the manual (01-introduction.md,
 * "Editions"), and the EULA is linked from the sign-in page and the footer; the user
 * chose to drop the button (2026-10-06).
 */
describe('the panel\'s header', () => {
    /**
     * Render the panel and return the labels of the buttons in its header.
     * @param {Object} status Licence status the core would report.
     */
    async function headerButtons(status) {
        api.status = status;
        api.config = {};
        const el = document.createElement('ag-license-status');
        document.body.appendChild(el);
        await new Promise(r => setTimeout(r, 0));
        await el.updateComplete;
        const labels = [...el.querySelectorAll('.tab-title-container button')]
            .map(b => b.textContent.trim());
        el.remove();
        return labels;
    }

    it.each([
        ['a running trial', { status: 'trial', days_remaining: 2, trial_days_total: 30, device_id: 'abc' }],
        ['Starter', { status: 'starter', days_remaining: 0, trial_days_total: 30, device_id: 'abc' }],
        ['a lifetime licence', { status: 'lifetime', device_id: 'abc' }],
    ])('offers the licence key alone on %s', async (_, status) => {
        expect(await headerButtons(status)).toEqual(['LICENSE KEY']);
    });
});

/**
 * Deleting the licence was the only red one among the buttons that delete; the user
 * chose orange for all of them (2026-10-05). Both states that offer it are checked:
 * the button is written twice in the template.
 */
describe('the button that deletes the licence', () => {
    /**
     * Render the panel and return the class lists of its "Delete license" buttons.
     * @param {Object} status Licence status the core would report.
     */
    async function deleteButtonClasses(status) {
        api.status = status;
        api.config = {};
        const el = document.createElement('ag-license-status');
        document.body.appendChild(el);
        await new Promise(r => setTimeout(r, 0));
        await el.updateComplete;
        const classes = [...el.querySelectorAll('button')]
            .filter(b => b.textContent.includes('Delete license'))
            .map(b => b.className);
        el.remove();
        return classes;
    }

    it('is orange on a lifetime licence', async () => {
        expect(await deleteButtonClasses({ status: 'lifetime', device_id: 'abc' }))
            .toEqual(['btn-action warning compact']);
    });

    it('is orange on a licence that has ended', async () => {
        expect(await deleteButtonClasses({ status: 'expired', device_id: 'abc', expires_at: '2026-01-01' }))
            .toEqual(['btn-action warning compact']);
    });
});

/**
 * The window that asks for the password says where deleting leaves its reader: the key stays
 * tied to this box, and the trial may still be running.
 */
describe('deleting the licence', () => {
    /**
     * Delete the licence as the button does.
     * @param {Object} before Licence status the panel shows.
     * @param {Object} [options]
     * @param {Object} [options.after] Licence status the core answers with.
     * @param {string|null} [options.password] What is typed; null when the window is cancelled.
     * @param {string} [options.contactEmail] Support address the licence server gave.
     * @returns {Promise<{question: string, toast: Array|undefined, request: Function}>}
     */
    async function deleteLicence(before, { after, password = 'secret', contactEmail = '' } = {}) {
        api.password = password;
        api.toasts = [];
        api.remove = vi.fn(() => Promise.resolve(after));
        const request = api.remove;
        try {
            const el = document.createElement('ag-license-status');
            el._status = before;
            el._contactEmail = contactEmail;
            await el._handleDeleteLicense();
        } finally {
            api.remove = null;
        }
        const box = document.createElement('div');
        render(api.question, box);
        return { question: box.textContent.replace(/\s+/g, ' ').trim(), toast: api.toasts[0], request };
    }

    const lifetime = { status: 'lifetime', device_id: 'abc', order_id: 'AG-1234-5678-9ABC-DEF0' };

    it('names the key tied to this box, then the ways back and who moves it', async () => {
        const { question } = await deleteLicence(lifetime, {
            after: { status: 'starter' }, contactEmail: 'support@example.com' });
        // The key itself: not every key came in a purchase email one could look it up in.
        // "unless": it brings nothing back here once support moved it to another machine.
        expect(question).toContain('Your key AG-1234-5678-9ABC-DEF0 stays tied to this box '
            + 'unless support has moved or revoked it.');
        expect(question).toContain(
            'To bring Pro back, click Restore license on this page or enter the key again.');
        expect(question).toContain('To use it on another machine, write to support@example.com.');
    });

    it('keeps a whole sentence for a licence the core gives no order id for', async () => {
        const { question } = await deleteLicence(
            { ...lifetime, order_id: null }, { after: { status: 'starter' } });
        expect(question).toContain('Your key stays tied to this box unless');
    });

    it('names support without an address when the licence server gave none', async () => {
        const { question } = await deleteLicence(lifetime, { after: { status: 'starter' } });
        expect(question).toContain('write to support.');
    });

    it('does not promise that an ended licence comes back', async () => {
        const { question } = await deleteLicence(
            { ...lifetime, status: 'expired', expires_at: '2026-01-01' },
            { after: { status: 'starter' } });
        expect(question).not.toContain('bring Pro back');
        expect(question).toContain('You need its Order ID AG-1234-5678-9ABC-DEF0 to renew it.');
    });

    it.each([
        ['trial', 'Your trial is running again.'],
        ['starter', 'Audiogravity now runs in Starter Edition.'],
    ])('says what the box became: %s', async (status, message) => {
        const { question, toast } = await deleteLicence(lifetime, { after: { status } });
        expect(question).toContain('back to your trial if it is still running, or to the Starter Edition');
        expect(toast).toEqual(['success', 'License removed', message]);
    });

    it('asks nothing of the core when the window is cancelled', async () => {
        const { request, toast } = await deleteLicence(lifetime, { password: null });
        expect(request).not.toHaveBeenCalled();
        expect(toast).toBeUndefined();
    });
});

/**
 * The trial tile used to say the same number three times — the badge, a sentence
 * relayed from the core, and the bar's caption — and the sentence was built from a
 * template, so it read "27 day(s) remaining".
 */
describe('the trial tile says the day count once', () => {
    const trial = { status: 'trial', days_remaining: 27, trial_days_total: 30, device_id: 'abc',
                    message: 'Trial license: 27 day(s) remaining.' };

    it('keeps the badge and the bar caption, drops the relayed sentence', async () => {
        const text = await panelText({}, trial);
        expect(text).toContain('27 of 30 trial days left');
        expect(text).not.toContain('Trial license: 27 day(s) remaining.');
        expect(text).not.toContain('day(s)');
    });

    it('still relays the message for a state the tile does not otherwise explain', async () => {
        const text = await panelText({}, {
            status: 'starter', days_remaining: 0, trial_days_total: 30, device_id: 'abc',
            message: 'Trial expired. Audiogravity is running in Starter Edition.',
        });
        expect(text).toContain('Trial expired. Audiogravity is running in Starter Edition.');
    });
});

/**
 * The portal address comes from the licence server and becomes the href of the panel's
 * portal links. An attribute binding does not stop a javascript: URL from running on
 * click, so the component keeps the address only when it is http(s).
 */
describe('the portal link', () => {
    /**
     * Render the panel and return the addresses of its links.
     * @param {string} portalUrl Portal address the licence server would return.
     */
    async function linkTargets(portalUrl) {
        api.status = { status: 'trial', days_remaining: 2, trial_days_total: 30, device_id: 'abc' };
        api.config = { portal_url: portalUrl };
        const el = document.createElement('ag-license-status');
        document.body.appendChild(el);
        await new Promise(r => setTimeout(r, 0));
        await el.updateComplete;
        const hrefs = [...el.querySelectorAll('a[href]')].map(a => a.getAttribute('href'));
        el.remove();
        return hrefs;
    }

    it('is offered for an https address', async () => {
        expect(await linkTargets('https://lic.example/portal')).toContain('https://lic.example/portal');
    });

    it('is dropped for a javascript: address', async () => {
        const hrefs = await linkTargets('javascript:alert(1)');
        expect(hrefs.some(h => /^javascript:/i.test(h))).toBe(false);
    });
});

describe('importing a licence file', () => {
    it('tells the app the licence changed, so the padlocks follow without a reload', async () => {
        api.upload = () => Promise.resolve({ status: 'lifetime', pro: true, expires_at: null });
        const heard = vi.fn();
        window.addEventListener('ag:license-changed', heard);
        try {
            const el = document.createElement('ag-license-status');
            await el._handleFileSelected({ target: { files: [new Blob(['{}'])], value: 'x.lic' } });
            expect(heard).toHaveBeenCalledOnce();
        } finally {
            window.removeEventListener('ag:license-changed', heard);
            api.upload = null;
        }
    });

    it('says nothing when the file is refused', async () => {
        api.upload = () => Promise.reject(new Error('Invalid license'));
        const heard = vi.fn();
        window.addEventListener('ag:license-changed', heard);
        try {
            const el = document.createElement('ag-license-status');
            await el._handleFileSelected({ target: { files: [new Blob(['{}'])], value: 'x.lic' } });
            expect(heard).not.toHaveBeenCalled();
        } finally {
            window.removeEventListener('ag:license-changed', heard);
            api.upload = null;
        }
    });
});

/**
 * The way back to a licence deleted on this box, with neither its key nor its file: the
 * licence server knows it by the Device ID.
 */
describe('restoring the licence tied to this box', () => {
    const trial = { status: 'trial', days_remaining: 2, trial_days_total: 30, device_id: 'abc' };
    const starter = { status: 'starter', days_remaining: 0, trial_days_total: 30, device_id: 'abc' };

    /** Let the component's pending requests land, then its render. */
    async function settle(el) {
        await new Promise(r => setTimeout(r, 0));
        await el.updateComplete;
    }

    /**
     * Mount the panel on a licence status; the caller removes it.
     * @param {Object} status Licence status the core would report.
     * @returns {Promise<HTMLElement>}
     */
    async function mountPanel(status) {
        api.status = status;
        api.config = {};
        const el = document.createElement('ag-license-status');
        document.body.appendChild(el);
        await settle(el);
        return el;
    }

    /** The button, whichever of its two labels it wears. */
    const restoreButton = (el) => [...el.querySelectorAll('button')]
        .find(b => /Restore license|Restoring…/.test(b.textContent));

    /**
     * Click the button on a Starter box, and collect what is said and announced.
     * @param {Function} answer Stands for the core's route.
     * @returns {Promise<{el: HTMLElement, toasts: Array, heard: Function}>}
     */
    async function restoreWith(answer) {
        const heard = vi.fn();
        const el = await mountPanel(starter);
        api.toasts = [];
        api.restore = vi.fn(answer);
        window.addEventListener('ag:license-changed', heard);
        try {
            restoreButton(el).click();
            await settle(el);
        } finally {
            window.removeEventListener('ag:license-changed', heard);
            el.remove();
        }
        return { el, toasts: api.toasts, heard };
    }

    /** An error as the app's API client throws it: the core's sentence apart, under `detail`. */
    const refusal = (status, detail) =>
        Object.assign(new Error(`HTTP ${status}: ${detail}`), { status, detail });

    it.each([
        ['a running trial', trial],
        ['Starter', starter],
        ['a trial file that was altered', { status: 'tampered', device_id: 'abc' }],
    ])('is offered on %s', async (_, status) => {
        const el = await mountPanel(status);
        expect(restoreButton(el)).toBeDefined();
        el.remove();
    });

    it.each(['lifetime', 'expired', 'version_expired'])('is not offered over a licence: %s', async (status) => {
        const el = await mountPanel({ status, device_id: 'abc', expires_at: '2026-01-01' });
        expect(restoreButton(el)).toBeUndefined();
        el.remove();
    });

    it('asks the core, shows the licence that came back and tells the app', async () => {
        const licence = { status: 'lifetime', device_id: 'abc', order_id: 'AG-1234-5678-9ABC-DEF0' };
        const { el, toasts, heard } = await restoreWith(() => {
            api.status = licence;   // what the panel reads again once told the licence changed
            return Promise.resolve(licence);
        });
        expect(api.restore.mock.calls).toEqual([['/license/restore']]);
        expect(toasts).toEqual([['success', 'License restored', 'Your lifetime license is now active.']]);
        expect(heard).toHaveBeenCalledOnce();
        expect(el.textContent).toContain('AG-1234-5678-9ABC-DEF0');
        expect(restoreButton(el)).toBeUndefined();
    });

    it('says until when a licence with a term runs', async () => {
        const { toasts } = await restoreWith(() => Promise.resolve(
            { status: 'lifetime', device_id: 'abc', expires_at: '2027-05-01' }));
        expect(toasts[0][2]).toMatch(/^Your license is active until .*2027.*\.$/);
    });

    it.each([
        [404, 'No license is tied to this box. If you have a license key, enter it with LICENSE KEY.'],
        [403, 'This license ended on 2026-05-01. Please renew it, or contact support.'],
        [503, 'License server unreachable.'],
    ])('shows the core\'s own words for a refusal: %i', async (status, detail) => {
        const { el, toasts, heard } = await restoreWith(() => Promise.reject(refusal(status, detail)));
        expect(toasts).toEqual([['error', 'License not restored', detail]]);
        expect(heard).not.toHaveBeenCalled();
        expect(restoreButton(el).disabled).toBe(false);
    });

    it('uses the app\'s own line when nothing answered', async () => {
        const { toasts } = await restoreWith(() => Promise.reject(new Error('the app\'s own line')));
        expect(toasts).toEqual([['error', 'License not restored', 'the app\'s own line']]);
    });

    it('cannot be clicked twice while the answer is on its way', async () => {
        let answer;
        api.restore = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
        const el = await mountPanel(starter);
        restoreButton(el).click();
        await settle(el);
        expect(restoreButton(el).disabled).toBe(true);
        expect(restoreButton(el).textContent).toContain('Restoring…');
        restoreButton(el).click();
        expect(api.restore).toHaveBeenCalledOnce();
        answer({ status: 'starter', device_id: 'abc' });
        await settle(el);
        expect(restoreButton(el).disabled).toBe(false);
        el.remove();
        api.restore = null;
    });
});
