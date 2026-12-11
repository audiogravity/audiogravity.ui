/**
 * Unit tests for core/config.js — where the interface finds the core.
 *
 * The address came from ag-config.js, a script the installer wrote with `/api` and the
 * API key. The core now asks for a session instead of a key, and the file is gone: the
 * address is the page's own `/api`, which the server of the page relays to the core —
 * scripts/serve_https.py on a box, Vite's proxy in development.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';

/** Re-import config.js, with whatever a box left behind in this browser. */
async function loadConfig({ injected, stored } = {}) {
    vi.resetModules();
    localStorage.clear();
    if (stored) localStorage.setItem('apiKey', stored);
    if (injected) window.AG_CONFIG = injected;
    return import('./config.js');
}

describe('the address of the core', () => {
    afterEach(() => {
        localStorage.clear();
        delete window.AG_CONFIG;
    });

    it('is the page\'s own /api', async () => {
        const { API_BASE_URL } = await loadConfig();
        expect(API_BASE_URL).toBe('/api');
    });

    it('is not taken from a runtime config any more', async () => {
        // A page still cached with the old <script src="/ag-config.js"> would set it.
        const { API_BASE_URL } = await loadConfig({ injected: { apiUrl: 'http://elsewhere:8000' } });
        expect(API_BASE_URL).toBe('/api');
    });

    it('holds no key, and asks for none', async () => {
        const prompt = vi.spyOn(window, 'prompt');
        try {
            const mod = await loadConfig({ stored: 'left-by-development' });
            expect(mod.API_KEY).toBeUndefined();
            expect(mod.API_KEY_HEADER).toBeUndefined();
            expect(mod.JWT_ENABLED).toBeUndefined();
            expect(prompt).not.toHaveBeenCalled();
        } finally {
            prompt.mockRestore();
        }
    });
});
