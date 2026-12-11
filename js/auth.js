/**
 * @module Auth
 * @description Module de gestion de l'authentification JWT côté client
 */

import { API_BASE_URL, IS_TEST_ENV } from './core/config.js';
import { fetchJson, fetchOrNetworkError, readJson, throwForStatus } from './net-errors.js';
import { sessionEnded } from './core/credentials.js';

// =====================
// AUTH STATE
// =====================

const AuthState = {
    token: null,
    user: null,
    isAuthenticated: false,
    tokenExpiry: null,
    // Where this tab's session lives: localStorage (persistent, shared by the tabs of
    // the browser) or sessionStorage (this tab's own). Another tab may since have put
    // another account's session in localStorage.
    storage: null
};

// =====================
// STORAGE KEYS
// =====================

const AUTH_STORAGE_KEYS = {
    TOKEN: 'jwt_token',
    USER: 'jwt_user',
    EXPIRY: 'jwt_expiry'
};

// =====================
// AUTH UTILITIES
// =====================

/**
 * Helper to get either localStorage or sessionStorage
 * @returns {Storage}
 */
function getStorage(persistent = true) {
    return persistent ? localStorage : sessionStorage;
}

/**
 * Initialise l'état d'authentification
 * Checks both storage types (localStorage for persistent, sessionStorage for session-only)
 */
function initAuth() {
    // Check localStorage first (persistent preference)
    let token = localStorage.getItem(AUTH_STORAGE_KEYS.TOKEN);
    let userStr = localStorage.getItem(AUTH_STORAGE_KEYS.USER);
    let expiry = localStorage.getItem(AUTH_STORAGE_KEYS.EXPIRY);

    let storage = localStorage;

    // If not found, check sessionStorage
    if (!token) {
        storage = sessionStorage;
        token = sessionStorage.getItem(AUTH_STORAGE_KEYS.TOKEN);
        userStr = sessionStorage.getItem(AUTH_STORAGE_KEYS.USER);
        expiry = sessionStorage.getItem(AUTH_STORAGE_KEYS.EXPIRY);
    }

    if (token && userStr && expiry) {
        const expiryDate = new Date(expiry);
        const now = new Date();

        // Vérifier si le token n'est pas expiré
        if (expiryDate > now) {
            AuthState.token = token;
            try { AuthState.user = JSON.parse(userStr); } catch { clearAuth(); return false; }
            AuthState.tokenExpiry = expiryDate;
            AuthState.isAuthenticated = true;
            AuthState.storage = storage;

            applyRoleClass();
            return true;
        } else {
            clearAuth();
        }
    }

    return false;
}

/**
 * Sauvegarde l'authentification
 * @param {string} token - JWT token
 * @param {object} user - Informations utilisateur
 * @param {number} expiresInHours - Durée de validité en heures
 * @param {boolean} persistent - Si la session doit être persistante
 */
function saveAuth(token, user, expiresInHours = 12, persistent = true) {
    const expiry = new Date();
    expiry.setHours(expiry.getHours() + expiresInHours);

    // PWA standalone mode has no persistent session concept — always use localStorage
    const isPWA = window.matchMedia('(display-mode: standalone)').matches;
    const storage = getStorage(persistent || isPWA);
    
    // Clear other storage to avoid conflicts
    const otherStorage = getStorage(!persistent);
    otherStorage.removeItem(AUTH_STORAGE_KEYS.TOKEN);
    otherStorage.removeItem(AUTH_STORAGE_KEYS.USER);
    otherStorage.removeItem(AUTH_STORAGE_KEYS.EXPIRY);

    storage.setItem(AUTH_STORAGE_KEYS.TOKEN, token);
    storage.setItem(AUTH_STORAGE_KEYS.USER, JSON.stringify(user));
    storage.setItem(AUTH_STORAGE_KEYS.EXPIRY, expiry.toISOString());

    AuthState.token = token;
    AuthState.user = user;
    AuthState.tokenExpiry = expiry;
    AuthState.isAuthenticated = true;
    AuthState.storage = storage;

    applyRoleClass();
}

/**
 * Efface l'authentification des deux types de stockage.
 *
 * The page to come back to after signing in (`redirect_after_login`) is left alone:
 * a session that expired is dropped here — by initAuth() on the sign-in page, among
 * others — and the destination saved as the reader was sent there must survive it, to
 * be read once signed in again. It went with the session, and an expired session
 * brought the reader back to the root. Only a sign-out forgets it (logout()).
 */
function clearAuth() {
    for (const storage of [localStorage, sessionStorage]) dropStoredSession(storage);
    forgetSession();
}

/**
 * Remove the session a storage holds.
 * @param {Storage} storage - localStorage or sessionStorage.
 */
function dropStoredSession(storage) {
    storage.removeItem(AUTH_STORAGE_KEYS.TOKEN);
    storage.removeItem(AUTH_STORAGE_KEYS.USER);
    storage.removeItem(AUTH_STORAGE_KEYS.EXPIRY);
}

/**
 * Drop this tab's session from memory, leaving the storages as they are.
 */
function forgetSession() {
    AuthState.token = null;
    AuthState.user = null;
    AuthState.tokenExpiry = null;
    AuthState.isAuthenticated = false;
    AuthState.storage = null;

    applyRoleClass();
}

/**
 * The account a storage holds a session for.
 * @param {?Storage} storage - localStorage or sessionStorage.
 * @returns {?Object} Its user, or null when it holds none (or an unreadable one).
 */
function storedUser(storage) {
    try { return JSON.parse(storage?.getItem(AUTH_STORAGE_KEYS.USER) || 'null'); } catch { return null; }
}

/**
 * Whether a storage holds a session of this tab's account.
 * @param {?Storage} storage - localStorage or sessionStorage.
 * @returns {boolean}
 */
function holdsThisAccount(storage) {
    const user = storedUser(storage);
    return Boolean(user && AuthState.user && user.username === AuthState.user.username);
}

/**
 * End in this tab a session the core no longer accepts — expired, or ended because
 * the account changed (a new password, a new role, disabled, deleted) — and send the
 * user to the sign-in page, which brings them back here afterwards.
 *
 * Only while the token refused is still the one the tab's storage keeps: a request
 * sent before the token was replaced — by this tab, or by another tab sharing its
 * storage — is refused for the old one, and the session goes on with the new, taken
 * up here with the account's role and expiry as they now are. Never another
 * account's: a session another tab signed in since, in the storage the tabs share, is
 * neither taken up nor erased — the tab's own session ends, the other stays.
 * @param {string} [rejectedToken] - The token the refused request carried.
 */
function endSession(rejectedToken) {
    const storage = AuthState.storage;
    const kept = storage?.getItem(AUTH_STORAGE_KEYS.TOKEN);
    if (rejectedToken && kept && kept !== rejectedToken && holdsThisAccount(storage)) {
        if (AuthState.token !== kept) {
            // Replaced by another tab: take it up, and let the streams reconnect with it.
            AuthState.token = kept;
            AuthState.user = storedUser(storage);
            AuthState.tokenExpiry = new Date(storage.getItem(AUTH_STORAGE_KEYS.EXPIRY));
            applyRoleClass();
            window.dispatchEvent(new CustomEvent('ag-session-token-replaced'));
        }
        return;
    }
    if (!rejectedToken || !storage) {
        clearAuth();
    } else {
        // The refused session is erased where this tab kept it, and only there: the
        // other storage, or this one once another account signed in, is not this tab's.
        if (!kept || kept === rejectedToken) dropStoredSession(storage);
        forgetSession();
    }
    requireAuth();
}

/**
 * Swap the session token for the one the core issued to replace it, keeping the
 * rest of the session as it is: same user, same storage, same expiry. An admin
 * who changes their own password ends their own sessions with the others, and the
 * core hands back a token for the one the change was made from.
 *
 * Announced with an `ag-session-token-replaced` event on window: a stream opened
 * with the old token (sse.js) reconnects with the new one — reconnecting on its own
 * with the old, it would be refused: the core admits a stream only with a current
 * session (core/auth.py).
 * @param {string} token - Replacement JWT.
 */
function replaceToken(token) {
    // Only where this tab's session lives, and only while it is still this account's
    // there: another tab may have signed another account in since.
    if (holdsThisAccount(AuthState.storage)) {
        AuthState.storage.setItem(AUTH_STORAGE_KEYS.TOKEN, token);
    }
    AuthState.token = token;
    window.dispatchEvent(new CustomEvent('ag-session-token-replaced'));
}

/**
 * Send a request that carries this device's session, and end the session here when
 * the core answers that it no longer accepts it (see `sessionEnded`). Every request
 * that sends the token goes through it: the API calls, the uploads, the passkey
 * registration.
 * @param {string} url - Full URL.
 * @param {RequestInit} options - Its `headers` a plain object, `Authorization` included when sent.
 * @returns {Promise<Response>} The response, whatever its status.
 */
async function fetchInSession(url, options) {
    const response = await fetchOrNetworkError(url, options);
    const sent = options.headers?.Authorization;
    if (sessionEnded(response, sent)) endSession(sent.replace(/^Bearer\s+/i, ''));
    return response;
}

/**
 * `fetchInSession`, then the JSON body — or the error the status calls for.
 * @param {string} url - Full URL.
 * @param {RequestInit} options - As for `fetchInSession`.
 * @returns {Promise<any>}
 */
async function fetchJsonInSession(url, options) {
    const response = await fetchInSession(url, options);
    if (!response.ok) await throwForStatus(response);
    return readJson(response);
}

/** At most one session check this often while live streams keep failing. */
const STREAM_SESSION_CHECK_MS = 30_000;
let streamSessionCheckedAt = 0;
/** @type {Promise<void>|null} The check under way, shared by every stream that failed. */
let streamSessionCheck = null;

/**
 * A live stream failed: find out whether the core refused its session, and end it if so.
 *
 * An EventSource never shows the status it was refused with: a session the core no longer
 * accepts and a box out of reach look alike, and the stream retries either way — against
 * an ended session for as long as the tab lives, without sending anyone to sign in
 * (measured 2026-12-10: a 401 every 30 s). A session past its expiry ends here at once,
 * with no request. Otherwise one request asks the core (`GET /auth/session`), through
 * `fetchInSession`, which ends a session the core refuses. One check at a time, and none
 * within `STREAM_SESSION_CHECK_MS` of the last the core accepted: streams that keep
 * failing for another reason cost one request every 30 s. A check left without an answer
 * (a core restarting: the relay's 5xx, or no response) holds nothing off — the core that
 * comes back refuses the next stream, and that failure must be free to ask (measured
 * 2026-12-11: held off 30 s by the 500 of a restart, the refusals of the next 30 s were
 * ignored and sign-in came a minute late). A box out of reach then costs one request per
 * stream failure, at the pace of the streams' own retries.
 * @returns {Promise<void>} Settles once the check is done; never rejects.
 */
function checkSessionAfterStreamFailure() {
    const token = AuthState.isAuthenticated ? AuthState.token : null;
    if (!token) return Promise.resolve();
    if (AuthState.tokenExpiry && AuthState.tokenExpiry <= new Date()) {
        endSession(token);
        return Promise.resolve();
    }
    if (streamSessionCheck) return streamSessionCheck;
    if (Date.now() - streamSessionCheckedAt < STREAM_SESSION_CHECK_MS) return Promise.resolve();
    streamSessionCheck = fetchInSession(`${API_BASE_URL}/auth/session`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
    })
        // Accepted: the streams fail for another reason, ask again in 30 s. Refused:
        // fetchInSession has ended the session. Anything else, or out of reach: nothing
        // to conclude, the next failure asks again.
        .then((response) => { if (response.ok) streamSessionCheckedAt = Date.now(); }, () => {})
        .finally(() => { streamSessionCheck = null; });
    return streamSessionCheck;
}

/** Tabs only an admin may open — the one list the tab bar and the address both read. */
const ADMIN_TABS = new Set(['admin']);

/**
 * Whether the app may open a tab named in its address (`/#systemd`).
 *
 * Read when the app loads and when its `#` changes: it opened whatever the address
 * named, a tab hidden for this role included — a guest at /#admin, or an admin turned
 * guest brought back there by the page to come back to after signing in.
 *
 * @param {string} tabId - The tab named.
 * @param {string[]} knownTabs - The ids of the tabs the tab bar holds.
 * @returns {boolean} True for a tab that exists and that this role may see.
 */
function tabAllowed(tabId, knownTabs) {
    return knownTabs.includes(tabId) && (!ADMIN_TABS.has(tabId) || isAdmin());
}

/**
 * Applique ou retire la classe CSS selon le rôle (ex: guest)
 * Gère également la visibilité de l'onglet Admin
 */
function applyRoleClass() {
    if (document.body) {
        if (isGuest()) {
            document.body.classList.add('role-guest');
        } else {
            document.body.classList.remove('role-guest');
        }

        // Gérer la visibilité de l'onglet Admin
        const isAdminUser = isAdmin();
        const agTabs = document.querySelector('ag-tabs');
        if (agTabs) {
            customElements.whenDefined('ag-tabs').then(() => {
                for (const tab of ADMIN_TABS) agTabs.toggleTabVisibility(tab, isAdminUser);

                // Si l'utilisateur n'est plus admin mais est toujours sur l'onglet admin, on redirige.
                // selectTab — `_selectTab` never existed: this threw, and the reader stayed.
                if (!isAdminUser && window.AppState && ADMIN_TABS.has(window.AppState.currentTab)) {
                    agTabs.selectTab('profiles');
                }
            });
        }
    }

    // Emit event for lit components
    if (window.EventEmitter) {
        window.EventEmitter.emit('auth-changed', {
            isAuthenticated: AuthState.isAuthenticated,
            user: AuthState.user
        });
    }
}

/**
 * Vérifie si l'utilisateur est authentifié
 * @returns {boolean}
 */
function isAuthenticated() {
    if (!AuthState.isAuthenticated || !AuthState.token) {
        return false;
    }

    // Vérifier l'expiration
    const now = new Date();
    if (AuthState.tokenExpiry && AuthState.tokenExpiry <= now) {
        clearAuth();
        return false;
    }

    return true;
}

/**
 * Récupère les informations de l'utilisateur connecté
 * @returns {object|null}
 */
function getCurrentUser() {
    return AuthState.isAuthenticated ? AuthState.user : null;
}

/**
 * Vérifie si l'utilisateur a le rôle admin
 * @returns {boolean}
 */
function isAdmin() {
    return AuthState.isAuthenticated && AuthState.user?.role === 'admin';
}

/**
 * Vérifie si l'utilisateur a le rôle guest
 * @returns {boolean}
 */
function isGuest() {
    return AuthState.isAuthenticated && AuthState.user?.role === 'guest';
}

/**
 * Récupère le token JWT
 * @returns {string|null}
 */
function getAuthToken() {
    return AuthState.isAuthenticated ? AuthState.token : null;
}

// =====================
// API CALLS AVEC AUTH
// =====================

/**
 * Sign in with a password and store the session.
 * @param {string} username
 * @param {string} password
 * @returns {Promise<object>} The login response (token, username, role, expiry).
 */
async function login(username, password) {
    // /auth/login is one of the core's public paths: there is no session yet.
    // Transport is tagged and a refusal carries its status and a string detail — see
    // net-errors.js. Telling a refused password from an unreachable box by reading message
    // text is what made an offline machine accuse its owner.
    const data = await fetchJson(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
    });

    saveAuth(data.access_token, {
        username: data.username,
        role: data.role
    }, data.expires_in_hours, data.persistent_auth);

    return data;
}

/**
 * Logout utilisateur
 */
async function logout() {
    try {
        // Appeler l'API de logout (optionnel pour MVP)
        if (AuthState.token) {
            await fetch(`${API_BASE_URL}/auth/logout`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${AuthState.token}`
                }
            }).catch(() => {
                // Ignorer les erreurs de l'API logout
            });
        }
    } finally {
        // Toujours effacer la session locale — and the page to come back to: leaving on
        // purpose, the reader is not to be taken back there by the next sign-in.
        clearAuth();
        for (const storage of [localStorage, sessionStorage]) storage.removeItem('redirect_after_login');
    }
}

// =====================
// MIDDLEWARE POUR APPELS API
// =====================

/**
 * Note: L'injection du JWT token est faite dans common.js
 * directement via getAuthToken() pour éviter les problèmes de chargement
 */

/**
 * Rediriger vers login si non authentifié
 */
function requireAuth() {
    if (!isAuthenticated()) {
        // Bypass redirect in Storybook or Vitest environment to avoid breaking tests
        if (IS_TEST_ENV) {
            console.warn('⚠️ Authentication required but bypassed in Test/Storybook environment');
            return true;
        }

        // Where to come back once signed in, query and view (#…) included: takeRedirectAfterLogin()
        // reads it on the sign-in page. localStorage, as public/session-boot.js writes it.
        localStorage.setItem('redirect_after_login', window.location.pathname + window.location.search + window.location.hash);
        window.location.href = 'login.html';
        return false;
    }
    return true;
}

/**
 * Where to go once signed in: the page the session was lost on, its view included.
 *
 * Only a page of this box is followed. The address is read by the browser's own parser,
 * against this page's origin, and refused unless it stays on it — anything else
 * ("//host", "/\host", a scheme, or a tab or a line break the parser drops: "/\t/host"
 * reads as "//host") lands on the app's root, and so does the sign-in page itself,
 * which would only send the reader back to the form. The app page under its file name
 * is the root.
 *
 * @param {*} saved - What requireAuth() or public/session-boot.js wrote, or null.
 * @param {string} [origin=window.location.origin] - This page's origin.
 * @returns {string} A path on this box, query and `#view` kept: `/` when there is
 *   nothing to follow.
 */
function afterLoginDestination(saved, origin = window.location.origin) {
    if (typeof saved !== 'string' || !saved.startsWith('/')) return '/';
    let url;
    try {
        url = new URL(saved, origin);
    } catch {
        return '/';
    }
    if (url.origin !== origin || url.pathname === '/login.html') return '/';
    const path = url.pathname === '/index.html' ? '/' : url.pathname;
    return path + url.search + url.hash;
}

/**
 * Take the page to return to after signing in, and forget it.
 *
 * Read where requireAuth() and public/session-boot.js write it — localStorage. The
 * sign-in page used to look in sessionStorage, where nothing ever wrote it: the
 * destination was never read, and the key stayed behind.
 *
 * @returns {string} Where to go (see afterLoginDestination).
 */
function takeRedirectAfterLogin() {
    let saved = null;
    try {
        saved = localStorage.getItem('redirect_after_login');
        localStorage.removeItem('redirect_after_login');
    } catch {
        // Storage refused (a private mode): the root, as before.
    }
    return afterLoginDestination(saved);
}

/**
 * Rediriger vers dashboard si déjà authentifié (pour page login)
 */
function redirectIfAuthenticated() {
    if (isAuthenticated()) {
        // Signed in meanwhile — in another tab, say: the page to come back to is taken
        // here too, rather than left for the next sign-in of whichever tab comes next.
        window.location.href = takeRedirectAfterLogin();
        return true;
    }
    return false;
}



// =====================
// ES6 MODULE EXPORTS (Phase 2)
// =====================

/**
 * Export all authentication functions for ES6 module usage
 * Example: import { isGuest, getCurrentUser, logout } from './auth.js'
 */
export {
    AuthState,
    initAuth,
    saveAuth,
    clearAuth,
    endSession,
    replaceToken,
    fetchInSession,
    fetchJsonInSession,
    checkSessionAfterStreamFailure,
    isAuthenticated,
    getCurrentUser,
    isAdmin,
    isGuest,
    getAuthToken,
    login,
    logout,
    requireAuth,
    tabAllowed,
    afterLoginDestination,
    takeRedirectAfterLogin,
    redirectIfAuthenticated,
    applyRoleClass
};

