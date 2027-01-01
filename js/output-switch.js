/**
 * @module output-switch
 * @description What is said around the move of a service of the box to another output, from
 * wherever the app moves one: the library's Outputs tab, the audio pipeline's diagram and the
 * list beside it, which a phone shows alone (POST /steering/switch-output), and the Guided
 * view of the Config tab (POST /audio-stack/output). The question asked before a move that
 * cuts the music, and what is told of a move that was not made.
 */

import { showConfirm, showToast } from './ui-helpers.js';
import { STEERING_ALIASES } from './components/library-constants.js';

/**
 * What a restart of the AirPlay receiver cuts, said the same whatever restarts it: a move
 * (QUESTIONS), or a reset in the Config tab (ag-guided-config).
 */
export const AIRPLAY_RESTARTS = 'restarts the receiver and will interrupt any AirPlay playback '
    + 'in progress — you may need to re-select this device on your phone.';

/**
 * The question for each service a move restarts, by its steering name.
 *
 * - AirPlay has no hot-switch: the receiver is restarted, interrupting any AirPlay stream in
 *   progress with no resume (AirPlay is sender-driven).
 * - The box's own HQPlayer opens its output as it starts. Restarted, it has lost its
 *   playlist: Play alone brings nothing back (HQPlayer Embedded 6.3.2, tried 2026-12-31).
 */
const QUESTIONS = {
    airplay: {
        title: 'Switch AirPlay output?',
        message: `Changing the AirPlay output ${AIRPLAY_RESTARTS}`,
    },
    hqplayerd: {
        title: 'Switch HQPlayer output?',
        message: 'HQPlayer Embedded restarts to take a new output. Anything playing through '
            + 'it will stop, and you will need to start the music again.',
    },
};

/** A service's steering name: the diagram names the AirPlay receiver `shairport-sync`. */
const steeringName = (service) => STEERING_ALIASES[service] ?? service;

/**
 * The question to ask before a service is moved.
 *
 * @param {string} service - The service to move, under its steering name or its own.
 *   HQPlayer is `hqplayerd` when it is the box's own; `hqplayer`, the output AG's queue goes
 *   to, can be one on the network, which nothing here restarts.
 * @returns {{title: string, message: string}|undefined} None for one that moves without
 *   restarting: MPD switches natively (seamless).
 */
const questionFor = (service) => QUESTIONS[steeringName(service)];

/**
 * Whether a service restarts to be moved — onto the output it is on already too: there, the
 * music would be cut for nothing.
 *
 * @param {string} service - The service, named as for {@link confirmOutputSwitch}.
 * @returns {boolean}
 */
export const restartsToMove = (service) => Boolean(questionFor(service));

/**
 * Whether a service could be playing, where the page knows its state: a move then cuts music,
 * and is asked about. Not one that is stopped, nor the box's own HQPlayer while its file names
 * no sound card — never set up yet, or switched off as the output, where the one chosen is
 * only kept for it. (Set to play over the network, on its own page, it names none either, and
 * is not asked.) One whose state is not known could be.
 *
 * @param {string} service - The service, named as for {@link confirmOutputSwitch}.
 * @param {string|null} status - Its systemd state (active, inactive, failed…).
 * @param {string|null} device - The sound card its configuration names.
 * @returns {boolean}
 */
export function mayBePlaying(service, status, device) {
    if (['inactive', 'failed'].includes(status)) return false;
    return steeringName(service) !== 'hqplayerd' || Boolean(device);
}

/**
 * Ask before moving a service to another output, when the move cuts what it plays.
 *
 * Claim whatever refuses a second press before calling this: the dialog takes a moment to
 * cover the page.
 *
 * @param {string} service - The service to move, under its steering name or its own
 *   (questionFor).
 * @returns {Promise<boolean>} True when the move may be sent, false when the user keeps
 *   the output.
 */
export async function confirmOutputSwitch(service) {
    const question = questionFor(service);
    if (!question) return true;
    return showConfirm(question.title, question.message, { okLabel: 'Switch', cancelLabel: 'Cancel' });
}

/**
 * Say that an output was not moved, and why when the box gives a reason.
 *
 * @param {Error} error - What the request for the move threw.
 * @returns {void}
 */
export function tellSwitchFailed(error) {
    console.error('[outputs] switch failed:', error);
    showToast('error', 'Output switch failed', error?.message || 'Could not switch output');
}
