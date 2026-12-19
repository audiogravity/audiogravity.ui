/**
 * Unit tests for upnp-server-rows.js — the row of a media server, shared by the Sources
 * tab (a tap browses it) and Manage (a swipe forgets it).
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('lit', () => ({
    html: (strings, ...values) => ({ strings, values }),
    nothing: null,
}));

import { upnpServerHeader } from './upnp-server-rows.js';
import { flat } from '../../test-utils.js';

// How the host is read from the address, port or not, missing or unreadable:
// locationHost, in utils-lit.test.js.

describe('upnpServerHeader', () => {
    const MINIM = { id: 'upnp:uuid:minim', friendly_name: 'MinimServer[pi]', manufacturer: 'MinimServer',
                    location: 'http://10.0.0.42:9791/minim/Upnp/device.xml' };

    it('names the server, and the host it answers on', () => {
        const drawn = flat(upnpServerHeader(MINIM));
        expect(drawn).toContain('<span class="lib-src-name">MinimServer[pi]</span>');
        expect(drawn).toContain('<span class="lib-src-desc">10.0.0.42:9791</span>');
    });

    it("shows MinimServer's mark, and two letters for any other server", () => {
        expect(flat(upnpServerHeader(MINIM))).toContain('minimserver.webp');
        const other = flat(upnpServerHeader({ ...MINIM, manufacturer: 'Twonky' }));
        expect(other).not.toContain('minimserver.webp');
        expect(other).toContain('UP');
    });

    it('names a server that announced no name by its id', () => {
        expect(flat(upnpServerHeader({ id: 'upnp:uuid:blank', friendly_name: '' })))
            .toContain('<span class="lib-src-name">upnp:uuid:blank</span>');
    });

    it('ends on what the screen says of it, and on nothing by default', () => {
        expect(flat(upnpServerHeader(MINIM, 'STATE'))).toMatch(/STATE\s*<\/div>\s*$/);
        expect(flat(upnpServerHeader(MINIM))).not.toContain('STATE');
    });
});
