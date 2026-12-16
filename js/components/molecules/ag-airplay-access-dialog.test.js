/**
 * Unit tests for ag-airplay-access-dialog.js.
 *
 * Covers:
 * - a code: asked for as the dialog opens, sent, kept — the requests and what follows
 * - a code refused, late or not a code: what the dialog offers then
 * - dismissing: the pairing under way is ended, an answer for an earlier opening dropped
 * - a password: kept, refused, and never dismissed while on its way
 * - render: the field each asks for, and the footer's buttons
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('lit', () => ({
    LitElement: class { connectedCallback() {} disconnectedCallback() {} addController() {} },
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));
vi.mock('lit/directives/keyed.js', () => ({ keyed: (key, value) => ({ keyed: key, value }) }));
vi.mock('../../api.js', () => ({ apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));
vi.mock('../organisms/ag-modal.js', () => ({}));

import { apiPost, apiPut, apiDelete } from '../../api.js';
import { AgAirPlayAccessDialog } from './ag-airplay-access-dialog.js';

const TV = { id: 'D2C23D4888AD', friendly_name: 'AD TV', access: 'pin' };
const BOX = { id: 'B827EB000001', friendly_name: 'Kitchen', access: 'password' };

/** Recursively stringify a Lit template tree. */
function str(tpl) {
    if (tpl == null) return '';
    if (Array.isArray(tpl)) return tpl.map(str).join('');
    if (typeof tpl !== 'object') return String(tpl);
    if ('keyed' in tpl) return str(tpl.value);
    const parts = tpl.strings ?? [];
    const vals  = tpl.values ?? [];
    let out = '';
    parts.forEach((s, i) => { out += s; if (i < vals.length) out += str(vals[i]); });
    return out;
}

/** A dialog for a speaker, its events kept. */
function makeEl(speaker) {
    const el = new AgAirPlayAccessDialog();
    el.speaker = speaker;
    el.events = [];
    el.dispatchEvent = (e) => { el.events.push([e.type, e.detail]); return true; };
    return el;
}

/** Open it, as Lit would on `show` turning true. */
function open(el) {
    el.show = true;
    el.willUpdate(new Map([['show', false]]));
}

/** Let the requests started settle. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** An error as api.js throws it. */
function failure(status, detail, validationErrors) {
    const e = new Error(detail);
    Object.assign(e, { status, detail });
    if (validationErrors) e.validationErrors = validationErrors;
    return e;
}

beforeEach(() => {
    vi.clearAllMocks();
    apiPost.mockResolvedValue({ ok: true });
    apiPut.mockResolvedValue({ ok: true });
    apiDelete.mockResolvedValue(null);
});

describe('a code', () => {
    it('is asked for as the dialog opens, once, and never retried', async () => {
        const el = makeEl(TV);
        open(el);
        expect(el._step).toBe('asking');
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(apiPost).toHaveBeenCalledWith('/airplay-renderer/D2C23D4888AD/pairing', {}, false);
        await settle();
        expect(el._step).toBe('code');
    });

    it('typed and accepted, the box holds the pairing', async () => {
        const el = makeEl(TV);
        open(el);
        await settle();
        el._value = '1234';
        el._submit();
        expect(el._step).toBe('sending');
        await settle();
        expect(apiPost).toHaveBeenLastCalledWith(
            '/airplay-renderer/D2C23D4888AD/pairing/submit', { code: '1234' }, false);
        expect(el.events).toEqual([['access-granted', { id: 'D2C23D4888AD' }]]);
        // Kept: dismissing now ends nothing on the speaker.
        el._cancel();
        expect(apiDelete).not.toHaveBeenCalled();
    });

    it('nothing typed, nothing is sent', async () => {
        const el = makeEl(TV);
        open(el);
        await settle();
        el._value = '   ';
        el._submit();
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(el._step).toBe('code');
    });

    it('refused, the pairing has ended: the reason, and a new code on Try again', async () => {
        const el = makeEl(TV);
        open(el);
        await settle();
        apiPost.mockRejectedValueOnce(failure(422, 'The AirPlay speaker did not accept the code'));
        el._value = '9999';
        el._submit();
        await settle();
        expect(el._step).toBe('failed');
        expect(el._error).toBe('The AirPlay speaker did not accept the code');
        expect(str(el._renderFooter())).toContain('Try again');
        el._submit();
        expect(apiPost).toHaveBeenLastCalledWith('/airplay-renderer/D2C23D4888AD/pairing', {}, false);
        await settle();
        expect(el._step).toBe('code');
        expect(el._error).toBe('');
    });

    it('not a code, the speaker still waits for one: the field stays', async () => {
        const el = makeEl(TV);
        open(el);
        await settle();
        apiPost.mockRejectedValueOnce(failure(422, 'body.code: not a code', [{ loc: ['body', 'code'] }]));
        el._value = 'abcd';
        el._submit();
        await settle();
        expect(el._step).toBe('code');
        expect(el._error).toBe('Type the code AD TV shows.');
        el._cancel();
        expect(apiDelete).toHaveBeenCalledWith('/airplay-renderer/D2C23D4888AD/pairing', false);
    });

    it('a speaker that shows no code says why, and leaves nothing to end', async () => {
        apiPost.mockRejectedValueOnce(failure(503, 'The AirPlay speaker did not show a code in 30 s'));
        const el = makeEl(TV);
        open(el);
        await settle();
        expect(el._step).toBe('failed');
        expect(el._error).toBe('The AirPlay speaker did not show a code in 30 s');
        el._cancel();
        expect(apiDelete).not.toHaveBeenCalled();
        expect(el.events).toEqual([['access-close', null]]);
    });
});

describe('dismissing', () => {
    it('ends the pairing under way, so that the code leaves the speaker\'s screen', async () => {
        const el = makeEl(TV);
        open(el);
        await settle();
        el._cancel();
        expect(apiDelete).toHaveBeenCalledWith('/airplay-renderer/D2C23D4888AD/pairing', false);
        expect(el.events).toEqual([['access-close', null]]);
    });

    it('drops the answer of an earlier opening', async () => {
        let answer;
        apiPost.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
        const el = makeEl(TV);
        open(el);
        el._cancel();                      // while the speaker is asked for its code
        expect(apiDelete).toHaveBeenCalledTimes(1);
        el.show = false;
        el.willUpdate(new Map([['show', true]]));
        answer({ ok: true });
        await settle();
        expect(el._step).toBeNull();       // closed: no field opens for nobody
    });

    it('a new opening starts from nothing', async () => {
        const el = makeEl(BOX);
        open(el);
        el._value = 'typed then dismissed';
        el._error = 'old';
        el._cancel();
        el.show = false;
        el.willUpdate(new Map([['show', true]]));
        open(el);
        expect(el._value).toBe('');
        expect(el._error).toBe('');
        expect(el._step).toBe('password');
    });
});

describe('a password', () => {
    it('is asked for with no request, then kept, never retried', async () => {
        const el = makeEl(BOX);
        open(el);
        expect(el._step).toBe('password');
        expect(apiPost).not.toHaveBeenCalled();
        el._value = 'bench-pw-7';
        el._submit();
        expect(el._step).toBe('saving');
        await settle();
        expect(apiPut).toHaveBeenCalledWith('/airplay-renderer/B827EB000001/password',
            { password: 'bench-pw-7' }, false);
        expect(el.events).toEqual([['access-granted', { id: 'B827EB000001' }]]);
    });

    it('refused, the field stays with the reason', async () => {
        apiPut.mockRejectedValueOnce(failure(500, 'The password could not be kept'));
        const el = makeEl(BOX);
        open(el);
        el._value = 'x';
        el._submit();
        await settle();
        expect(el._step).toBe('password');
        expect(el._error).toBe('The password could not be kept');
        expect(el.events).toEqual([]);
    });

    it('a control character is said in words, not as the field list', async () => {
        apiPut.mockRejectedValueOnce(failure(422, 'body.password: …', [{ loc: ['body', 'password'] }]));
        const el = makeEl(BOX);
        open(el);
        el._value = 'a\tb';
        el._submit();
        await settle();
        expect(el._error).toBe('A password holds no line break or tab.');
    });

    it('on its way, it is waited for: the box would keep it unannounced', () => {
        apiPut.mockImplementationOnce(() => new Promise(() => {}));
        const el = makeEl(BOX);
        open(el);
        el._value = 'x';
        el._submit();
        el._cancel();
        expect(el.events).toEqual([]);
        expect(apiDelete).not.toHaveBeenCalled();
        expect(str(el._renderFooter())).toMatch(/secondary"\s*\?disabled=true/);
    });
});

describe('render', () => {
    it('a code: a numeric field, nothing to fill it from', async () => {
        const el = makeEl(TV);
        open(el);
        await settle();
        const body = str(el._renderBody());
        expect(body).toContain('Code shown on AD TV');
        expect(body).toContain('inputmode="numeric"');
        expect(body).toContain('autocomplete="off"');
        expect(str(el.render())).toContain('Pair with AD TV');
        expect(str(el._renderFooter())).toContain('Pair');
    });

    it('while the speaker is asked, it says so, with no field', () => {
        apiPost.mockImplementationOnce(() => new Promise(() => {}));
        const el = makeEl(TV);
        open(el);
        const body = str(el._renderBody());
        expect(body).toContain('Asking AD TV to show a code');
        expect(body).not.toContain('<input');
        // Nothing is sent yet: Pair waits, greyed — "Pairing…" is for the code on its way.
        const footer = str(el._renderFooter());
        expect(footer).toMatch(/primary"\s*\?disabled=true[\s\S]*>Pair</);
        expect(footer).not.toContain('Pairing…');
    });

    it('the code on its way: Pairing…', async () => {
        const el = makeEl(TV);
        open(el);
        await settle();
        apiPost.mockImplementationOnce(() => new Promise(() => {}));
        el._value = '1234';
        el._submit();
        expect(str(el._renderFooter())).toContain('Pairing…');
    });

    it('a password: hidden, never filled with the box\'s own sign-in, the core\'s limit', () => {
        const el = makeEl(BOX);
        open(el);
        const body = str(el._renderBody());
        expect(body).toContain('type="password"');
        expect(body).toContain('autocomplete="new-password"');
        expect(body).toContain('maxlength=128');
        expect(body).toContain('Password set on Kitchen');
        expect(str(el._renderFooter())).toContain('Save');
    });

    it('the main button waits for something typed', () => {
        const el = makeEl(BOX);
        open(el);
        expect(str(el._renderFooter())).toMatch(/primary"\s*\?disabled=true/);
        el._value = 'x';
        expect(str(el._renderFooter())).toMatch(/primary"\s*\?disabled=false/);
    });

    it('an error is announced', async () => {
        apiPost.mockRejectedValueOnce(failure(503, 'not installed'));
        const el = makeEl(TV);
        open(el);
        await settle();
        expect(str(el._renderBody())).toMatch(/role="alert">not installed/);
    });

    it('no speaker, nothing', () => {
        expect(makeEl(null).render()).toBeNull();
    });

    it.each([[BOX, 'Password for Kitchen'], [TV, 'Pair with AD TV']])(
        'closed by a parent that clears its speaker, the modal stays drawn, closed (%#)',
        (speaker, heading) => {
            // Removed instead, ag-modal would never see `show` turn false, and the focus
            // would not go back to what opened it.
            const el = makeEl(speaker);
            open(el);
            el.speaker = null;
            el.show = false;
            el.willUpdate(new Map([['show', true]]));
            const out = str(el.render());
            expect(out).toContain('<ag-modal');
            expect(out).toMatch(/\?show=false/);
            expect(out).toContain(heading);  // the last speaker, as it was asked for
        });
});
