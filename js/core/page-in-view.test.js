/**
 * pageInView() decides whether a tab change slides the page (js/common.js): not under
 * the full-screen player or a window, where the sliding page — and the bars kept above
 * it — were drawn over the sheet (measured in Chromium at 375×812, 2026-12-01).
 *
 * The document is jsdom's, real: the page, the sheet and what each contains. Only the
 * hit test is given, since jsdom lays nothing out — what the screen shows in a real
 * browser is measured there, not here.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageInView } from './page-in-view.js';

const WIN = { innerWidth: 375, innerHeight: 812 };

/**
 * A page and a sheet over it, and a hit test that answers `answer(doc)` and records
 * where it was asked.
 */
function screen(answer) {
    document.body.innerHTML = `
        <main id="main-content"><section class="tab-content active"><div class="card">Card</div></section></main>
        <div class="npfs-panel"><button>Pause</button></div>`;
    const asked = [];
    document.elementFromPoint = (x, y) => { asked.push([x, y]); return answer(document); };
    return asked;
}

afterEach(() => {
    delete document.elementFromPoint;
    document.body.innerHTML = '';
});

describe('the page slides only when it is what the screen shows', () => {
    it('is in view when the middle of the screen is part of the page', () => {
        screen((doc) => doc.querySelector('.card'));
        expect(pageInView(document, WIN)).toBe(true);
    });

    it('is in view when the middle of the screen is the page itself', () => {
        screen((doc) => doc.getElementById('main-content'));
        expect(pageInView(document, WIN)).toBe(true);
    });

    it('is not in view under the full-screen player', () => {
        screen((doc) => doc.querySelector('.npfs-panel button'));
        expect(pageInView(document, WIN)).toBe(false);
    });

    it('is not in view when nothing answers there', () => {
        // A finger reaches nothing while a transition runs (:root.vt-active): no slide.
        screen(() => null);
        expect(pageInView(document, WIN)).toBe(false);
    });

    it('is not in view in a document without the page', () => {
        document.body.innerHTML = '<div class="npfs-panel"></div>';
        document.elementFromPoint = () => document.body;
        expect(pageInView(document, WIN)).toBe(false);
    });

    it('looks at the middle of the screen', () => {
        const asked = screen((doc) => doc.querySelector('.card'));
        pageInView(document, WIN);
        expect(asked).toEqual([[187.5, 406]]);
    });
});

describe('a tab change asks it before sliding', () => {
    const COMMON = fs.readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'common.js'), 'utf8');

    it('starts the transition only when the page is in view', () => {
        const condition = COMMON.match(/if \((document\.startViewTransition[^)]*\))\) \{/)?.[1] ?? '';
        expect(condition).toContain('pageInView()');
    });

    it('says, in development, when the browser skips the slide', () => {
        // Two elements under one name skip it silently (the promise is handled for us).
        expect(COMMON).toMatch(/transition\.ready\.catch\(\(e\) => logger\.warn\(/);
    });
});
