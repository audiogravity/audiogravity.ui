/**
 * @module Utils
 * @description Utility functions for formatting and logging.
 * formatUptime is canonical in components/utils-lit.js — re-exported here for backwards compatibility.
 */

export { formatUptime } from './components/utils-lit.js';

// =====================
// DEVELOPMENT LOGGER
// =====================

/**
 * Conditional logger that only logs in development mode
 * Prevents console pollution in production builds
 *
 * @example
 * import { logger } from './utils.js';
 * logger.log('Component connected');
 * logger.warn('Deprecated prop used');
 */
export const logger = {
    log: (...args) => {
        if (import.meta.env.DEV || import.meta.env.MODE === 'development') {
            console.log(...args);
        }
    },

    warn: (...args) => {
        if (import.meta.env.DEV || import.meta.env.MODE === 'development') {
            console.warn(...args);
        }
    }
};
