/**
 * Guards for the Config tab's refresh after a first-time setup.
 *
 * The defect these lock down: the tab kept showing the pre-setup view — banner,
 * NOT CONFIGURED tiles — until the page was reloaded by hand, at the exact
 * moment an owner is looking for confirmation that something happened.
 *
 * The refresh code was written and correct. It never ran. The provisioning panel
 * lives inside <ag-modal>, and the page hands the modal a template through
 * `.bodyTemplate`. Lit binds a listener's `this` to the component that RENDERS a
 * template, not to the one that wrote it — so both handlers were invoked on the
 * modal and threw `is not a function` on their first line, uncaught and with
 * nothing on screen. Measured against the running dev box: the core answered
 * `configured: true` for all three services while the tab showed none of it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('../../common.js', () => ({
    apiGet: vi.fn(), apiPost: vi.fn(), showToast: vi.fn(), showConfirm: vi.fn(), handleError: vi.fn(),
}));
vi.mock('../../auth.js', () => ({ isGuest: () => false, isAdmin: () => true }));
vi.mock('../../core/FetchController.js', () => ({
    FetchController: class { constructor(_host, opts) { this.opts = opts; } fetch() { return Promise.resolve(); } },
}));
vi.mock('@lit/context', () => ({ ContextConsumer: class {} }));
vi.mock('../../core/app-context.js', () => ({ appContext: {} }));
vi.mock('./ag-audio-stack-provisioning.js', () => ({}));
vi.mock('./ag-card-grid.js', () => ({}));
vi.mock('../molecules/ag-config-card.js', () => ({}));
vi.mock('./ag-modal.js', () => ({}));

import { apiGet, apiPost, showConfirm, showToast, handleError } from '../../common.js';
import { AgConfigPage } from './ag-config-page.js';
import { templateProps as propsOf } from '../../test-utils.js';

const STATUS = {
    outputs: [{ hw: 'hw:0,0', card_name: 'Abacus' }],
    library_sources: [{ kind: 'mount', path: '/mnt/musics' }],
    services: [
        { service_id: 'mpd', configured: true, output: null },
        { service_id: 'upmpdcli', configured: true, output: null },
        { service_id: 'airplay', configured: true, output: null },
    ],
};

/** A stand-in for <ag-modal>: it renders the template, so Lit calls the
 *  listeners with the modal as `this`. It has none of the page's methods. */
const THE_MODAL = { tagName: 'AG-MODAL' };

// The page reads it from the window, where js/history.js puts it.
vi.stubGlobal('addToHistory', vi.fn());

beforeEach(() => vi.clearAllMocks());

describe('the handlers given to the modal survive being called by it', () => {
    it('stores the status even when invoked with the modal as `this`', () => {
        const page = new AgConfigPage();

        page._boundHandleStatusLoaded.call(THE_MODAL, { detail: STATUS });

        expect(page._statusServices).toHaveLength(3);
        expect(page._provisionableIds).toEqual(['mpd', 'upmpdcli', 'airplay']);
    });

    it('reloads the services grid even when invoked with the modal as `this`', async () => {
        const page = new AgConfigPage();
        const fetched = vi.spyOn(page.servicesFetch, 'fetch');

        await page._boundHandleProvisioned.call(THE_MODAL);

        expect(fetched).toHaveBeenCalled();
    });

    it('does not ask the box for the status a second time', async () => {
        // The panel re-reads it right after dispatching `provisioned` and hands
        // it over through `status-loaded`, so fetching it here too asked the same
        // question twice for one click — 80 ms and half a dozen process creations
        // on the box (lsblk, findmnt, a `sudo cat` per service).
        const page = new AgConfigPage();
        const status = vi.spyOn(page, '_loadAudioStatus');

        await page._boundHandleProvisioned.call(THE_MODAL);

        expect(status).not.toHaveBeenCalled();
        expect(apiGet).not.toHaveBeenCalledWith('/audio-stack/status');
    });

    it('is what makes the banner go away without a reload', () => {
        const page = new AgConfigPage();
        page._boundHandleStatusLoaded.call(THE_MODAL, {
            detail: { ...STATUS, services: STATUS.services.map(s => ({ ...s, configured: false })) },
        });
        expect(page._boxIsNew).toBe(true);          // the pre-setup view

        page._boundHandleStatusLoaded.call(THE_MODAL, { detail: STATUS });

        expect(page._boxIsNew).toBe(false);         // and it is gone
    });

    it('throws nothing where the unbound methods did', () => {
        const page = new AgConfigPage();

        // The shape of the original defect, kept as the thing NOT to go back to.
        expect(() => page._handleStatusLoaded.call(THE_MODAL, { detail: STATUS }))
            .toThrow(/is not a function/);
        expect(() => page._boundHandleStatusLoaded.call(THE_MODAL, { detail: STATUS }))
            .not.toThrow();
    });
});

describe('the modal template uses the bound handlers', () => {
    // The binding is only load-bearing at the CALL SITE: re-introducing
    // `@provisioned=${this._handleProvisioned}` compiles, and passes every
    // behavioural test above, while bringing the defect straight back. So this
    // reads the actual function the template hands over — a first attempt that
    // merely checked "a function is passed" was satisfied by the unbound one too.
    const listenersOf = (node, found = {}) => {
        if (!node || typeof node !== 'object') return found;
        if (Array.isArray(node)) { node.forEach(n => listenersOf(n, found)); return found; }
        if (node.strings) {
            node.strings.forEach((s, i) => {
                const m = /@([a-z-]+)=$/.exec(s.trimEnd());
                if (m && i < node.values.length) found[m[1]] = node.values[i];
                listenersOf(node.values[i], found);
            });
        }
        return found;
    };

    const openModal = () => {
        const page = new AgConfigPage();
        page._showInitModal = true;
        page._statusServices = STATUS.services.map(s => ({ ...s, configured: false }));
        return page;
    };

    it('hands over the bound handlers themselves, not the raw methods', () => {
        const page = openModal();
        const listeners = listenersOf(page.render());

        expect(listeners['status-loaded']).toBe(page._boundHandleStatusLoaded);
        expect(listeners['provisioned']).toBe(page._boundHandleProvisioned);
        expect(listeners['status-loaded']).not.toBe(page._handleStatusLoaded);
        expect(listeners['provisioned']).not.toBe(page._handleProvisioned);
    });

    it('hands over functions that keep working off the page', () => {
        // The property that actually matters, asserted on what the template gives.
        const page = openModal();
        const listeners = listenersOf(page.render());

        expect(() => listeners['status-loaded'].call(THE_MODAL, { detail: STATUS })).not.toThrow();
        expect(page._statusServices).toHaveLength(3);
    });
});

describe('HQPlayer Embedded: its output alone is set up here', () => {
    // The core lists it after the services it generates, marked
    // `regenerable: false`: its configuration belongs to its vendor, so neither
    // the first-time setup nor Reset to default touch it — only its output is
    // chosen, in its guided view, as for any player.
    const WITH_HQPLAYER = {
        ...STATUS,
        services: [
            ...STATUS.services.map(s => ({ ...s, regenerable: true })),
            { service_id: 'hqplayerd', regenerable: false, configured: false, output: null },
        ],
    };

    it('opens in a guided view, offered no Reset to default', () => {
        const page = new AgConfigPage();
        page._storeAudioStatus(WITH_HQPLAYER);
        page.services = [{ id: 'hqplayerd' }];
        page.selectedServiceId = 'hqplayerd';

        const props = propsOf(page.render());

        expect(props.guided).toBe(true);
        expect(props.regenerable).toBe(false);
    });

    it('leaves Reset to default to the services Audiogravity generates', () => {
        const page = new AgConfigPage();
        page._storeAudioStatus(WITH_HQPLAYER);
        expect(page._serviceRegenerable('mpd')).toBe(true);
        expect(page._serviceRegenerable('hqplayerd')).toBe(false);
    });

    it('reads a status that does not say as one that generates what it lists', () => {
        // A core that predates the field.
        const page = new AgConfigPage();
        page._storeAudioStatus(STATUS);
        expect(page._serviceRegenerable('mpd')).toBe(true);
    });

    it('does not count toward the first-time setup', () => {
        // Its output chosen, nothing else set up: the box is still new, and the
        // banner that sets up MPD, AirPlay and UPnP must stay.
        const page = new AgConfigPage();
        page._storeAudioStatus({
            ...WITH_HQPLAYER,
            services: WITH_HQPLAYER.services.map(s => ({ ...s, configured: s.service_id === 'hqplayerd' })),
        });
        expect(page._boxIsNew).toBe(true);
    });
});

describe('the output the guided view starts from', () => {
    const PCH = { usb_id: null, card_name: 'PCH', device_id: 1 };
    const ABACUS = { usb_id: '20b1:30ab', card_name: 'Abacus', device_id: 0 };

    /** What the page hands the editor for AirPlay, listed so by the core. */
    const handed = (airplay) => {
        const page = new AgConfigPage();
        page._storeAudioStatus({ ...STATUS, services: [{ service_id: 'airplay', ...airplay }] });
        page.services = [{ id: 'airplay' }];
        page.selectedServiceId = 'airplay';
        return propsOf(page.render()).serviceOutput;
    };

    it('is the one in use, and not the one last chosen there', () => {
        // Moved since from the Outputs tab or the Pipeline, which record no choice.
        expect(handed({ output: ABACUS, output_in_use: PCH })).toEqual(PCH);
        expect(handed({ output: null, output_in_use: PCH })).toEqual(PCH);
        expect(handed({ output: ABACUS, output_in_use: null })).toBeNull();
    });

    it('is the one chosen there with an older core, which does not tell the one in use', () => {
        expect(handed({ output: ABACUS })).toEqual(ABACUS);
        expect(handed({ output: null })).toBeNull();
    });
});

describe('a Pro service on a Starter box keeps its tile, behind the padlock', () => {
    // The core refuses HQPlayer's file and its NAA's to a Starter box, and marks them
    // `pro` on the list (review, 2026-10-15): the tile stays, padlocked, and leads to the
    // licence panel rather than to an editor the core would refuse.

    /** Whether the tile drawn for a service is locked, read off its `?locked=` binding. */
    const lockedOf = (page, service) => {
        let renderItem;
        const find = (node) => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) { node.forEach(find); return; }
            if (node.strings) {
                node.strings.forEach((s, i) => {
                    if (/\.renderItem=$/.test(s.trimEnd())) renderItem = node.values[i];
                    find(node.values[i]);
                });
            }
        };
        find(page.render());
        const tile = renderItem(service, 0);
        return tile.values[tile.strings.findIndex(s => /\?locked=$/.test(s.trimEnd()))];
    };

    const HQPLAYER = { id: 'hqplayerd', pro: true };
    const MPD = { id: 'mpd', pro: false };

    it("carries the core's word on each service", async () => {
        apiGet.mockResolvedValueOnce([
            { id: 'hqplayerd', label: 'HQPlayer Embedded', config_file: '/etc/hqplayer/hqplayerd.xml', pro: true },
            { id: 'mpd', label: 'MPD', config_file: '/etc/mpd.conf' },
        ]);
        const page = new AgConfigPage();
        const services = await page.servicesFetch.opts.fetchFn();
        // Absent (an older core), it reads as free: such a core refuses nothing.
        expect(services.map(s => [s.id, s.pro])).toEqual([['hqplayerd', true], ['mpd', false]]);
    });

    it.each([
        ['a Starter box', { status: 'starter', pro: false }, true],
        ['a box with Pro', { status: 'lifetime', pro: true }, false],
        ['a licence not read yet', null, false],
    ])('locks it on %s', (_, license, locked) => {
        const page = new AgConfigPage();
        page.services = [HQPLAYER, MPD];
        page._license = license;
        expect(lockedOf(page, HQPLAYER)).toBe(locked);
        expect(lockedOf(page, MPD)).toBe(false);
    });

    it('follows the licence as it is read', () => {
        const page = new AgConfigPage();
        page.services = [HQPLAYER];
        page._licenseCtl.handleEvent({ detail: { status: 'starter', pro: false } });
        expect(lockedOf(page, HQPLAYER)).toBe(true);
        page._licenseCtl.handleEvent({ detail: { status: 'trial', pro: true } });
        expect(lockedOf(page, HQPLAYER)).toBe(false);
    });
});

describe('a configuration changed: all that shows it is read again', () => {
    // A tile shows the file's date, its backups and its output; the guided view ticks the
    // output in use, which the status gives, and a reset keeps the service there.
    const PCH = { usb_id: null, card_name: 'PCH', device_id: 1 };

    /** The page with MPD's file open, on a box that answers its new content. */
    const open = () => {
        apiGet.mockImplementation(async (route) => {
            if (route === '/audio-stack/status') {
                return { ...STATUS, services: [{ service_id: 'mpd', output_in_use: PCH }] };
            }
            if (route.endsWith('/backups')) return { backups: [{ filename: 'mpd.conf.1.bak' }] };
            return route.endsWith('type=raw') ? { content: `new ${route.split('/')[2]}` } : { data: { new: true } };
        });
        apiPost.mockResolvedValue({});
        showConfirm.mockResolvedValue(true);
        const page = new AgConfigPage();
        page._storeAudioStatus(STATUS);
        page.services = [{ id: 'mpd' }];
        page.selectedServiceId = 'mpd';
        page.rawContent = 'old';
        return { page, tiles: vi.spyOn(page.servicesFetch, 'fetch') };
    };
    const WAYS = [
        ['a guided change', (page) => page._handleConfigChanged()],
        ['a save', (page) => page._handleSave({ detail: { mode: 'raw', rawContent: 'x' } })],
        ['a copy put back', (page) => page._handleRestore({ detail: { filename: 'mpd.conf.1.bak' } })],
    ];

    it.each(WAYS)('the file, the output in use and the tiles: after %s', async (_, change) => {
        const { page, tiles } = open();
        await change(page);
        expect([page.rawContent, page.formData, page.backups.length]).toEqual(['new mpd', { new: true }, 1]);
        expect(propsOf(page.render()).serviceOutput).toEqual(PCH);
        expect(tiles).toHaveBeenCalledOnce();
    });

    it.each(WAYS)('a box that does not answer then is said, and the change is not called a failure: %s',
        async (_, change) => {
            const { page, tiles } = open();
            apiGet.mockRejectedValue(new Error('Network error'));
            await change(page);
            expect(handleError.mock.calls.map(([, said]) => said)).toEqual(['Failed to load mpd configuration']);
            expect(showToast.mock.calls.filter(([kind]) => kind === 'error')).toEqual([]);
            expect(tiles).toHaveBeenCalledOnce();
        });

    // The box writes the file and restarts the service meanwhile: a second or two.
    it.each([['left', null], ['left for another service', 'airplay']])(
        'the editor %s while it is saved', async (_, now) => {
            const { page, tiles } = open();
            apiPost.mockImplementation(async () => {
                page._resetState();
                page.selectedServiceId = now;
            });
            await page._handleSave({ detail: { mode: 'raw', rawContent: 'x' } });
            expect(showToast.mock.calls).toEqual([['success', 'Configuration saved', 'mpd restarted with it.']]);
            expect(page.rawContent).toBe(now ? 'new airplay' : '');
            expect(tiles).toHaveBeenCalledOnce();
        });

    it('a file that comes once another one is open is not shown in its place', async () => {
        const { page } = open();
        const read = page._reloadServiceConfig('mpd');
        page.selectedServiceId = 'airplay';
        page.rawContent = 'of airplay';
        await read;
        expect([page.rawContent, page.backups]).toEqual(['of airplay', []]);
    });
});

describe('the backup name in the restore question', () => {
    // showConfirm shows a string message as text: the name goes in raw — escaped,
    // `&lt;` would show on screen.
    it('puts the file name raw', async () => {
        showConfirm.mockResolvedValue(false);
        const page = new AgConfigPage();
        page.selectedServiceId = 'mpd';
        await page._handleRestore({ detail: { filename: 'mpd.conf.<b>x</b>.bak' } });
        const message = showConfirm.mock.calls.at(-1)[1];
        expect(message).toContain('from mpd.conf.<b>x</b>.bak.');
        expect(message).not.toContain('&lt;');
    });
});

describe("whether MPD's volume acts on DSD reaches its guided view", () => {
    // On a box where no output takes DSD as it is, the core has MPD turn DSD into PCM
    // before its volume, and its status says so: the guided view says it under DSD.

    const open = (status) => {
        const page = new AgConfigPage();
        page._storeAudioStatus(status);
        page.services = [{ id: 'mpd' }];
        page.selectedServiceId = 'mpd';
        return propsOf(page.render());
    };

    it("is handed MPD's status value", () => {
        const services = STATUS.services.map(s => (s.service_id === 'mpd' ? { ...s, volume_on_dsd: true } : s));
        expect(open({ ...STATUS, services }).serviceVolumeOnDsd).toBe(true);
    });

    it('is null from a core that does not say it', () => {
        expect(open(STATUS).serviceVolumeOnDsd).toBeNull();
    });
});
