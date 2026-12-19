/**
 * Unit tests for ag-library-browser-topbar.js — the head of the library's browsers, and of
 * its Manage screen.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class {},
    html: (strings, ...values) => ({ strings, values }),
    // The icon library builds its glyphs with the svg tag at import time.
    svg: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));

import { AgLibraryBrowserTopbar } from './ag-library-browser-topbar.js';
import { flat } from '../../test-utils.js';

/** A bare bar with the given fields. */
function bar(fields = {}) {
    const el = Object.create(AgLibraryBrowserTopbar.prototype);
    Object.assign(el, { title: 'Albums', noRefresh: false }, fields);
    return el;
}

describe('AgLibraryBrowserTopbar', () => {
    it('offers back, the level, and refresh — a browser reads its level again', () => {
        const drawn = flat(bar().render());
        expect(drawn).toContain('aria-label="Back"');
        expect(drawn).toContain('<span class="lib-browser-title">Albums</span>');
        expect(drawn).toContain('aria-label="Refresh"');
    });

    it('offers no refresh with no-refresh: Manage has nothing to read again, its cards do', () => {
        const drawn = flat(bar({ title: 'Manage', noRefresh: true }).render());
        expect(drawn).toContain('<span class="lib-browser-title">Manage</span>');
        expect(drawn).toContain('aria-label="Back"');
        expect(drawn).not.toContain('Refresh');
    });

    it('takes no-refresh from its attribute, and refreshes by default', () => {
        expect(AgLibraryBrowserTopbar.properties.noRefresh).toEqual({ type: Boolean, attribute: 'no-refresh' });
        const el = new AgLibraryBrowserTopbar();
        expect(el.noRefresh).toBe(false);
    });
});
