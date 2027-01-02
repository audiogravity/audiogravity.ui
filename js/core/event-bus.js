/**
 * @module EventBus
 * @description ES6 module exports for event system and app state.
 */

import {
    EventEmitter,
    AppState,
} from '../common.js';

export const EventBus = EventEmitter;
export { AppState };
