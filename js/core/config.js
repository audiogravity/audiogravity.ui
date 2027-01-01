/**
 * @module Config
 * @description Centralized configuration and environment detection.
 * This module has NO dependencies and is intended to be imported by all other modules.
 */

// Test Environment Detection
export const IS_TEST_ENV = window.IS_STORYBOOK ||
    window.location.port === '6006' ||
    window.__VITEST_BROWSER__ ||
    window.__vitest_browser__ ||
    navigator.userAgent.includes('Storybook') ||
    navigator.userAgent.includes('Vitest');

// The core, through the server of this very page: scripts/serve_https.py on a box, Vite's
// proxy in development — both take /api off and hand the rest to the core. Same origin, so
// no CORS. It used to come from ag-config.js, which the installer wrote with this same
// value beside the API key; the core now asks for a session instead, and the file is gone.
export const API_BASE_URL = '/api';

// Version: single source of truth is the root /VERSION file, propagated here by
// scripts/sync-version.mjs (run via `release.sh prepare`). A literal on purpose —
// no build-time global — so it resolves identically in Vite, Vitest and Storybook.
// Do not hand-edit; a guard test (js/version.test.js) fails if it drifts.
export const UI_VERSION = '1.1.1-dev';

// The day and month names the interface writes, in its own language: British English, the
// day before the month (`Mon 12 Oct`, `27 Oct 2026`; user's choice, 2026-10-27). Asked of
// the browser, they came in the phone's language — `lun.`, `28 sept.` beside English words
// on a phone set to French (measured in Chromium, 2026-10-27). Read by utils-lit's
// fmtDateNames alone. September is `Sept` there, four letters where every other month has
// three: British usage, as CLDR writes it. A format of digits alone, a date written
// 19/10/2026 or a time, keeps the browser's conventions.
export const DATE_NAMES_LOCALE = 'en-GB';

// Theme Registry
export const THEMES = [
    { value: 'minimal', label: 'Minimal (Classic)', file: 'css/themes/minimal.css' },
    { value: 'slate', label: 'Slate (Modern)', file: 'css/themes/slate.css' },
    { value: 'gravity', label: 'Gravity (Bold & Cosmic)', file: 'css/themes/gravity.css' }
];
