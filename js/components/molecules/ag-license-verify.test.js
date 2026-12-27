/**
 * Unit tests for ag-license-verify.js — what it answers for a key this box cannot use.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { apiPost } = vi.hoisted(() => ({ apiPost: vi.fn() }));
vi.mock('../../api.js', () => ({ apiGet: vi.fn(() => Promise.resolve(null)), apiPost }));

import { KEY_NOT_FOUND } from '../utils-lit.js';
import './ag-license-verify.js';

beforeEach(() => apiPost.mockReset());

describe('a key the licence server does not know for this box', () => {
    it('gets the sentence of the activation window: only support moves a licence', async () => {
        apiPost.mockResolvedValue({ valid: false, status: 'not_found' });
        const el = document.createElement('ag-license-verify');
        el._key = 'AG-1234-5678-9ABC-DEF0';

        await el._handleVerify();

        expect(el._error).toBe(KEY_NOT_FOUND);
        expect(el._result).toBeNull();
    });
});
