/**
 * @module services-here
 * @description The services and profiles of `audio-config.json` this box can run.
 *
 * The file is the same on every box, and it declares software that cannot run on
 * some of them: Roon Server has no build for ARM, and Roon Bridge cannot be
 * installed beside Roon Server. Greyed out, their tiles could never be made
 * usable, so they are left out (decision of 2026-11-30). The core says which:
 * `services_not_here` in `GET /profiles/configuration`, `runs_here` on each
 * profile of `GET /profiles/detailed`. What it does not say is shown — a core
 * that predates these fields leaves every tile in place.
 */

/**
 * The configuration's services this box can run, as `[id, definition]` pairs.
 * @param {Object|null|undefined} config - The answer of `GET /profiles/configuration`.
 * @returns {Array<[string, Object]>} In the file's order; empty without services.
 */
export function servicesHere(config) {
    const notHere = new Set(config?.services_not_here || []);
    return Object.entries(config?.services || {}).filter(([id]) => !notHere.has(id));
}

/**
 * The profiles this box can run.
 * @param {Array<Object>|null|undefined} profiles - The answer of `GET /profiles/detailed`.
 * @returns {Array<Object>} In the order given; empty without profiles.
 */
export function profilesHere(profiles) {
    return (profiles || []).filter(profile => profile.runs_here !== false);
}
