/**
 * Unit tests for ag-service-card.js — what a card says when a figure was never measured.
 *
 * Three of the numbers come from counters that can be off: memory (the kernel's,
 * on a Raspberry Pi), disk and network (the unit's, a checkbox in the Systemd
 * tab). The card shows a dash for those, because printing 0 under a flat graph
 * is what an idle service looks like — a claim, not a gap.
 *
 * The traps these tests exist for are the places the zero crept back in: any
 * copy of the values formatted through the shared helper, which answers
 * "0.0 MB/s" for anything that is not a number, and the expanded charts, which
 * are opened by "Toggle all metrics" without asking whether there is anything
 * to draw.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class {},
    html: (strings, ...values) => ({ strings, values }),
    nothing: Symbol('nothing'),
}));
// The classes that are on, as the directive writes them.
vi.mock('lit/directives/class-map.js', () => ({
    classMap: (classes) => Object.keys(classes).filter((name) => classes[name]).join(' '),
}));
// Every icon the card imports, whatever its name: the module is a flat bag of
// SVG strings, and listing them by hand only dates the test.
vi.mock('../../ag-icons.js', () => ({
    __esModule: true,
    ...Object.fromEntries(
        ['iconPower', 'iconRefresh', 'iconTrash', 'iconArrowUp', 'iconArrowDown',
         'iconFileText', 'iconPencil', 'iconPlay', 'iconSettings',
         'iconInfo', 'iconCheck', 'iconAlert', 'iconClock', 'iconCpu',
         'iconActivity', 'iconChevronDown', 'iconChevronRight', 'iconLock',
         'iconExternalLink', 'iconZap', 'iconDatabase', 'iconServer',
        ].map(name => [name, '']),
    ),
}));
vi.mock('../utils-lit.js', () => ({
    formatRate: (rate) => (typeof rate !== 'number' ? '0.0 MB/s' : `${rate.toFixed(1)} MB/s`),
    formatTimestamp: () => '',
    getActivityLevelForCPU: () => 'low',
    getActivityLevelForMemory: () => 'low',
    getActivityLevelForRate: () => 'low',
}));
vi.mock('../atoms/ag-sparkline.js', () => ({}));
vi.mock('../atoms/ag-status-indicator.js', () => ({}));
vi.mock('../atoms/ag-metric-detail.js', () => ({}));

import { AgServiceCard, serviceStatus } from './ag-service-card.js';
import { flat, filterWord, readStylesheet, cssRules } from '../../test-utils.js';


const NOTHING_MEASURED = {
    cpu_percent: 1.5,
    memory_mb: null,
    tasks: 4,
    io_read_rate: null,
    io_write_rate: null,
    network_rx_rate: null,
    network_tx_rate: null,
};

const ALL_MEASURED = {
    cpu_percent: 1.5,
    memory_mb: 42,
    tasks: 4,
    io_read_rate: 2,
    io_write_rate: 1,
    network_rx_rate: 3,
    network_tx_rate: 1,
};

function card(metrics, { expanded = false } = {}) {
    const el = Object.create(AgServiceCard.prototype);
    el.service = { id: 'mpd', name: 'mpd', display_name: 'MPD', state: 'active' };
    el.metrics = metrics;
    el.history = { cpu: [], mem: [], net: [], netRx: [], netTx: [], disk: [], diskRead: [], diskWrite: [] };
    el.expandedMetrics = { cpu: expanded, mem: expanded, net: expanded, disk: expanded };
    el._pending = false;
    return el;
}

describe('a figure nobody measured', () => {
    it('is a dash on the tile', () => {
        const out = flat(card(NOTHING_MEASURED).render());
        expect(out).toContain('—');
        expect(out).not.toContain('0 MB');
    });

    it('never says 0.0 MB/s for it, anywhere on the card', () => {
        // The shared helper answers '0.0 MB/s' for a null, so any copy of the
        // values formatted without a guard said "idle".
        const out = flat(card(NOTHING_MEASURED).render());
        expect(out).not.toContain('0.0 MB/s');
    });

    it('draws no sparkline for it — while CPU keeps its own', () => {
        const out = flat(card(NOTHING_MEASURED).render());
        expect(out.match(/ag-sparkline/g)?.length).toBe(2);   // one CPU sparkline: open + close
    });

    it('opens no expanded chart for it, even when everything is expanded', () => {
        // "Toggle all metrics" expands unconditionally; a flat zero graph under a
        // tile that says the figure is not measured contradicts it.
        // Matched on the section marker, not on the heading text.
        const out = flat(card(NOTHING_MEASURED, { expanded: true }).render());
        expect(out).toContain('data-expanded="cpu"');   // CPU is measured, it expands
        expect(out).not.toContain('data-expanded="mem"');
        expect(out).not.toContain('data-expanded="net"');
        expect(out).not.toContain('data-expanded="disk"');
    });
});

describe('a figure that was measured', () => {
    it('is printed, with its sparkline', () => {
        const out = flat(card(ALL_MEASURED).render());
        expect(out).toContain('42 MB');
        expect(out).toContain('ag-sparkline');
    });

    it('still expands', () => {
        const out = flat(card(ALL_MEASURED, { expanded: true }).render());
        expect(out).toContain('data-expanded="mem"');
        expect(out).toContain('data-expanded="net"');
        expect(out).toContain('data-expanded="disk"');
    });

    it('keeps a genuine zero as a zero — an idle service reads nothing', () => {
        const idle = { ...ALL_MEASURED, io_read_rate: 0, io_write_rate: 0 };
        const out = flat(card(idle).render());
        expect(out).toContain('0.0 MB/s');
    });
});

describe('the expanded charts', () => {
    it('take the theme\'s chart colours — never a status colour (2026-10-13)', () => {
        // Writes were drawn in red and egress in orange, as if writing to disk were an error.
        // Each series has a chart of its own here, so none takes the grey of a second series:
        // in bars faded to 0.55 it came out at 1.7:1 in Minimal.
        const out = flat(card(ALL_MEASURED, { expanded: true }).render());
        for (const [label, colour] of [['CPU', 'chart-cpu'], ['Memory', 'chart-memory'], ['↓ Ingress', 'chart-network'],
            ['↑ Egress', 'chart-network'], ['Read', 'chart-disk'], ['Write', 'chart-disk']]) {
            expect(out).toMatch(new RegExp(`label="${label}"[^>]*color="var\\(--${colour}\\)"`));
        }
        expect(out).not.toMatch(/<ag-metric-detail[^>]*color="var\(--color-/);
    });
});

describe('a critical service', () => {
    it('is tagged CRITICAL with a tint, the same tag as on the Config and Systemd cards', () => {
        // Outlined, it had the shape of START, RESTART and the ENABLED toggle beside it.
        const el = card(ALL_MEASURED);
        el.service = { ...el.service, critical: true };
        expect(flat(el.render())).toContain('<span class="badge warning critical-tag">CRITICAL</span>');
    });

    it('is not tagged when the chain can do without it', () => {
        expect(flat(card(ALL_MEASURED).render())).not.toContain('CRITICAL');
    });
});

describe('the badges beside START and RESTART', () => {
    // Outlined, they had the shape of the buttons beside them, as CRITICAL had.
    it('says FAILED as a tint', () => {
        const el = card(ALL_MEASURED);
        el.service = { ...el.service, state: 'failed' };
        expect(flat(el.render())).toContain('<span class="badge error">FAILED</span>');
    });

    it('says NOT INSTALLED as a tint', () => {
        const el = card(ALL_MEASURED);
        el.service = { ...el.service, is_installed: false };
        expect(flat(el.render())).toContain('<span class="badge error">NOT INSTALLED</span>');
    });
});

describe('a failed service', () => {
    it('reads FAILED in red, as a failed profile does', () => {
        expect(serviceStatus('failed', false)).toEqual({ statusClass: 'error', statusText: 'FAILED' });
        const el = card(ALL_MEASURED);
        el.service = { ...el.service, state: 'failed' };
        const out = flat(el.render());
        expect(out).toContain('state=error');
        expect(out).toContain('label=FAILED');
    });

    it('leaves RUNNING, STOPPED and PENDING to the others', () => {
        expect(serviceStatus('active', false)).toEqual({ statusClass: 'up', statusText: 'RUNNING' });
        expect(serviceStatus('inactive', false)).toEqual({ statusClass: 'down', statusText: 'STOPPED' });
        expect(serviceStatus('failed', true)).toEqual({ statusClass: 'pending', statusText: 'PENDING' });
    });

    it('is named as the filter above the tiles names it, as running and stopped ones are', () => {
        for (const [state, value] of [['active', 'running'], ['inactive', 'stopped'],
            ['unknown', 'stopped'], ['failed', 'failed']]) {
            expect(serviceStatus(state, false).statusText).toBe(filterWord('ag-services-page.js', value));
        }
    });
});

describe('a service on its way from one state to another', () => {
    // MPD takes about a second to start, and the core reads it half a second after START:
    // the tile went from PENDING to STOPPED, START offered again, then RUNNING (2026-12-23).
    it.each(['activating', 'deactivating', 'reloading'])('reads PENDING while %s, and its buttons wait', (state) => {
        const el = card(ALL_MEASURED);
        el.service = { ...el.service, state };
        const out = flat(el.render());
        expect(out).toContain('class=service-tile animate-fade-in pending data-service-id');
        expect(out).toContain('state=pending');
        expect(out).toContain('label=PENDING');
        expect(out).toContain('PENDING...');
        expect(out.match(/\?disabled=true/g)).toHaveLength(2);      // START or STOP, and RESTART
    });
});

describe('for how long a service has run', () => {
    afterEach(() => { vi.useRealTimers(); });
    const shown = (service) => {
        vi.useFakeTimers({ now: Date.UTC(2027, 0, 1, 13, 0, 0) });
        const el = card(ALL_MEASURED);
        el.service = { ...el.service, ...service };
        return flat(el.render()).match(/service-uptime">\s*([^<]*?)\s*</)?.[1];
    };
    const ago = (seconds) => Date.UTC(2027, 0, 1, 13, 0, 0) - seconds * 1000;

    it.each([[45, '45s'], [8700, '2h 25m'], [3 * 86400 + 7200, '3d 2h']])('%s s reads %s', (seconds, text) => {
        expect(shown({ running_since: ago(seconds) })).toBe(text);
    });

    it('never reads the date the box gives, which is on another clock', () => {
        expect(shown({ active_enter_timestamp: '2027-01-01T08:52:23' })).toBeUndefined();
    });

    it('is not written under a service that does not run', () => {
        expect(shown({ state: 'inactive', running_since: ago(60) })).toBeUndefined();
    });
});

describe('CRITICAL sits at the right edge of the tile', () => {
    // Under the state it qualifies (RUNNING, STOPPED…), apart from the buttons (user, 2026-10-14).
    const rules = cssRules(readStylesheet('css', 'services.css'));
    const body = (selector) => rules.filter((r) => r.selectors.includes(selector)).map((r) => r.body).join('\n');

    it('is pushed to the end of the row of actions', () => {
        expect(body('.service-actions .critical-tag')).toMatch(/margin-left:\s*auto/);
    });

    it('in a row that takes the footer\'s width', () => {
        expect(body('.service-footer .service-actions')).toMatch(/flex:\s*1 1 auto/);
    });

    it('is the last of the row, after the buttons and the other tags', () => {
        const src = readStylesheet('js', 'components', 'molecules', 'ag-service-card.js');
        const footer = src.slice(src.indexOf('<div class="service-actions">'), src.indexOf('service-last-action'));
        expect(footer.lastIndexOf('critical-tag')).toBeGreaterThan(footer.lastIndexOf('<button'));
        expect(footer.lastIndexOf('critical-tag')).toBeGreaterThan(footer.lastIndexOf('NOT INSTALLED'));
    });
});
