import { API_BASE_URL } from './core/config.js';
import { AppState, updateConnectionStatus } from './common.js';
import { getAuthToken, fetchInSession, fetchJsonInSession } from './auth.js';

// =====================
// API UTILITIES
// =====================

import { getUserFriendlyError } from './ui-helpers.js';
import { throwForStatus, readJson, isRetryableFailure } from './net-errors.js';

/**
 * Retry API call with exponential backoff
 * @param {string} endpoint - API endpoint
 * @param {object} options - Fetch options
 * @param {number} maxRetries - Maximum retry attempts (default: 3)
 * @returns {Promise} - API response
 */
export async function apiCallWithRetry(endpoint, options = {}, maxRetries = 3) {
    let lastError;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            return await apiCall(endpoint, options);
        } catch (error) {
            lastError = error;

            // Only a transport failure the device has not already settled is worth a second
            // try. "No status" used to stand in for that: it also matched a 200 whose body was
            // not JSON, replayed three times for nothing. And the service worker's offline
            // answer is final — retrying it three times per call, from every poller on the
            // page, is what the installed app did to a switched-off box.
            if (!isRetryableFailure(error)) {
                throw error;
            }

            // Last attempt, throw the error
            if (attempt === maxRetries - 1) {
                throw error;
            }

            // Exponential backoff: 1s, 2s, 4s
            const delay = Math.pow(2, attempt) * 1000;
            // Exponential backoff retry

            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }

    throw lastError;
}

/**
 * The words the core refuses a Pro feature with on a box without Pro — modules/license/
 * router.py, require_full_license: "Full license required. …", "This license ended on …
 * Renew it …", "This license has ended. …"; and a play it refuses for want of Pro,
 * core/playback_output.py RefusedWithoutPro: "… or activate a license." No other 403 of
 * the core names the licence (core/jwt_handler.py: tokens, sessions, administrators, guests).
 */
const LICENCE_REFUSAL = /\blicen[cs]e\b/i;

/**
 * Hear a refusal of the core for want of Pro: the licence this tab holds is out of date —
 * a trial that ended, a licence removed from another device. It is asked for again (the
 * tab bar listens to `ag:license-changed`), so the padlocks follow instead of every
 * refusal reading as a failure (review, 2026-10-15).
 *
 * @param {{status?: number, detail?: string|null}} error - As throwForStatus builds it.
 */
function noticeLicenceRefusal(error) {
    if (error?.status === 403 && LICENCE_REFUSAL.test(error.detail ?? '')) {
        window.dispatchEvent(new CustomEvent('ag:license-changed'));
    }
}

export async function apiCall(endpoint, options = {}) {
    try {
        // Préparer les headers de base
        const headers = {
            'Content-Type': 'application/json',
            ...options.headers
        };

        // Ajouter le token JWT si disponible et si ce n'est pas une route publique
        const token = getAuthToken();
        if (token && !endpoint.startsWith('/auth/login')) {
            headers['Authorization'] = `Bearer ${token}`;
        }

        const fetchOptions = {
            ...options,
            headers
        };

        // The transport tag is set inside fetchOrNetworkError and nowhere wider: the catch at
        // the bottom of this function also covers onSuccess-style code in callers, so
        // classifying there would call a caller's TypeError a dead network.
        // Through the session: a refused session is ended here (auth.js, fetchInSession).
        const response = await fetchInSession(`${API_BASE_URL}${endpoint}`, fetchOptions);

        // One error shape for every caller — status, a string detail or null, the 422 field
        // list under validationErrors. This used to be built here with its own rules; see
        // throwForStatus for why the rules must be the same everywhere.
        if (!response.ok) await throwForStatus(response);

        // 204 No Content / 205 Reset Content — no body to parse.
        if (response.status === 204 || response.status === 205) return null;
        return await readJson(response);
    } catch (error) {
        console.error(`API Error [${endpoint}] on ${API_BASE_URL}:`, error);
        noticeLicenceRefusal(error);
        // Add visual feedback for connection failure if on profiles tab
        if (AppState && AppState.currentTab === 'profiles' && !AppState.connected) {
            if (typeof updateConnectionStatus === 'function') {
                updateConnectionStatus(false);
            }
        }
        throw error;
    }
}

/**
 * Build an absolute URL to an event stream of the core, carrying the session as
 * `token`: `EventSource` cannot send a header, and the core reads the session from
 * the address of its event streams only (core/auth.py, `require_session`).
 *
 * @param {string} path - Endpoint path (must start with `/`).
 * @param {object} [extraParams] - Additional query params (string values).
 * @returns {string|null} Absolute URL, or null without a session — callers must not
 *     connect in that case.
 */
export function buildAuthedUrl(path, extraParams = {}) {
    // No session → no URL at all. A bare URL here handed EventSource a guaranteed 401 to
    // reconnect against for the life of the tab; callers treat null as "do not connect",
    // which the client can afford and the box cannot.
    const token = getAuthToken();
    if (!token) return null;
    const url = new URL(`${API_BASE_URL}${path}`, window.location.origin);
    url.searchParams.append('token', token);
    for (const [k, v] of Object.entries(extraParams)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.append(k, v);
    }
    return url.toString();
}

export async function apiGet(endpoint, retry = true) {
    if (retry) {
        return apiCallWithRetry(endpoint, { method: 'GET' });
    }
    return apiCall(endpoint, { method: 'GET' });
}

export async function apiPost(endpoint, data = {}, retry = true) {
    const options = {
        method: 'POST',
        body: JSON.stringify(data)
    };

    if (retry) {
        return apiCallWithRetry(endpoint, options);
    }
    return apiCall(endpoint, options);
}

export async function apiPut(endpoint, data = {}, retry = true) {
    const options = {
        method: 'PUT',
        body: JSON.stringify(data),
    };
    if (retry) {
        return apiCallWithRetry(endpoint, options);
    }
    return apiCall(endpoint, options);
}

export async function apiDelete(endpoint, retry = true) {
    const options = { method: 'DELETE' };
    if (retry) {
        return apiCallWithRetry(endpoint, options);
    }
    return apiCall(endpoint, options);
}

export async function apiUpload(endpoint, file) {
    const formData = new FormData();
    formData.append('file', file);

    try {
        const headers = {};
        const token = getAuthToken();
        if (token && !endpoint.startsWith('/auth/login')) {
            headers['Authorization'] = `Bearer ${token}`;
        }

        return await fetchJsonInSession(`${API_BASE_URL}${endpoint}`, {
            method: 'POST',
            headers,
            body: formData
        });
    } catch (error) {
        console.error('Upload error:', error);
        throw error;
    }
}

// Global attachment for legacy code
if (typeof window !== 'undefined') {
    window.getUserFriendlyError = getUserFriendlyError;
    // other window API properties can remain unassigned until common logic is removed,
    // or we can assign them:
    window.apiCall = apiCall;
    window.apiCallWithRetry = apiCallWithRetry;
    window.apiGet = apiGet;
    window.apiPost = apiPost;
    window.apiUpload = apiUpload;
}
