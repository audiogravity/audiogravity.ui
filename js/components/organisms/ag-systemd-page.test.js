/**
 * Unit tests for ag-systemd-page.js (logic only, no DOM mount): which settings the editor
 * opens on and saves over, and a refused save.
 *
 * The editor sends every field and the core writes them all: over settings read earlier, a
 * save put back what another device had changed meanwhile, without a word.
 *
 * Since 2026-09-24 the core watches a service it restarted on new settings, and puts
 * the previous ones back when it does not stay up — the save then answers 400, with
 * the settings already changed twice. What the page lists must be read again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} },
    html: (strings, ...values) => ({ strings, values }),
}));
vi.mock('../../net-errors.js', async (importOriginal) => ({
    ...(await importOriginal()),
    validationField: vi.fn(),
}));
// A toast's handle: the save's outcome takes the place of its "Checking" notice.
const checking = vi.hoisted(() => ({ update: vi.fn(), close: vi.fn() }));
vi.mock('../../common.js', async () => ({
    apiGet: vi.fn(), apiPost: vi.fn(), apiCall: vi.fn(), apiCallWithRetry: vi.fn(),
    showToast: vi.fn(() => checking), showConfirm: vi.fn(), AppState: {}, addToHistory: vi.fn(),
    handleError: vi.fn(), EventEmitter: { on: vi.fn(), off: vi.fn() },
    // The real wording of an error.
    getUserFriendlyError: (await vi.importActual('../../ui-helpers.js')).getUserFriendlyError,
}));
// Keeps its options, so a test can run the page's own fetch.
vi.mock('../../core/FetchController.js', () => ({
    FetchController: class { constructor(host, options) { this.options = options; } },
}));
vi.mock('@lit/context', () => ({ ContextConsumer: class {} }));
vi.mock('../../core/app-context.js', () => ({ appContext: {} }));
vi.mock('./ag-card-grid.js', () => ({}));
vi.mock('../molecules/ag-systemd-card.js', () => ({}));
vi.mock('../molecules/ag-validation-results.js', () => ({}));

import { apiGet, apiPost, showConfirm, showToast, handleError, AppState, EventEmitter } from '../../common.js';
import { validationField } from '../../net-errors.js';
import { AgSystemdPage } from './ag-systemd-page.js';

const SERVICE = { id: 'hqplayerd', name: 'HQPlayer Embedded', systemd_unit: 'hqplayerd.service' };

/** A page that lists these services, its reading of the whole list replaced. */
function makeEl(services = []) {
    const el = Object.create(AgSystemdPage.prototype);
    el._loadServices = vi.fn().mockResolvedValue(undefined);
    return Object.assign(el, { services, servicesFetch: { error: null }, _tab: null, _reading: null, _notSaved: null });
}

/** The editor as the page finds it: what its window is opened on and drawn again over, and the saves it sends. */
function addEditor() {
    const editor = Object.assign(document.createElement('div'), {
        id: 'agSystemdOverrideEditor', open: vi.fn(), drawOver: vi.fn(), close: vi.fn(),
    });
    document.body.append(editor);
    return editor;
}

/** Let the pending promises run. */
const settled = () => new Promise(resolve => { setTimeout(resolve); });

beforeEach(() => {
    vi.clearAllMocks();
    // What a test left prepared and did not use must not reach the next one.
    apiGet.mockReset().mockResolvedValue({ properties: {} });
    apiPost.mockReset();
    showConfirm.mockReset();
    delete AppState.currentTab;
});

afterEach(() => document.body.replaceChildren());

describe('ag-systemd-page — what the editor is handed', () => {
    it('carries the priority a program gives its own sound threads, null for the others', async () => {
        // The editor keeps MPD below its own sound threads, and only knows of them
        // through this field of the core's answer.
        apiGet.mockImplementation(async (path) => {
            if (path === '/profiles/configuration') {
                return { services: {
                    mpd: { label: 'Music Player Daemon', systemd_unit: 'mpd.service' },
                    shairport: { label: 'AirPlay Receiver', systemd_unit: 'shairport-sync.service' },
                } };
            }
            return path.startsWith('/services/mpd.service/')
                ? { properties: {}, own_sound_rt_priority: 40 }
                : { properties: {} };   // a core that does not send the field
        });
        const services = await new AgSystemdPage().servicesFetch.options.fetchFn();
        expect(services.map(s => [s.systemd_unit, s.own_sound_rt_priority])).toEqual([
            ['mpd.service', 40],
            ['shairport-sync.service', null],
        ]);
    });

    it('has no card for software this box cannot run', async () => {
        // Decision of 2026-11-30: Roon Server has no build for ARM.
        apiGet.mockImplementation(async (path) => (path === '/profiles/configuration'
            ? {
                services: {
                    mpd: { label: 'Music Player Daemon', systemd_unit: 'mpd.service' },
                    roonserver: { label: 'Roon Server', systemd_unit: 'roonserver.service' },
                },
                services_not_here: ['roonserver'],
            }
            : { properties: {} }));
        const services = await new AgSystemdPage().servicesFetch.options.fetchFn();
        expect(services.map(s => s.id)).toEqual(['mpd']);
        expect(apiGet).not.toHaveBeenCalledWith('/services/roonserver.service/properties');
    });
});

describe('ag-systemd-page — saving a service\'s properties', () => {
    it('reads the services again when the core refuses the save', async () => {
        const refused = Object.assign(new Error('refused'), {
            status: 400,
            detail: 'The service did not start with these settings: it stopped at once (exit status 214). '
                + 'The previous settings are back, and the service is running again.',
        });
        apiPost
            .mockResolvedValueOnce({ valid: true, errors: [], warnings: [] })     // validate
            .mockRejectedValueOnce(refused);                                    // apply
        const el = makeEl();
        const saved = await el._saveProperties(SERVICE, { nice: -5 }, true);
        expect(saved).toBe(false);
        expect(checking.update).toHaveBeenCalledWith('error', 'Settings not applied', refused.detail);
        expect(el._loadServices).toHaveBeenCalledTimes(1);
    });

    it('reads them again after a save that went through, as before', async () => {
        apiPost
            .mockResolvedValueOnce({ valid: true, errors: [], warnings: [] })
            .mockResolvedValueOnce({ success: true, message: 'Properties updated successfully' });
        const el = makeEl();
        expect(await el._saveProperties(SERVICE, { nice: -5 }, true)).toBe(true);
        expect(el._loadServices).toHaveBeenCalledTimes(1);
        // One toast for the save: its notice turned into the outcome, nothing stacked.
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(checking.update).toHaveBeenCalledWith('success', 'Settings applied', 'Properties updated successfully');
    });

    it('closes its notice when a dialog answers instead', async () => {
        apiPost.mockResolvedValueOnce({ valid: false, errors: [{ field: 'nice', message: 'out of range' }], warnings: [] });
        expect(await makeEl()._saveProperties(SERVICE, { nice: -50 }, true)).toBe(false);
        expect(checking.close).toHaveBeenCalledTimes(1);
        expect(checking.update).not.toHaveBeenCalled();
    });
});

describe('ag-systemd-page — a refused validation', () => {
    /** Every interpolated value of a (mocked) Lit template, nested ones included. */
    function valuesOf(node) {
        if (Array.isArray(node)) return node.flatMap(valuesOf);
        if (node && Array.isArray(node.strings)) return node.values.flatMap(valuesOf);
        return [node];
    }
    /** Every literal part of the same template: what Lit takes as markup. */
    function markupOf(node) {
        if (Array.isArray(node)) return node.flatMap(markupOf);
        if (node && Array.isArray(node.strings)) return [...node.strings, ...node.values.flatMap(markupOf)];
        return [];
    }

    it("asks with a template: the field and the core's message are values, shown as text", async () => {
        validationField.mockReturnValue('properties.<b>nice</b>');
        apiPost.mockRejectedValueOnce(Object.assign(new Error('422'), {
            status: 422, validationErrors: [{ msg: '<i>out of range</i>' }],
        }));
        const el = makeEl();
        expect(await el._saveProperties(SERVICE, { nice: 99 }, true)).toBe(false);
        const message = showConfirm.mock.calls[0][1];
        expect(typeof message).not.toBe('string');
        expect(valuesOf(message)).toEqual(expect.arrayContaining(['<B>NICE</B>', '<i>out of range</i>']));
        expect(markupOf(message).join('')).not.toMatch(/NICE|out of range/);
    });

    it("does the same for a refusal that is not a field list", async () => {
        apiPost.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 500, detail: '<b>boom</b>' }));
        const el = makeEl();
        expect(await el._saveProperties(SERVICE, { nice: 99 }, true)).toBe(false);
        const message = showConfirm.mock.calls[0][1];
        expect(valuesOf(message)).toContain('<b>boom</b>');
        expect(markupOf(message).join('')).not.toContain('boom');
    });
});

describe('ag-systemd-page — the settings another device may have changed', () => {
    const MPD = { id: 'mpd', name: 'Music Player Daemon', systemd_unit: 'mpd.service', properties: { nice: -10, cpu_affinity: '2' } };
    const AIRPLAY = { id: 'airplay', name: 'AirPlay Receiver', systemd_unit: 'shairport-sync.service', properties: { nice: -10 } };
    const edit = (el, serviceId) => el._handleEditService({ detail: { serviceId } });
    /** The box: what it answers for each unit, as it is when it is asked. */
    let box;

    beforeEach(() => {
        box = { 'mpd.service': { ...MPD.properties }, 'shairport-sync.service': { ...AIRPLAY.properties } };
        apiGet.mockImplementation(async (path) => ({ properties: { ...box[path.split('/')[2]] } }));
    });

    /** Answers held back, given out by hand. */
    function heldAnswers() {
        const waiting = {};
        apiGet.mockImplementation((path) => new Promise((resolve, reject) => {
            waiting[path.split('/')[2]] = { answer: (properties) => resolve({ properties }), fail: reject };
        }));
        return waiting;
    }

    describe('Edit', () => {
        it('opens the window on the settings in place, not on those of the card', async () => {
            const editor = addEditor();
            const el = makeEl([MPD, AIRPLAY]);
            box['mpd.service'].cpu_affinity = '3';
            await edit(el, 'mpd');
            expect(editor.open).toHaveBeenCalledTimes(1);
            expect(editor.open.mock.calls[0][0]).toMatchObject({ ...MPD, properties: { nice: -10, cpu_affinity: '3' } });
            // The card follows, the other one stays the same.
            expect(el.services[0]).toBe(editor.open.mock.calls[0][0]);
            expect(el.services[1]).toBe(AIRPLAY);
        });

        it('says when they cannot be read and opens nothing, then tries again', async () => {
            const editor = addEditor();
            const el = makeEl([MPD]);
            const lost = new Error('Failed to fetch');
            apiGet.mockRejectedValueOnce(lost);
            await edit(el, 'mpd');
            expect(handleError).toHaveBeenCalledWith(lost, 'Settings not read');
            expect(editor.open).not.toHaveBeenCalled();
            await edit(el, 'mpd');
            expect(editor.open).toHaveBeenCalledTimes(1);
        });

        it('opens the last card tapped, whichever answers first', async () => {
            const editor = addEditor();
            const el = makeEl([MPD, AIRPLAY]);
            const waiting = heldAnswers();
            const taps = [edit(el, 'mpd'), edit(el, 'airplay')];
            waiting['shairport-sync.service'].answer({ nice: -4 });
            waiting['mpd.service'].answer({ nice: -5 });
            await Promise.all(taps);
            expect(editor.open.mock.calls.map(([service]) => service.id)).toEqual(['airplay']);
        });

        it('reads a card tapped twice only once', async () => {
            const editor = addEditor();
            const el = makeEl([MPD]);
            const waiting = heldAnswers();
            const taps = [edit(el, 'mpd'), edit(el, 'mpd')];
            waiting['mpd.service'].answer({ nice: -5 });
            await Promise.all(taps);
            expect(apiGet).toHaveBeenCalledTimes(1);
            expect(editor.open).toHaveBeenCalledTimes(1);
        });

        it('opens nothing over another tab, and says nothing there', async () => {
            const editor = addEditor();
            const el = makeEl([MPD, AIRPLAY]);
            el._tab = 'systemd';
            const waiting = heldAnswers();
            const answered = edit(el, 'mpd');
            el._handleTabChanged({ active: 'dashboard' });
            waiting['mpd.service'].answer({ nice: -5 });
            await answered;
            el._tab = 'systemd';
            const failed = edit(el, 'airplay');
            el._handleTabChanged({ active: 'dashboard' });
            waiting['shairport-sync.service'].fail(new Error('Failed to fetch'));
            await failed;
            expect(editor.open).not.toHaveBeenCalled();
            expect(handleError).not.toHaveBeenCalled();
        });
    });

    describe('a save over settings changed since the window opened', () => {
        const typed = { nice: -5, cpu_affinity: '2', io_accounting: false, ip_accounting: false };

        it('writes nothing, and draws the window again over the new settings', async () => {
            const editor = addEditor();
            const el = makeEl([MPD, AIRPLAY]);
            box['mpd.service'].cpu_affinity = '3';
            apiPost.mockResolvedValueOnce({ valid: true, errors: [], warnings: [] });
            expect(await el._saveProperties(MPD, typed, false)).toBe(false);
            expect(apiPost.mock.calls.map(([path]) => path)).toEqual(['/services/mpd.service/properties/validate']);
            expect(editor.drawOver).toHaveBeenCalledTimes(1);
            const [inPlace] = editor.drawOver.mock.calls[0];
            expect(inPlace).toMatchObject({ ...MPD, properties: { nice: -10, cpu_affinity: '3' } });
            expect(el.services).toEqual([inPlace, AIRPLAY]);
            expect(checking.update).toHaveBeenCalledWith('warning', 'Settings not applied', expect.stringContaining('changed elsewhere'));
            expect(editor.isSaving).toBe(false);
        });

        it('sees a change made while the warnings waited for an answer', async () => {
            addEditor();
            apiPost.mockResolvedValueOnce({ valid: true, errors: [], warnings: [{ message: 'high priority' }] });
            showConfirm.mockImplementationOnce(async () => { box['mpd.service'].cpu_affinity = '3'; return true; });
            expect(await makeEl([MPD])._saveProperties(MPD, typed, true)).toBe(false);
            expect(apiPost).toHaveBeenCalledTimes(1);
        });

        it('writes when nothing changed, over the settings read last', async () => {
            const editor = addEditor();
            apiPost.mockResolvedValueOnce({ valid: true, errors: [], warnings: [] }).mockResolvedValueOnce({ success: true });
            expect(await makeEl([MPD])._saveProperties(MPD, typed, true)).toBe(true);
            expect(apiPost).toHaveBeenLastCalledWith('/services/mpd.service/properties',
                { properties: typed, apply_immediately: true, skip_validation: true });
            const [checked, written] = apiPost.mock.invocationCallOrder;
            expect(apiGet.mock.invocationCallOrder[0]).toBeGreaterThan(checked);
            expect(apiGet.mock.invocationCallOrder[0]).toBeLessThan(written);
            expect(editor.drawOver).not.toHaveBeenCalled();
        });

        it('writes nothing when the settings in place cannot be read', async () => {
            const editor = addEditor();
            apiPost.mockResolvedValueOnce({ valid: true, errors: [], warnings: [] });
            apiGet.mockRejectedValueOnce(new Error('Failed to fetch'));
            expect(await makeEl()._saveProperties(MPD, typed, true)).toBe(false);
            expect(apiPost).toHaveBeenCalledTimes(1);
            expect(checking.update).toHaveBeenCalledWith('error', 'Settings not applied', expect.any(String));
            expect(editor.drawOver).not.toHaveBeenCalled();
        });

        it('takes its notice off the screen with the window, which the notice speaks of', async () => {
            const editor = addEditor();
            const notice = { close: vi.fn(), update: vi.fn(() => notice) };
            showToast.mockReturnValueOnce(notice);
            box['mpd.service'].cpu_affinity = '3';
            apiPost.mockResolvedValueOnce({ valid: true });
            await makeEl([MPD])._saveProperties(MPD, typed, false);
            expect(notice.close).not.toHaveBeenCalled();
            editor.dispatchEvent(new CustomEvent('editor-closed'));
            expect(notice.close).toHaveBeenCalledTimes(1);
        });
    });

    describe('a refused save, corrected in the same window', () => {
        const save = (editor, properties) => {
            editor.dispatchEvent(new CustomEvent('save', { detail: { service: MPD, properties, apply_immediately: true } }));
            return settled();
        };

        it('is sent again, and closes the window once it goes through', async () => {
            // Heard once only, the second save did nothing, without a word.
            const editor = addEditor();
            const el = makeEl([MPD]);
            el._saveProperties = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
            await edit(el, 'mpd');
            await save(editor, { nice: -50 });
            expect(editor.close).not.toHaveBeenCalled();
            await save(editor, { nice: -5 });
            expect(el._saveProperties.mock.calls.map(([, properties]) => properties.nice)).toEqual([-50, -5]);
            expect(editor.close).toHaveBeenCalledTimes(1);
        });

        it('is sent once, however many windows were opened before', async () => {
            const editor = addEditor();
            const el = makeEl([MPD, AIRPLAY]);
            el._saveProperties = vi.fn().mockResolvedValue(true);
            await edit(el, 'airplay');
            await edit(el, 'mpd');
            await save(editor, { nice: -5 });
            expect(el._saveProperties).toHaveBeenCalledTimes(1);
        });

        it.each(['refused by the core', 'changed elsewhere'])('takes its notice off the screen: %s', async (why) => {
            // An error or a warning stays until it is closed: it stood beside the success.
            const notice = () => { const handle = { close: vi.fn(), update: vi.fn(() => handle) }; return handle; };
            const [first, second] = [notice(), notice()];
            showToast.mockReturnValueOnce(first).mockReturnValueOnce(second);
            const el = makeEl([MPD]);
            if (why === 'changed elsewhere') box['mpd.service'].nice = -3;
            apiPost.mockImplementation(async (path) => {
                if (path.endsWith('/validate')) return { valid: true };
                throw Object.assign(new Error('400'), { status: 400, detail: 'refused' });
            });
            expect(await el._saveProperties(MPD, { nice: -5 }, true)).toBe(false);
            expect(first.update).toHaveBeenCalledTimes(1);
            expect(first.close).not.toHaveBeenCalled();
            await el._saveProperties(MPD, { nice: -5 }, true);
            expect(first.close).toHaveBeenCalledTimes(1);
            expect(second.close).not.toHaveBeenCalled();
        });

        /** A save the core refuses, leaving these settings in place. */
        async function refused(inPlace) {
            const editor = addEditor();
            const el = makeEl([MPD]);
            const listed = { ...MPD, properties: inPlace };
            el._loadServices = vi.fn(async () => { el.services = [listed]; });
            const notice = { close: vi.fn(), update: vi.fn(() => notice) };
            showToast.mockReturnValueOnce(notice);
            apiPost.mockResolvedValueOnce({ valid: true })
                .mockRejectedValueOnce(Object.assign(new Error('400'), { status: 400, detail: 'refused' }));
            expect(await el._saveProperties(MPD, { nice: -5, cpu_affinity: '2' }, false)).toBe(false);
            return { editor, listed, notice };
        }

        it('starts from the settings the core kept', async () => {
            // The core keeps them when the service did not start before either: the next
            // save would take the user's own settings for a change made elsewhere.
            const { editor, listed } = await refused({ nice: -5, cpu_affinity: '2' });
            expect(editor.drawOver.mock.calls).toEqual([[listed]]);
        });

        it('is left alone when the core put the previous settings back: the user may be typing in it', async () => {
            const { editor } = await refused({ ...MPD.properties });
            expect(editor.drawOver).not.toHaveBeenCalled();
        });

        it('keeps the core\'s word on the screen once closed: it is still true', async () => {
            const { editor, notice } = await refused({ ...MPD.properties });
            editor.dispatchEvent(new CustomEvent('editor-closed'));
            expect(notice.close).not.toHaveBeenCalled();
        });
    });

    describe('the cards', () => {
        const readUnits = () => apiGet.mock.calls.map(([path]) => path.split('/')[2]);

        it('are read again each time the tab is shown, not on another change of the context', async () => {
            const el = makeEl([MPD, AIRPLAY]);
            el._handleTabChanged({ active: 'systemd' });
            await settled();
            box['mpd.service'].nice = -3;
            el._handleTabChanged({ active: 'systemd' });   // the theme, or the connection
            await settled();
            expect(readUnits()).toEqual(['mpd.service', 'shairport-sync.service']);
            el._handleTabChanged({ active: 'dashboard' });
            await settled();
            expect(apiGet).toHaveBeenCalledTimes(2);
            el._handleTabChanged({ active: 'systemd' });
            await settled();
            expect(apiGet).toHaveBeenCalledTimes(4);
            expect(el.services[0].properties.nice).toBe(-3);
            expect(el._loadServices).not.toHaveBeenCalled();   // it hides them while it reads
        });

        it('are read again when the app is shown again, on this tab only', async () => {
            const el = new AgSystemdPage();
            el.services = [MPD];
            el.connectedCallback();
            const [event, shown] = EventEmitter.on.mock.calls[0];
            expect(event).toBe('app-visible');
            shown('dashboard');
            await settled();
            expect(apiGet).not.toHaveBeenCalled();
            shown('systemd');
            await settled();
            expect(readUnits()).toEqual(['mpd.service']);
            el.disconnectedCallback();
            expect(EventEmitter.off).toHaveBeenCalledWith('app-visible', shown);
        });

        it('stay as they are when one of them cannot be read', async () => {
            const el = makeEl([MPD, AIRPLAY]);
            const listed = el.services;
            apiGet.mockResolvedValueOnce({ properties: { nice: -3 } }).mockRejectedValueOnce(new Error('Failed to fetch'));
            const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
            await el._readAgain();
            expect(el.services).toBe(listed);
            expect(said).toHaveBeenCalledTimes(1);
            said.mockRestore();
        });

        it('keep what a window read meanwhile, which is more recent', async () => {
            const el = makeEl([MPD]);
            const waiting = heldAnswers();
            const reading = el._readAgain();
            const later = { ...MPD, properties: { nice: -5 } };
            el._updateCard(later);
            waiting['mpd.service'].answer({ nice: -10 });
            await reading;
            expect(el.services).toEqual([later]);
        });

        it('are all asked for when there is none yet, or when an error stands in their place', async () => {
            const none = makeEl();
            await none._readAgain();
            expect(none._loadServices).toHaveBeenCalledTimes(1);
            // Read without it, they stayed behind "Unable to connect to server".
            const hidden = Object.assign(makeEl([MPD]), { servicesFetch: { error: 'Unable to connect to server.' } });
            await hidden._readAgain();
            expect(hidden._loadServices).toHaveBeenCalledTimes(1);
            expect(apiGet).not.toHaveBeenCalled();
        });

        it.each([
            ['the context has told the tab: it started the reading', 'systemd', 0],
            ['it has not', null, 1],
        ])('are read once when the app opens on this tab: %s', async (_case, tab, times) => {
            AppState.currentTab = 'systemd';
            const el = Object.assign(new AgSystemdPage(), { _tab: tab, updateComplete: Promise.resolve() });
            el._loadServices = vi.fn();
            el.connectedCallback();
            await settled();
            expect(el._loadServices).toHaveBeenCalledTimes(times);
        });
    });
});
