/**
 * Guards the fade of a tile whose software is missing: its inert part only.
 *
 * A whole tile faded to 0.45 took every word under the 4.5:1 floor, the badge that says
 * why the tile is grey — NOT INSTALLED, UNAVAILABLE — among them. The config tile was
 * mended first; the service, profile and systemd tiles now fade the same way: their
 * header (name, state) and their footer (the badge, and buttons already shown disabled
 * by their own style) stay out of it — all but a profile footer's list of critical
 * services, as inert as the body it fades with.
 */
import { describe, it, expect } from 'vitest';
import { readStylesheet, selectorList } from './test-utils.js';

/** The rules of tile.css as [selectors, body] pairs, comments removed. */
function rules() {
    const css = readStylesheet('css', 'components', 'tile.css').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .map(([, sel, body]) => [selectorList(sel), body]);
}

const TILES = [
    ['.service-tile', '.service-header', '.service-footer'],
    ['.profile-tile', '.profile-header', '.profile-footer'],
    ['.systemd-tile', '.systemd-header', '.systemd-actions'],
];

describe('a tile of missing software', () => {
    it('is never faded whole, not even under the pointer', () => {
        const whole = [];
        for (const [selectors, body] of rules()) {
            for (const sel of selectors) {
                if (/\.(service|profile|systemd)-tile\.unavailable(:hover)?$/.test(sel) && /\bopacity\s*:/.test(body)) {
                    whole.push(sel);
                }
            }
        }
        expect(whole).toEqual([]);
    });

    it('fades everything but its header and its footer', () => {
        for (const [tile, header, footer] of TILES) {
            const fade = `${tile}.unavailable > :not(${header}, ${footer})`;
            const rule = rules().find(([selectors]) => selectors.includes(fade));
            expect(rule, fade).toBeDefined();
            expect(rule[1]).toMatch(/\bopacity\s*:/);
        }
    });

    it("fades a profile footer's list of critical services with its body", () => {
        // Read-only, like the body: left out of the fade with the rest of the footer, it
        // stood at full contrast inside a tile otherwise greyed (review, 2026-10-05).
        const fade = '.profile-tile.unavailable > .profile-footer > .profile-critical-services';
        const rule = rules().find(([selectors]) => selectors.includes(fade));
        expect(rule, fade).toBeDefined();
        expect(rule[1]).toMatch(/\bopacity\s*:/);
    });
});

describe('a critical tile of missing software', () => {
    // Decision of 2026-11-30: dashed at 3 px in --critical-mark, the stripe was the loudest
    // line of a tile meant to recede. Its left edge is the other three's until the software
    // is installed; the tile still says CRITICAL in words.

    /** The width and colour of a tile's own border, from its base rule. */
    function baseBorder(tile) {
        const rule = rules().find(([selectors, body]) =>
            selectors.includes(tile) && /(^|;)\s*border\s*:/.test(body));
        expect(rule, `${tile} base border`).toBeDefined();
        const [, width, color] = rule[1].match(/(?:^|;)\s*border\s*:\s*(\S+)\s+\S+\s+([^;]+?)\s*(?:;|$)/);
        return { width, color };
    }

    for (const tile of ['.service-tile', '.profile-tile', '.systemd-tile', '.config-tile']) {
        it(`${tile} gets back the left edge of its other sides`, () => {
            const selector = `${tile}.critical.unavailable`;
            const rule = rules().find(([selectors]) => selectors.includes(selector));
            expect(rule, selector).toBeDefined();
            const { width, color } = baseBorder(tile);
            expect(rule[1]).toMatch(new RegExp(`border-left-width\\s*:\\s*${width}\\s*(;|$)`));
            expect(rule[1]).toContain(`border-left-color: ${color}`);
        });
    }
});
