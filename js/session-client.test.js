/**
 * The interface holds one credential, its session, and sends it where the core reads it.
 *
 * The core admits a request on the strength of a signed-in session, except on its public
 * paths (core/auth.py, require_session). The API key that used to go with every request
 * is gone — ag-config.js served it to any visitor, so it identified no one:
 *   - a request carries `Authorization: Bearer <token>` once signed in, and no key;
 *   - an event stream carries the session in its address (EventSource sends no header),
 *     and without a session no stream is opened: a bare URL would reconnect against a
 *     guaranteed 401 for the life of the tab;
 *   - a cover carries no credential — an <img> sends no header, and the core serves
 *     cover art on a public path.
 *
 * Every test builds a fresh module world, the session seeded where these tests read it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./common.js', () => ({
    // Never import the real module here: it redirects to the login page at module load
    // when no session exists, and that hangs the whole suite. These are the exact exports
    // the modules under test pull (api.js and sse.js import lines are the contract).
    AppState: {},
    updateConnectionStatus: vi.fn(),
    throttle: (fn) => fn,
    EventEmitter: { on: () => {}, off: () => {}, emit: () => {} },
    AgTimerManager: { setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {} },
}));
vi.mock('./auth.js', async (importOriginal) => ({
    // The real module — api.js sends through its session layer (fetchInSession) — with
    // only the token read from where these tests seed it.
    ...(await importOriginal()),
    getAuthToken: () => localStorage.getItem('authToken'),
}));

/** @returns {Response}-shaped stub */
const ok = () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}) });

/**
 * A fresh module world per test.
 * @param {{jwt?: string}} [state] - The session this tab holds, if any.
 */
async function freshWorld({ jwt } = {}) {
    vi.resetModules();
    sessionStorage.clear();
    localStorage.clear();
    if (jwt) localStorage.setItem('authToken', jwt);
    const api = await import('./api.js');
    const utils = await import('./components/utils-lit.js');
    return { api, utils };
}

/** The headers of the n-th call of a fetch mock, as a lower-case dict. */
function sentHeaders(fetchMock, n = 0) {
    const headers = fetchMock.mock.calls[n][1]?.headers ?? {};
    return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
}

beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('a request carries the session, and no key', () => {
    it('sends the session as a bearer token', async () => {
        const { api } = await freshWorld({ jwt: 'jwt-abc' });
        const fetchMock = vi.fn(async () => ok());
        vi.stubGlobal('fetch', fetchMock);

        await api.apiGet('/player/state/snapshot', false);

        expect(fetchMock.mock.calls[0][0]).toBe('/api/player/state/snapshot');
        expect(sentHeaders(fetchMock).authorization).toBe('Bearer jwt-abc');
        expect(sentHeaders(fetchMock)).not.toHaveProperty('x-api-key');
    });

    it('sends nothing of the kind without a session', async () => {
        // The sign-in page's calls: /health, /license/status — public paths of the core.
        const { api } = await freshWorld();
        const fetchMock = vi.fn(async () => ok());
        vi.stubGlobal('fetch', fetchMock);

        await api.apiGet('/license/status', false);

        expect(sentHeaders(fetchMock)).not.toHaveProperty('authorization');
        expect(sentHeaders(fetchMock)).not.toHaveProperty('x-api-key');
    });

    it('uploads with the session, and no key', async () => {
        const { api } = await freshWorld({ jwt: 'jwt-abc' });
        const fetchMock = vi.fn(async () => ok());
        vi.stubGlobal('fetch', fetchMock);

        await api.apiUpload('/license/upload', new Blob(['x']));

        expect(sentHeaders(fetchMock).authorization).toBe('Bearer jwt-abc');
        expect(sentHeaders(fetchMock)).not.toHaveProperty('x-api-key');
    });
});

describe('an event stream carries the session in its address', () => {
    it('puts the session in the address, and no key', async () => {
        const { api } = await freshWorld({ jwt: 'jwt-abc' });
        const url = new URL(api.buildAuthedUrl('/sse/dashboard'));

        expect(url.pathname).toBe('/api/sse/dashboard');
        expect(url.searchParams.get('token')).toBe('jwt-abc');
        expect(url.searchParams.has('api_key')).toBe(false);
    });

    it('forwards the parameters it is given, the empty ones left out', async () => {
        const { api } = await freshWorld({ jwt: 'jwt-abc' });
        const url = new URL(api.buildAuthedUrl('/player/state',
            { source_id: 'roon:zone-1', a: null, b: undefined, c: '' }));

        expect(url.searchParams.get('source_id')).toBe('roon:zone-1');
        for (const name of ['a', 'b', 'c']) expect(url.searchParams.has(name)).toBe(false);
    });

    it('gives no address without a session', async () => {
        const { api } = await freshWorld();
        expect(api.buildAuthedUrl('/player/state')).toBeNull();
    });

    it('opens no player stream from the store without a session', async () => {
        await freshWorld();
        const esSpy = vi.fn();
        vi.stubGlobal('EventSource', esSpy);
        const store = await import('./library-store.js');
        const unsubscribe = store.subscribePlayerState(() => {});
        expect(esSpy).not.toHaveBeenCalled();
        unsubscribe();
    });

    it('opens no dashboard worker without a session, and keeps the caller sequence alive', async () => {
        // connectSSE() used to throw on null.toString() — which silently cancelled
        // loadInitialMetrics() scheduled right after it in common.js.
        await freshWorld();
        const workerSpy = vi.fn();
        vi.stubGlobal('Worker', workerSpy);
        const sse = await import('./sse.js');
        expect(() => sse.connectSSE()).not.toThrow();
        expect(workerSpy).not.toHaveBeenCalled();
    });
});

describe('a cover carries no credential', () => {
    it('is the cover path alone, session or not', async () => {
        for (const jwt of [undefined, 'jwt-abc']) {
            const { utils } = await freshWorld({ jwt });
            const src = utils.coverUrl("mb:Rock 'n' Roll");
            expect(src).toBe("/api/audio_pipeline/cover?token=mb%3ARock%20%27n%27%20Roll");
        }
    });

    it('is empty without a cover', async () => {
        const { utils } = await freshWorld();
        expect(utils.coverUrl(null)).toBe('');
    });
});
