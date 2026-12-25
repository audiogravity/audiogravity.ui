/**
 * ag-library-search on screen, when the page hands it another source: the rows of the one
 * left are never drawn under the new one's name, not even once.
 *
 * With the real Lit, mounted: what the logic tests of ag-library-search.test.js cannot say
 * is when the search is emptied — before the new source is drawn, or just after.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../api.js', () => ({ apiGet: vi.fn(async () => []), apiPost: vi.fn(async () => ({})) }));
vi.mock('../../library-api.js', () => ({
    queueItem: vi.fn(), queueWithFeedback: vi.fn(), playWithFeedback: vi.fn(),
}));
vi.mock('../../library-store.js', () => ({
    getFavoriteAlbumIds: vi.fn(async () => new Set()),
    setAlbumFavorited: vi.fn(),
    subscribeFavorites: vi.fn(() => () => {}),
    getHraConnection: vi.fn(async () => null),
    hasSubscription: (conn) => conn?.has_subscription !== false,
}));

await import('./ag-library-search.js');

const SOURCES = [
    { id: 'src_mpd', label: 'Local Library', group: 'mpd', location: '' },
    { id: 'src_tidal', label: 'Tidal', group: 'tidal', location: '' },
];

describe('ag-library-search — another source, on screen', () => {
    afterEach(() => { document.body.replaceChildren(); });

    it('is empty from the first drawing under the new source', async () => {
        const el = document.createElement('ag-library-search');
        el.sources = SOURCES;
        el.setAttribute('source-id', 'src_tidal');
        document.body.append(el);
        await el.updateComplete;
        el._query = 'kind of blue';
        el._results = { artists: [], tracks: [], albums: [{ id: '2178485', title: 'Kind of Blue', artist: 'Miles Davis' }] };
        await el.updateComplete;
        const rows = () => [...el.querySelectorAll('ag-library-list-row')].map((r) => r.getAttribute('heading'));
        expect(rows()).toEqual(['Kind of Blue']);

        // Every drawing from here on, read as it lands.
        const drawings = [];
        const updated = el.updated.bind(el);
        el.updated = (changed) => { drawings.push([el.sourceId, rows()]); updated(changed); };
        el.setAttribute('source-id', 'src_mpd');
        while (!(await el.updateComplete));

        expect(drawings[0]).toEqual(['src_mpd', []]);
        expect(drawings.flatMap(([, drawn]) => drawn)).toEqual([]);
        expect(el.querySelector('input').value).toBe('');
        expect(el.querySelector('.lib-src-badge.active').textContent.trim()).toBe('Local Library');
        expect(el.textContent).toContain('Search your library');
    });
});
