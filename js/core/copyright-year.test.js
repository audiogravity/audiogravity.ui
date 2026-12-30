/**
 * The year of the copyright line, under the app and under the sign-in page: written by hand in
 * both, it would have said 2026 for ever. Both are run for real here, as a new year begins, and
 * no source of the app writes a year in figures beside a copyright sign.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Partial: common.js calls initAuth as it loads, so the real module must stay.
vi.mock(import('../auth.js'), async (importOriginal) => ({
    ...(await importOriginal()),
    // common.js gates its own module load on this and throws otherwise.
    requireAuth: () => true,
}));

import { appSources, readStylesheet, withoutComments } from '../test-utils.js';
import { copyrightYear } from './copyright-year.js';

/** The line a link to the licence closes, as it reads on the screen. */
function creditIn(root) {
    return root.querySelector('a[href$="/legal/eula"]').parentElement.textContent.replace(/\s+/g, ' ').trim();
}

describe('copyrightYear', () => {
    it('turns at midnight on 1 January, by the clock of the device', () => {
        // Local dates: read in UTC, one of the two would be wrong east of Greenwich, the
        // other west of it.
        expect(copyrightYear(new Date(2026, 11, 31, 23, 59, 59))).toBe(2026);
        expect(copyrightYear(new Date(2027, 0, 1))).toBe(2027);
        expect(copyrightYear(new Date(2031, 5, 15))).toBe(2031);
    });

    it('never goes back before 2026, on a device whose clock did', () => {
        expect(copyrightYear(new Date(1970, 0, 2))).toBe(2026);
    });
});

describe('the copyright line, as 2027 begins', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1) });
        // jsdom has no matchMedia.
        vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
        vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));   // a box yet to answer
    });

    afterEach(() => {
        document.body.innerHTML = '';
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('says 2027 under the app', async () => {
        await import('../components/organisms/ag-footer.js');
        const footer = document.createElement('ag-footer');
        document.body.appendChild(footer);
        await footer.updateComplete;
        expect(creditIn(footer)).toBe('Audiogravity © 2027 — Proprietary License');
    });

    it('says 2027 under the sign-in page', async () => {
        document.body.innerHTML = new DOMParser()
            .parseFromString(readStylesheet('login.html'), 'text/html').body.innerHTML;
        await import('../login.js');   // the page's own script: it runs as it loads
        expect(creditIn(document.getElementById('versionInfo'))).toBe('Audiogravity © 2027 — Proprietary License');
    });
});

it('no source of the app writes a year by hand beside a copyright sign', () => {
    const byHand = appSources().filter((file) => /(?:©|&copy;|&#169;|\\u00a9)\s*\d{4}/i.test(withoutComments(readStylesheet(file))));
    expect(byHand).toEqual([]);
});
