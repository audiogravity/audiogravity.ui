/**
 * Unit tests for manage-link.js — the way from Sources and Outputs to Manage.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('lit', () => ({
    html: (strings, ...values) => ({ strings, values }),
    svg: (strings, ...values) => ({ strings, values }),
}));

import { MANAGE_EVENT, openManage, manageLink } from './manage-link.js';
import { flat } from '../../test-utils.js';

describe('openManage', () => {
    it('asks the page for Manage on a section, from where the request starts', () => {
        const from = document.createElement('div');
        const parent = document.createElement('section');
        parent.appendChild(from);
        const heard = vi.fn();
        parent.addEventListener(MANAGE_EVENT, heard);
        openManage(from, 'speakers');
        expect(heard).toHaveBeenCalledOnce();
        expect(heard.mock.calls[0][0].detail).toEqual({ section: 'speakers' });
    });

    it('asks for the top of the screen when no section is named', () => {
        const from = document.createElement('div');
        const heard = vi.fn();
        from.addEventListener(MANAGE_EVENT, heard);
        openManage(from);
        expect(heard.mock.calls[0][0].detail).toEqual({ section: '' });
    });

    it('is named as the page listens for it', () => {
        expect(MANAGE_EVENT).toBe('lib-manage');
    });
});

describe('manageLink', () => {
    it('says what is missing, then where it is done', () => {
        const drawn = flat(manageLink({ lead: 'New speaker? Search in', section: 'speakers' }));
        expect(drawn).toMatch(/New speaker\? Search in\s*<span class="lib-manage-link-go">/);
        expect(drawn).toMatch(/<\/svg>Manage\s*<\/span>/);
    });

    it('is a real button, its icon hidden from a screen reader', () => {
        const drawn = flat(manageLink({ lead: 'x', section: 'upnp' }));
        expect(drawn).toMatch(/^\s*<button class="lib-manage-link plain-btn"/);
        expect(drawn).toContain('aria-hidden="true"');
        expect(drawn).toContain('viewBox="0 0 24 24"');
    });

    it('opens Manage on its section when pressed', () => {
        const tpl = manageLink({ lead: 'No media server yet. Add one in', section: 'upnp' });
        const click = tpl.values.find(v => typeof v === 'function');
        const button = document.createElement('button');
        const heard = vi.fn();
        button.addEventListener(MANAGE_EVENT, heard);
        click({ currentTarget: button });
        expect(heard.mock.calls[0][0].detail).toEqual({ section: 'upnp' });
    });
});
