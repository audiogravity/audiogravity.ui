import { apiGet, buildAuthedUrl } from './api.js';
import { checkSessionAfterStreamFailure } from './auth.js';
import { throttle, AppState, EventEmitter } from './common.js';
import { showBoxNotice } from './core/box-notice.js';

// =====================
// SERVER-SENT EVENTS (SSE)
// =====================

// PERFORMANCE MONITOR DATA (Phase 3)
export const sseStats = {
    totalEvents: 0,
    eventsByType: {},
    lastEventTime: null,
    eventsInLastSecond: 0,
    startTime: Date.now()
};

// Reset EPS counter every second
let eventCountThisSecond = 0;
if (typeof window !== 'undefined') {
    setInterval(() => {
        sseStats.eventsInLastSecond = eventCountThisSecond;
        eventCountThisSecond = 0;
    }, 1000);
}

// WORKER INITIALIZATION (Phase 3 Optimization #5)
let sseWorker = null;

// The last machine reading of the stream now open, whoever was listening: a view that
// starts following the readings late (the top bar switched back on) shows it at once,
// instead of asking the core again — which answers a partial reading, with a CPU figure
// measured over the few milliseconds since the stream's last one. Only the stream's own
// readings are kept, and forgotten when it closes (updateConnectionStatus).
let lastSystemMetrics = null;

// A new session token (auth.js: replaceToken, or one another tab put in place)
// makes the open stream reconnect with it: left on the old one, the stream carried
// the ended session, and reconnecting on its own it would come back as no one — the
// core opens it without a user, and the Admin tab's online mark goes. A hidden tab
// has its stream closed (initVisibilityManager), which reopens it with the current
// token once the tab is shown: it is left alone here.
window.addEventListener('ag-session-token-replaced', () => {
    if (sseWorker && !document.hidden) connectSSE();
});

/**
 * Handle messages from the SSE Worker.
 *
 * Exported so a test can drive the real routing below. The wiring is where a
 * subscriber silently stops being fed: `services-metrics` had two subscribers
 * and no emitter for as long as the file existed, and every test that reached
 * the handlers by calling them directly passed anyway.
 *
 * @param {MessageEvent} e - a message from the SSE worker: `{ type, data, error }`.
 */
export function handleWorkerMessage(e) {
    const { type, data, error } = e.data;
    
    if (type === 'error') {
        console.error('SSE Worker Error:', error);
        updateConnectionStatus(false);
        // The worker retries every few seconds with the address it was given; refused or
        // out of reach, it cannot tell which. A session the core ended is ended here, and
        // the page goes to sign in instead of retrying for as long as it lives.
        checkSessionAfterStreamFailure();
        return;
    }

    if (type === 'open') {
        updateConnectionStatus(true);
        return;
    }

    if (type === 'disconnected') {
        updateConnectionStatus(false);
        return;
    }

    // Update Stats (Phase 3)
    const now = Date.now();
    sseStats.totalEvents++;
    sseStats.lastEventTime = now;
    sseStats.eventsByType[type] = (sseStats.eventsByType[type] || 0) + 1;
    eventCountThisSecond++;

    // Emit event for visualizers
    if (window.EventEmitter || EventEmitter) {
        (window.EventEmitter || EventEmitter).emit('sse-event-received', {
            type: type,
            data: data,
            timestamp: now
        });
    }

    // Route event to handlers
    switch (type) {
        case 'connected':
            updateConnectionStatus(true);
            AppState.connectionId = data.connection_id;
            break;
        case 'active_users':
            window.dispatchEvent(new CustomEvent('active_users_update', { detail: data }));
            break;
        case 'sysinfo':
            throttledStreamReading(data);
            break;
        case 'services_metrics':
            throttledServicesMetrics(data);
            break;
        case 'service_action':
            (window.EventEmitter || EventEmitter).emit('service-action', data);
            break;
        case 'profile_state':
            window.dispatchEvent(new CustomEvent('profile-state-update', { detail: data }));
            break;
        case 'package_state':
            window.dispatchEvent(new CustomEvent('package-state-update', { detail: data }));
            break;
        case 'package_log':
            window.dispatchEvent(new CustomEvent('package-log-update', { detail: data }));
            break;
        case 'packages_updated':
            window.dispatchEvent(new CustomEvent('packages_sync', { detail: data }));
            break;
        case 'sys_log':
            window.dispatchEvent(new CustomEvent('sys-log-update', { detail: data }));
            break;
        case 'profile_metrics':
            if (data.profile_id && data.metrics) {
                (window.EventEmitter || EventEmitter).emit('profile-metrics-update', data);
            }
            break;
        case 'latency_test_progress':
            (window.EventEmitter || EventEmitter).emit('latency-test-progress', data);
            break;
        case 'network_test_progress':
            (window.EventEmitter || EventEmitter).emit('network_test_progress', data);
            break;
        case 'audio_pipeline':
            window.dispatchEvent(new CustomEvent('audio-pipeline-update', { detail: data }));
            break;
        case 'renderer_status':
            window.dispatchEvent(new CustomEvent('renderer-status-update', { detail: data }));
            break;
        case 'cast_renderer_status':
            window.dispatchEvent(new CustomEvent('cast-renderer-status-update', { detail: data }));
            break;
        case 'airplay_renderer_status':
            window.dispatchEvent(new CustomEvent('airplay-renderer-status-update', { detail: data }));
            break;
        case 'roon_zones':
            window.dispatchEvent(new CustomEvent('roon-zones-update', { detail: data }));
            break;
        case 'usb_drive':
            // Whatever page is open: a drive plugged in or pulled out, and whether
            // it is mounted, in the core's own words.
            showBoxNotice(data, 'USB drive');
            break;
        case 'hqplayer_queue':
            // Whatever page is open: the tracks missing from HQPlayer's queue, known only
            // once it has been sent all of it — minutes after the play for a long list.
            // Sent again to a page that comes back: its toast shows once, but a queue left
            // open there may date from before those tracks left it.
            showBoxNotice(data, 'HQPlayer queue');
            window.dispatchEvent(new CustomEvent('hqplayer-queue-update'));
            break;
    }
}

// Create throttled wrappers once
// A machine reading from the stream: kept for whoever starts following late (a copy,
// taken before the listeners get the object), then handed on to the views.
const throttledStreamReading = throttle((data) => {
    lastSystemMetrics = { ...withUptime(data) };
    updateSystemMetrics(data);
}, 1000);
const throttledServicesMetrics = throttle((data) => {
    // The whole event first, for the views that need what only the envelope
    // carries: `memory_accounting` — a property of the machine, sent once — and
    // the set of services as one piece. Splitting it per service below loses
    // both, and a subscriber handed a single service cannot tell "this box
    // measures no memory" from "this service reported nothing".
    //
    // Nothing emitted this until 0.9.43, while two pages had subscribed to it
    // since v0.9.4: the Services tab could never say why its cards show a dash,
    // and the Profiles tab never refreshed the service states it displays.
    (window.EventEmitter || EventEmitter).emit('services-metrics', data);
    const services = data.services || {};
    for (const [serviceId, metrics] of Object.entries(services)) {
        (window.EventEmitter || EventEmitter).emit('service-metrics-sse', { serviceId, metrics });
    }
}, 1000);

export function connectSSE() {
    const sseUrl = buildAuthedUrl('/sse/dashboard');
    if (!sseUrl) {
        // No usable credential: a worker connected anyway would collect a 403 and
        // reconnect every few seconds for the life of the tab. Returning (rather than
        // throwing on .toString(), as this used to) also keeps the caller's sequence
        // alive — loadInitialMetrics() and startUptimeUpdates() run after this call.
        console.warn('[SSE] No credentials — dashboard stream not opened.');
        return;
    }
    console.log('[SSE] Connecting to:', sseUrl);

    if (!sseWorker) {
        // Initialize worker on first connection
        try {
            // Use absolute path from root for maximum compatibility
            // (Vite serves public/js/sse-worker.js at /js/sse-worker.js)
            sseWorker = new Worker('/js/sse-worker.js');
            sseWorker.onmessage = handleWorkerMessage;
            AppState.sseConnection = sseWorker;
        } catch (e) {
            console.error('Failed to create SSE Worker, falling back to main thread (disabled for now):', e);
            return;
        }
    }

    // Always send the connect command with the new URL
    sseWorker.postMessage({ action: 'connect', url: sseUrl.toString() });
}

/**
 * Close the dashboard stream, keeping its worker: the next connectSSE() reopens it.
 *
 * The connection is a Web Worker, which has no close() — page unload called one, and
 * threw on every departure from the app. Closed through the worker's own 'close' action
 * rather than terminated: a page that stays after all (a departure called off, a return
 * from the back-forward cache) gets its stream back when shown, as a hidden tab does.
 */
export function closeSSE() {
    if (!sseWorker) return;
    sseWorker.postMessage({ action: 'close' });
    AppState.sseConnection = null;
}

/**
 * OPTIMIZATION: Visibility API to pause SSE and timers when tab is hidden
 * PERFORMANCE OPTIMIZATION (Phase 1): Now also stops uptime updates
 */
export function initVisibilityManager() {
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            console.log('App hidden: stopping SSE and timers');
            if (sseWorker) {
                // The connection closed, the worker kept for a fresh connect later
                closeSSE();
                AppState.connected = false;
                updateConnectionStatus(false);
            }
        } else {
            console.log('App visible: restarting SSE');
            connectSSE();
            // Restart uptime timer (Phase 1 optimization)
            // AgTimerManager handles this automatically now, but we keep this event for other components

            // Emit event to resume current tab polling
            if (window.EventEmitter || EventEmitter) {
                (window.EventEmitter || EventEmitter).emit('app-visible', AppState.currentTab);
            }
        }
    });
}

export function updateConnectionStatus(connected) {
    AppState.connected = connected;
    // The kept reading belonged to the stream that just closed: shown hours later, on
    // the way back from the background, it would pass old figures off as current.
    if (!connected) lastSystemMetrics = null;

    // Notify components like ag-top-bar and ag-footer
    if (window.EventEmitter || EventEmitter) {
        (window.EventEmitter || EventEmitter).emit('connection-status', { connected });
    }
}

/**
 * The last machine reading of the stream now open, or null before its first.
 * @returns {Object|null} As handed to 'sysinfo-update'.
 */
export function getLastSystemMetrics() {
    return lastSystemMetrics;
}

/**
 * Give a reading the `uptime` the views read, from the core's `uptime_seconds` (Phase 3).
 * @param {Object} data - A machine reading, changed in place.
 * @returns {Object} The same reading.
 */
function withUptime(data) {
    if (data.uptime_seconds !== undefined && data.uptime === undefined) {
        data.uptime = data.uptime_seconds;
    }
    return data;
}

export function updateSystemMetrics(data) {
    withUptime(data);

    // Notify components like ag-top-bar and individual tiles (System tab)
    if (window.EventEmitter || EventEmitter) {
        (window.EventEmitter || EventEmitter).emit('sysinfo-update', data);
    }
}

export async function loadInitialMetrics() {
    try {
        const data = await apiGet('/sysinfo/current');
        updateSystemMetrics(data);
    } catch (error) {
        console.error('Failed to load initial metrics:', error);
    }
}

async function loadUptime() {
    try {
        const status = await apiGet('/sysinfo/status');

        if ((window.EventEmitter || EventEmitter) && status.uptime_seconds !== undefined) {
            (window.EventEmitter || EventEmitter).emit('sysinfo-update', { uptime: status.uptime_seconds });
        }
    } catch (error) {
        console.error('Failed to load uptime:', error);
    }
}

// PERFORMANCE OPTIMIZATION (Phase 3):
// Uptime is now included in the 'sysinfo' SSE event.
// We no longer need a separate timer for it.
export function startUptimeUpdates() {
    loadUptime(); // Initial load
    // Timer removed in favor of SSE (Full-SSE Migration)
}


// Global attachment for legacy code
if (typeof window !== 'undefined') {
    window.connectSSE = connectSSE;
}
