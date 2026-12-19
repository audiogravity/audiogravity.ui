/**
 * Unit tests for service-focus.js — the Services tab opened on one service's tile, where
 * an input of the library that is switched off leads.
 *
 * The request is kept until the Services page takes it: the tab is built the first time
 * it opens, and its list arrives after that. Kept for a while only: past
 * SERVICE_FOCUS_TTL_MS it is dropped, so a list that never came does not show the tile
 * whenever it next arrives.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    SERVICE_FOCUS_EVENT, SERVICE_FOCUS_TTL_MS, openServiceTile, peekServiceFocus, takeServiceFocus,
} from './service-focus.js';

describe('service-focus', () => {
    afterEach(() => {
        takeServiceFocus();
        document.body.innerHTML = '';
    });

    it('keeps the unit asked for, tells a page already built, and opens the Services tab', () => {
        const tabs = document.createElement('ag-tabs');
        tabs.selectTab = vi.fn();
        document.body.appendChild(tabs);
        const heard = vi.fn();
        window.addEventListener(SERVICE_FOCUS_EVENT, heard);
        try {
            openServiceTile('shairport-sync.service');
        } finally {
            window.removeEventListener(SERVICE_FOCUS_EVENT, heard);
        }
        expect(peekServiceFocus()).toBe('shairport-sync.service');
        expect(heard).toHaveBeenCalledTimes(1);
        expect(tabs.selectTab).toHaveBeenCalledWith('services');
    });

    it('keeps it already when the page is told: the event reads it', () => {
        let seen = null;
        const read = () => { seen = peekServiceFocus(); };
        window.addEventListener(SERVICE_FOCUS_EVENT, read);
        try {
            openServiceTile('upmpdcli.service');
        } finally {
            window.removeEventListener(SERVICE_FOCUS_EVENT, read);
        }
        expect(seen).toBe('upmpdcli.service');
    });

    it('hands it once: a tile is shown once', () => {
        openServiceTile('upmpdcli.service');
        expect(peekServiceFocus()).toBe('upmpdcli.service');
        expect(takeServiceFocus()).toBe('upmpdcli.service');
        expect(takeServiceFocus()).toBeNull();
        expect(peekServiceFocus()).toBeNull();
    });

    it('keeps the last one asked for', () => {
        openServiceTile('shairport-sync.service');
        openServiceTile('upmpdcli.service');
        expect(takeServiceFocus()).toBe('upmpdcli.service');
    });

    it('asks nothing without a unit', () => {
        const heard = vi.fn();
        window.addEventListener(SERVICE_FOCUS_EVENT, heard);
        try {
            openServiceTile('');
        } finally {
            window.removeEventListener(SERVICE_FOCUS_EVENT, heard);
        }
        expect(heard).not.toHaveBeenCalled();
        expect(peekServiceFocus()).toBeNull();
    });

    it('keeps the request without a tab bar to open', () => {
        expect(() => openServiceTile('shairport-sync.service')).not.toThrow();
        expect(peekServiceFocus()).toBe('shairport-sync.service');
    });
});

describe('service-focus — a request the page never took expires', () => {
    // The clock the module reads, moved by hand: the expiry is a reading, not a timer.
    let now = 0;
    beforeEach(() => {
        now = 1_000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
    });
    afterEach(() => {
        takeServiceFocus();
        vi.restoreAllMocks();
    });

    it('still holds it at the end of the delay', () => {
        openServiceTile('shairport-sync.service');
        now += SERVICE_FOCUS_TTL_MS;
        expect(peekServiceFocus()).toBe('shairport-sync.service');
        expect(takeServiceFocus()).toBe('shairport-sync.service');
    });

    it('drops it past the delay: a list that comes late shows no tile', () => {
        openServiceTile('shairport-sync.service');
        now += SERVICE_FOCUS_TTL_MS + 1;
        expect(peekServiceFocus()).toBeNull();
        expect(takeServiceFocus()).toBeNull();
    });

    it('counts the delay from the last request', () => {
        openServiceTile('shairport-sync.service');
        now += SERVICE_FOCUS_TTL_MS - 10;
        openServiceTile('upmpdcli.service');
        now += 20;
        expect(takeServiceFocus()).toBe('upmpdcli.service');
    });

    it('leaves the page far more time than the 341 ms measured', () => {
        expect(SERVICE_FOCUS_TTL_MS).toBeGreaterThanOrEqual(10 * 341);
    });
});
