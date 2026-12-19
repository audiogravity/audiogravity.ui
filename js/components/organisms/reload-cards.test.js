/**
 * Guard for the two library views kept mounted off screen that have their cards read
 * their state again when shown again — Manage (ag-library-manage.js) and the Outputs tab
 * (ag-library-outputs.js): every card their CARDS names can be asked.
 *
 * reloadCards() (utils-lit.js) calls reload() on each, without checking: a card without
 * it would throw there, and the cards after it would not be asked. The cards are the
 * real ones here — what reload() does is covered in each card's tests, and that each
 * view names every card it draws, in the view's own tests.
 */
import { describe, it, expect, vi } from 'vitest';

// api.js demands authentication at import time and throws in this environment.
vi.mock('../../api.js', () => ({
    apiGet: vi.fn(async () => ({})), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn(),
    buildAuthedUrl: vi.fn(),
}));

const { AgLibraryManage } = await import('./ag-library-manage.js');
const { AgLibraryOutputs } = await import('./ag-library-outputs.js');

/** The tags a view's CARDS names. */
const tagsOf = (view) => view.CARDS.split(',').map(t => t.trim());

describe.each([
    ['Manage', AgLibraryManage, 8],
    ['the Outputs tab', AgLibraryOutputs, 4],
])('%s — each card it asks to read again can be asked', (_name, View, count) => {
    it(`names its ${count} cards that read the core`, () => {
        expect(tagsOf(View)).toHaveLength(count);
    });

    it.each(tagsOf(View))('%s has reload()', (tag) => {
        const card = customElements.get(tag);
        expect(card, `${tag} is not defined`).toBeDefined();
        expect(typeof card.prototype.reload).toBe('function');
    });
});
