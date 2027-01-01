/**
 * Unit tests for ag-services-page.js — the note shown when the box measures no memory.
 *
 * A kernel booted without the memory controller reports nothing, so every card
 * shows a dash where a figure belongs. Dashes alone are honest but mute: the
 * page says once why they are there, and offers the way out, which lives in the
 * manual (a kernel command line and a reboot, not a setting in the app).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    // connectedCallback/disconnectedCallback are stubbed on the base class so a
    // test can subscribe the page for real and exercise the SSE handlers it
    // registers there — the wiring, not just the methods it calls.
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: Symbol('nothing'),
}));
vi.mock('@lit/context', () => ({ ContextConsumer: class {} }));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock('../../ag-icons.js', () => ({ iconMinimize: '', iconMaximize: '' }));
vi.mock('../../ui-helpers.js', () => ({
    showToast: vi.fn(), showConfirm: vi.fn(), handleError: vi.fn(),
}));
vi.mock('../../common.js', () => ({
    AppState: { currentTab: '' },
    EventEmitter: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
}));
vi.mock('../../history.js', () => ({ addToHistory: vi.fn() }));
// Keeps its options, so a test can run the page's own fetch.
vi.mock('../../core/FetchController.js', () => ({
    FetchController: class { constructor(host, options) { this.options = options; } },
}));
vi.mock('../../core/app-context.js', () => ({ appContext: {} }));
vi.mock('../../utils.js', () => ({ logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() } }));
vi.mock('../atoms/ag-filter-bar.js', () => ({}));
vi.mock('../atoms/ag-health-bar.js', () => ({}));
vi.mock('../molecules/ag-service-detail-modal.js', () => ({}));
vi.mock('./ag-card-grid.js', () => ({}));
vi.mock('../molecules/ag-service-card.js', () => ({}));

import { AgServicesPage } from './ag-services-page.js';
import { apiGet } from '../../api.js';
import { EventEmitter } from '../../common.js';
import { showConfirm } from '../../ui-helpers.js';
import { flat } from '../../test-utils.js';
import {
    SERVICE_FOCUS_EVENT, openServiceTile, peekServiceFocus, takeServiceFocus,
} from '../../service-focus.js';


function page(memoryUnavailable) {
    const el = Object.create(AgServicesPage.prototype);
    el.services = [];
    el._filter = 'all';
    el._detailName = null;
    el._memoryUnavailable = memoryUnavailable;
    el._accountingOff = false;
    el._renderToggleIcon = () => '';
    el.servicesFetch = { loading: false, error: null, data: [] };
    return el;
}

function pageWith({ memory = false, accounting = false } = {}) {
    const el = page(memory);
    el._accountingOff = accounting;
    return el;
}

describe('when the box counts no memory', () => {
    it('says so once, and offers the way out', () => {
        const out = flat(page(true).render());
        expect(out).toContain('Memory is not measured on this box');
        expect(out).toContain('How to turn it on');
    });

    it('stays silent when the counter works', () => {
        expect(flat(page(false).render())).not.toContain('Memory is not measured');
    });

    it('points at the Systemd tab when a service has its accounting off', () => {
        // Disk and network go missing per service, and the remedy is a checkbox
        // in the app — not the kernel command line the memory case needs.
        const out = flat(pageWith({ accounting: true }).render());
        expect(out).toContain('Systemd');
        expect(out).toContain('not measured');
        expect(out).not.toContain('kernel was started');
    });

    it('says nothing at all when every figure is measured', () => {
        expect(flat(pageWith().render())).not.toContain('not measured');
    });

    it('stops saying it once the counter is turned on', () => {
        // Latched, the note kept accusing a box whose owner had just enabled the
        // counter and rebooted, until they reloaded the page by hand.
        const el = page(true);
        el._readMeasurementGaps({ memory_accounting: true, services: {} });
        expect(el._memoryUnavailable).toBe(false);
        expect(flat(el.render())).not.toContain('Memory is not measured');
    });

    it('reads a service with its accounting off from the event', () => {
        const el = page(false);
        el._readMeasurementGaps({
            memory_accounting: true,
            services: {
                mpd: { io_read_rate: 0, network_rx_rate: 0 },
                upmpdcli: { io_read_rate: null, network_rx_rate: null },
            },
        });
        expect(el._accountingOff).toBe(true);
    });

    it('says nothing when every service is measured', () => {
        const el = page(false);
        el._readMeasurementGaps({
            memory_accounting: true,
            services: { mpd: { io_read_rate: 0, network_rx_rate: 0.5 } },
        });
        expect(el._accountingOff).toBe(false);
        expect(flat(el.render())).not.toContain('not measured');
    });

    it('opens the manual at the chapter that explains it', () => {
        const open = vi.fn();
        vi.spyOn(document, 'getElementById').mockReturnValue({ open });
        try {
            page(true)._openMemoryHelp();
            expect(open).toHaveBeenCalledWith('09-troubleshooting');
        } finally {
            vi.restoreAllMocks();
        }
    });

    it('survives a page without the manual modal in the DOM', () => {
        vi.spyOn(document, 'getElementById').mockReturnValue(null);
        try {
            expect(() => page(true)._openMemoryHelp()).not.toThrow();
        } finally {
            vi.restoreAllMocks();
        }
    });
});


/**
 * A page subscribed for real, so the handlers it registers can be driven the
 * way the SSE layer drives them.
 */
function subscribedPage() {
    const el = Object.create(AgServicesPage.prototype);
    el.services = [{ id: 'mpd', systemd_unit: 'mpd.service', state: 'active' }];
    el._memoryUnavailable = false;
    el._accountingOff = false;
    el.updateComplete = Promise.resolve();
    el._loadServices = vi.fn();
    el._updateServiceMetrics = vi.fn();
    el.requestUpdate = vi.fn();
    // Bound in the constructor, which Object.create skips — reproduced here so
    // the page registers the same function the real one does.
    el._bindHandleServiceMetricsSSE = el._handleServiceMetricsSSE.bind(el);
    el.connectedCallback();
    return el;
}

/** The handler the page registered for one event name. */
function handlerFor(name) {
    const call = EventEmitter.on.mock.calls.find(c => c[0] === name);
    return call && call[1];
}

describe('the two metrics subscriptions do not overlap', () => {
    beforeEach(() => { vi.clearAllMocks(); });

    it('reads the envelope for what only it carries', () => {
        const el = subscribedPage();

        handlerFor('services-metrics')({
            memory_accounting: false,
            services: { mpd: { state: 'active', cpu_percent: 5, memory_mb: null } },
        });

        expect(el._memoryUnavailable).toBe(true);
    });

    it('does not apply the figures a second time', () => {
        // Both subscriptions can reach _updateServiceMetrics for the same
        // service on the same cycle. No released build ever did — nothing
        // emitted `services-metrics` until it was revived — but from that point
        // on, every sample would enter the history twice: each sparkline drawing
        // each measurement doubled over a window covering half the time it
        // claims. The figures belong to the per-service path; the envelope is
        // read for the machine-wide fact alone.
        const el = subscribedPage();

        handlerFor('services-metrics')({
            memory_accounting: false,
            services: { mpd: { state: 'active', cpu_percent: 5, memory_mb: null } },
        });

        expect(el._updateServiceMetrics).not.toHaveBeenCalled();
    });

    it('still applies them once, on the per-service event', () => {
        const el = subscribedPage();

        handlerFor('service-metrics-sse')({
            serviceId: 'mpd',
            metrics: { state: 'active', cpu_percent: 5, memory_mb: null },
        });

        expect(el._updateServiceMetrics).toHaveBeenCalledTimes(1);
        expect(el._updateServiceMetrics).toHaveBeenCalledWith('mpd', expect.objectContaining({ cpu_percent: 5 }));
    });
});

/**
 * The history the Services charts are drawn from. Each chart places what it is
 * given on a fixed window from the right, so what this history holds is exactly
 * what the reader sees — an invented value here is an invented value on screen.
 */
describe('the chart history holds only what was measured', () => {
    // Clean up whatever a case left, even one that failed half-way.
    afterEach(() => { localStorage.clear(); vi.useRealTimers(); });

    function historyPage() {
        const el = Object.create(AgServicesPage.prototype);
        el.metricsHistory = {};
        el._lastSampleAt = {};
        el.services = [{ id: 'mpd', state: 'active' }];
        el._saveMetricsHistory = () => {};
        el.requestUpdate = () => {};
        return el;
    }

    it('starts empty, not with a window of zeros', () => {
        // Thirty zeros drew five to fifteen minutes of a flat line at zero ahead
        // of the first real measurement: the core reports every 10 s, 30 s at rest.
        const el = historyPage();
        el._initMetricsHistory('mpd');
        for (const series of Object.values(el.metricsHistory.mpd)) expect(series).toEqual([]);
    });

    it('keeps a measurement the service did not report as a gap, not a zero', () => {
        const el = historyPage();
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 1.5, memory_mb: 80 });
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 1.2, memory_mb: null });

        expect(el.metricsHistory.mpd.cpu).toEqual([1.5, 1.2]);
        expect(el.metricsHistory.mpd.mem).toEqual([80, null]);
    });

    it('keeps rates the machine does not count as gaps too', () => {
        // No IP or IO accounting: neither the rate nor its per-second fallback exists.
        const el = historyPage();
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 1 });

        expect(el.metricsHistory.mpd.netRx).toEqual([null]);
        expect(el.metricsHistory.mpd.diskWrite).toEqual([null]);
    });

    it('keeps only the series a card draws', () => {
        // Network and disk totals were computed, kept and saved, and read by nothing.
        const el = historyPage();
        el._initMetricsHistory('mpd');
        expect(Object.keys(el.metricsHistory.mpd).sort()).toEqual(['cpu', 'diskRead', 'diskWrite', 'mem', 'netRx', 'netTx']);
    });

    it('opens a gap after a pause in the stream', () => {
        // The stream stops while the app is hidden; resumed samples must not be drawn
        // against the old ones as if they were consecutive.
        vi.useFakeTimers();
        const el = historyPage();
        vi.setSystemTime(1_000_000);
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 1 });
        vi.setSystemTime(1_000_000 + 10_000);
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 2 });
        vi.setSystemTime(1_000_000 + 10_000 + 3_600_000);
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 3 });

        expect(el.metricsHistory.mpd.cpu).toEqual([1, 2, null, 3]);
    });

    it('opens no gap at the core slowest rate', () => {
        vi.useFakeTimers();
        const el = historyPage();
        vi.setSystemTime(2_000_000);
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 1 });
        vi.setSystemTime(2_000_000 + 30_000);
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 2 });

        expect(el.metricsHistory.mpd.cpu).toEqual([1, 2]);
    });

    it('holds no more than the chart window', () => {
        const el = historyPage();
        for (let i = 1; i <= 40; i++) el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: i });

        expect(el.metricsHistory.mpd.cpu).toHaveLength(30);
        expect(el.metricsHistory.mpd.cpu[0]).toBe(11);
        expect(el.metricsHistory.mpd.cpu[29]).toBe(40);
    });

    it('hands the chart a new array at every measurement', () => {
        // The chart redraws only when given a different array. Pushed in place,
        // it kept showing whatever it held at its last redraw — measured in the
        // dev UI: two values held, the drawing made from none.
        const el = historyPage();
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 1 });
        const before = el.metricsHistory.mpd.cpu;
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 2 });

        expect(el.metricsHistory.mpd.cpu).not.toBe(before);
        expect(before).toEqual([1]);
    });

    it('drops the history saved before this change, which starts with the invented zeros', () => {
        localStorage.setItem('ag_metricsHistory', JSON.stringify({ mpd: { cpu: [0, 0, 0, 1.2] } }));
        localStorage.setItem('ag_metricsHistory_v2', JSON.stringify({ savedAt: 5, histories: { mpd: { cpu: [1.2, 1.3] } } }));
        const el = Object.create(AgServicesPage.prototype);

        expect(el._loadMetricsHistory()).toEqual({ mpd: { cpu: [1.2, 1.3] } });
        expect(localStorage.getItem('ag_metricsHistory')).toBeNull();
    });

    it('opens a gap between a restored history and the first new sample', () => {
        vi.useFakeTimers();
        vi.setSystemTime(10_000_000);
        localStorage.setItem('ag_metricsHistory_v2', JSON.stringify({ savedAt: 10_000_000 - 86_400_000, histories: { mpd: { cpu: [1.2, 1.3] } } }));
        const el = historyPage();
        el.metricsHistory = el._loadMetricsHistory();
        el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 2 });

        expect(el.metricsHistory.mpd.cpu).toEqual([1.2, 1.3, null, 2]);
    });

    it('is written within 30 s even while samples keep arriving', () => {
        // A debounce restarted by every sample never reached its delay: nothing was
        // saved while the tab was in use.
        vi.useFakeTimers();
        const el = historyPage();
        delete el._saveMetricsHistory;   // the real one
        el._saveTimer = null;
        for (let t = 0; t < 40_000; t += 2_000) {
            el._updateServiceMetrics('mpd', { state: 'active', cpu_percent: 1 });
            vi.advanceTimersByTime(2_000);
        }
        const saved = JSON.parse(localStorage.getItem('ag_metricsHistory_v2'));
        expect(saved.histories.mpd.cpu.length).toBeGreaterThan(0);
        expect(typeof saved.savedAt).toBe('number');
    });
});

describe('the detail window follows the live figures', () => {
    it('hands the window the service as it stands after a new sample, not as clicked', () => {
        const el = page(false);
        el.services = [{ name: 'mpd', metrics: { cpu_percent: 1 } }];
        el._detailName = 'mpd';
        const clicked = el._detailServiceNow();

        // A sample replaces the object, as _handleServiceMetrics does.
        el.services = [{ name: 'mpd', metrics: { cpu_percent: 9 } }];

        expect(clicked.metrics.cpu_percent).toBe(1);
        expect(el._detailServiceNow().metrics.cpu_percent).toBe(9);
    });

    it('closes on a service that is no longer listed', () => {
        const el = page(false);
        el.services = [];
        el._detailName = 'mpd';
        expect(el._detailServiceNow()).toBe(null);
    });
});

describe('service names in the confirm questions', () => {
    // showConfirm shows a string message as text: the name goes in raw — escaped,
    // `&lt;` would show on screen.
    beforeEach(() => { vi.clearAllMocks(); });

    function withService() {
        const el = Object.create(AgServicesPage.prototype);
        el.services = [{ id: 'svc', name: '<b>MPD</b>', enabled: true, state: 'active' }];
        return el;
    }

    it('puts the name raw when asking to restart, toggle and start/stop', async () => {
        showConfirm.mockResolvedValue(false);
        const el = withService();
        const handlers = ['_handleRestartService', '_handleToggleEnabled', '_handleToggleService'];
        for (const [i, handler] of handlers.entries()) {
            await el[handler]({ detail: { serviceId: 'svc' } });
            // One question per handler: a handler returning before it asks would
            // otherwise pass on the previous handler's message.
            expect(showConfirm, handler).toHaveBeenCalledTimes(i + 1);
            const message = showConfirm.mock.calls[i][1];
            expect(message, handler).toContain('"<b>MPD</b>"');
            expect(message, handler).not.toContain('&lt;');
        }
    });
});

describe('software this box cannot run has no tile', () => {
    // Decision of 2026-11-30: on a Raspberry Pi, Roon Server — no build for ARM —
    // showed a greyed tile nothing could ever make usable.
    beforeEach(() => { vi.clearAllMocks(); });

    it('leaves out what the core names, and does not ask for its state', async () => {
        apiGet.mockImplementation(async (path) => {
            if (path === '/profiles/configuration') {
                return {
                    services: {
                        mpd: { label: 'Music Player Daemon', systemd_unit: 'mpd.service' },
                        roonserver: { label: 'Roon Server', systemd_unit: 'roonserver.service' },
                    },
                    services_not_here: ['roonserver'],
                };
            }
            return { state: 'active' };
        });
        const { servicesList, degraded } = await new AgServicesPage().servicesFetch.options.fetchFn();
        expect(servicesList.map(s => s.id)).toEqual(['mpd']);
        expect(degraded).toBe(false);
        expect(apiGet).not.toHaveBeenCalledWith('/services/roonserver.service');
    });

    it('shows every service when the core names none', async () => {
        apiGet.mockImplementation(async (path) => (path === '/profiles/configuration'
            ? { services: {
                mpd: { label: 'Music Player Daemon', systemd_unit: 'mpd.service' },
                roonserver: { label: 'Roon Server', systemd_unit: 'roonserver.service' },
            } }
            : { state: 'active' }));
        const { servicesList } = await new AgServicesPage().servicesFetch.options.fetchFn();
        expect(servicesList.map(s => s.id)).toEqual(['mpd', 'roonserver']);
    });
});

describe('since when a service runs', () => {
    // The card compares it with the time now: both must be this screen's. The box's date
    // was 3 h off after a cut — its clock was wrong when the services started — and an
    // hour off on a phone in another time zone (2027-01-01).
    const NOW = Date.UTC(2027, 0, 1, 13, 0, 0);
    beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers({ now: NOW }); });
    afterEach(() => { vi.useRealTimers(); });

    const read = async (info) => {
        apiGet.mockImplementation(async (path) => (path === '/profiles/configuration'
            ? { services: { mpd: { label: 'Music Player Daemon', systemd_unit: 'mpd.service' } } }
            : info));
        const { servicesList } = await new AgServicesPage().servicesFetch.options.fetchFn();
        return servicesList[0].running_since;
    };

    it('counts back from now what the box counted, whatever the date it gives', async () => {
        expect(await read({ state: 'active', running_time: 8700, active_enter_timestamp: '2027-01-01T08:52:23' }))
            .toBe(NOW - 8700 * 1000);
    });

    it('knows nothing of a service that does not run, or that the box could not date', async () => {
        expect(await read({ state: 'inactive', running_time: null, active_enter_timestamp: '2027-01-01T08:52:23' })).toBeNull();
        expect(await read({ state: 'active' })).toBeNull();
    });
});

/**
 * The tile a library input asked for (service-focus.js): an AirPlay switched off leads
 * here, where its software is started.
 */
describe('the tile asked for from the library', () => {
    afterEach(() => {
        takeServiceFocus();
        vi.useRealTimers();
    });

    /** A page with its list in, its tiles drawn as the grid would draw them. */
    function focusPage({ filter = 'running', services = SERVICES } = {}) {
        const el = Object.create(AgServicesPage.prototype);
        el.services = services;
        el._filter = filter;
        el.updateComplete = Promise.resolve();
        const tiles = services.map((s) => {
            const card = document.createElement('ag-service-card');
            card.id = `ag-service-${s.id}`;
            card.scrollIntoView = vi.fn();
            return card;
        });
        el.querySelector = (selector) => {
            if (selector === 'ag-card-grid') return { updateComplete: Promise.resolve() };
            if (selector === 'ag-service-card.is-focused') {
                return tiles.find(t => t.classList.contains('is-focused')) ?? null;
            }
            return null;
        };
        el.querySelectorAll = (selector) => (selector === 'ag-service-card' ? tiles : []);
        return { el, tiles };
    }
    const SERVICES = [
        { id: 'mpd', systemd_unit: 'mpd.service' },
        { id: 'airplay', systemd_unit: 'shairport-sync.service' },
    ];

    it('shows it: the filter back on ALL, scrolled into view, marked a moment', async () => {
        vi.useFakeTimers();
        const { el, tiles: [, airplay] } = focusPage();
        openServiceTile('shairport-sync.service');
        await el._showFocusedService();
        expect(el._filter).toBe('all');
        expect(airplay.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: expect.any(String) });
        expect(airplay.classList.contains('is-focused')).toBe(true);
        vi.advanceTimersByTime(1999);
        expect(airplay.classList.contains('is-focused')).toBe(true);
        vi.advanceTimersByTime(1);
        expect(airplay.classList.contains('is-focused')).toBe(false);
    });

    it('takes the request once: coming back to the tab later shows nothing again', async () => {
        const { el, tiles: [, airplay] } = focusPage();
        openServiceTile('shairport-sync.service');
        await el._showFocusedService();
        airplay.scrollIntoView.mockClear();
        await el._showFocusedService();
        expect(airplay.scrollIntoView).not.toHaveBeenCalled();
    });

    it('keeps the request while the list is not in: the tab may have been built for it', async () => {
        const { el } = focusPage({ services: [] });
        openServiceTile('shairport-sync.service');
        await el._showFocusedService();
        expect(peekServiceFocus()).toBe('shairport-sync.service');
        // The list arrives: the page's update shows the tile.
        const ready = focusPage();
        ready.el.updated(new Map([['services', []]]));
        await vi.waitFor(() => expect(ready.tiles[1].classList.contains('is-focused')).toBe(true));
        expect(ready.tiles[0].classList.contains('is-focused')).toBe(false);
        expect(peekServiceFocus()).toBeNull();
    });

    it('moves the mark from a tile shown before', async () => {
        const { el, tiles: [mpd, airplay] } = focusPage();
        openServiceTile('mpd.service');
        await el._showFocusedService();
        openServiceTile('shairport-sync.service');
        await el._showFocusedService();
        expect(mpd.classList.contains('is-focused')).toBe(false);
        expect(airplay.classList.contains('is-focused')).toBe(true);
    });

    it('drops a unit this box does not list, and leaves the page as it is', async () => {
        const { el, tiles } = focusPage();
        openServiceTile('nqptp.service');
        await el._showFocusedService();
        expect(el._filter).toBe('running');
        expect(peekServiceFocus()).toBeNull();
        for (const tile of tiles) expect(tile.scrollIntoView).not.toHaveBeenCalled();
    });

    it('shows it on the event when the page is already built, and no longer once it is gone', async () => {
        const { el, tiles: [, airplay] } = focusPage();
        // Bound in the constructor, which Object.create skips — reproduced here.
        el._bindServiceFocus = () => el._showFocusedService();
        el.connectedCallback();
        try {
            openServiceTile('shairport-sync.service');
            await vi.waitFor(() => expect(airplay.classList.contains('is-focused')).toBe(true));
        } finally {
            el.disconnectedCallback();
        }
        airplay.scrollIntoView.mockClear();
        openServiceTile('shairport-sync.service');
        await Promise.resolve();
        expect(airplay.scrollIntoView).not.toHaveBeenCalled();
        expect(peekServiceFocus()).toBe('shairport-sync.service');
    });
});
