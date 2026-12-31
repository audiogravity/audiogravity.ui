/**
 * @module systemd-settings
 * @description Compares two readings of a service's systemd settings, and puts what a user
 * changed in the editor on top of the settings in place now.
 *
 * The editor sends every field it shows and the core writes them all, so a window opened on
 * settings that have changed since would put the former ones back.
 */

/** A field as the editor shows it: unset, empty and switched off are the same there. */
const asShown = (value) => (value === null || value === undefined || value === false ? '' : String(value));

/** Whether a field holds the same in two sets of settings. */
const sameField = (a, b, name) => asShown(a?.[name]) === asShown(b?.[name]);

/** Every field that either set names. */
const fieldsOf = (a, b) => [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])];

/**
 * Whether two readings of a service's settings say the same.
 *
 * @param {?Object} a - Settings, as `GET /services/{unit}/properties` gives them.
 * @param {?Object} b - The others.
 * @returns {boolean}
 */
export function sameSettings(a, b) {
    return fieldsOf(a, b).every((name) => sameField(a, b, name));
}

/**
 * The settings in place now, with the fields the user changed since the window opened.
 *
 * @param {?Object} inPlace - The settings the box has now.
 * @param {?Object} opened - The settings the window opened on.
 * @param {?Object} typed - The settings read from the form; an emptied field is missing there.
 * @returns {Object} What the form should show; null for a field the user emptied.
 */
export function withOwnChanges(inPlace, opened, typed) {
    const own = fieldsOf(opened, typed).filter((name) => !sameField(opened, typed, name));
    return { ...inPlace, ...Object.fromEntries(own.map((name) => [name, typed?.[name] ?? null])) };
}
