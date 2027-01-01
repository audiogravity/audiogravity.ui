/**
 * @file Tests for the support report text renderer.
 *
 * Two things matter here. First, the report must survive a *partial* answer: it is
 * read when something is already broken, so a section the core could not collect
 * must be reported, not silently dropped — a missing section reads as "nothing to
 * see" and sends the reader down the wrong path. Second, the facts that cost a week
 * of guesswork in the field — version, service states, whether a config is
 * AG-managed or hand-written — must actually appear.
 */
import { describe, it, expect } from 'vitest';
import { formatSupportReport } from './support-report-format.js';

/** A complete report, shaped like the core's real payload. */
function fullReport(overrides = {}) {
    return {
        report_version: 1,
        generated_at: '2026-08-23T13:00:00+00:00',
        box: {
            ag_version: '0.9.45',
            architecture: 'aarch64',
            hostname: 'lounge',
            os: 'Linux 6.12.0',
            enabled_modules: ['auth', 'sysinfo'],
        },
        licence: {
            status: 'lifetime',
            plan: 'perpetual',
            device_id: 'abc123',
            order_id: 'AG-0000',
            activated_at: '2026-01-01',
            expires_at: null,
            days_remaining: null,
            online_check: { status: 'valid', checked_at: '2026-08-23T12:00:00+00:00' },
        },
        system: {
            uptime: '3 days',
            kernel: '6.12.0',
            os_release: 'Debian 13',
            load_average: { one_minute: 0.328125, five_minutes: 0.5, fifteen_minutes: 0.25 },
            memory: { percent: 60.8 },
            temperature: { cpu_temp: 55.7 },
            network_interfaces: [{ name: 'eth0', ipv4: ['10.0.0.5'], ipv6: [], is_up: true }],
        },
        packages: [
            { id: 'mpd', label: 'Music Player Daemon', status: 'installed', installed_version: '0.24.5', supported_here: true },
            { id: 'roonserver', label: 'Roon Server', status: 'not_installed', installed_version: null, supported_here: false },
        ],
        services: {
            managed: [
                { name: 'mpd', state: 'active', sub_state: 'running', enabled: false },
                { name: 'shairport-sync', state: 'failed', sub_state: 'failed', enabled: true },
            ],
            failed_elsewhere: [{ name: 'nas-mount', state: 'failed', sub_state: 'failed', enabled: true }],
            total_units: 127,
        },
        audio_stack: {
            selected_output: { card_name: 'Abacus', device_id: 0, usb_id: '20b1:30ab' },
            outputs: [{ card_name: 'Abacus', usb_id: '20b1:30ab' }],
            services: [
                { service_id: 'mpd', configured: true, output: { card_name: 'Abacus', device_id: 0 } },
                { service_id: 'upmpdcli', configured: false, output: null },
            ],
            library_sources: [{ kind: 'mount', mountpoint: '/mnt/musics' }],
        },
        library: {
            has_local_library: true,
            declared_roots: ['/mnt/musics'],
            roots_detail: [{ path: '/mnt/musics', exists: true, readable: false }],
            mpd_database: { path: '/var/lib/mpd/db', exists: false },
        },
        streaming: { qobuz: true, tidal: false },
        configs: [
            {
                service_id: 'mpd',
                path: '/etc/mpd.conf',
                exists: true,
                dropped_comments: 65,
                redacted: 1,
                truncated: 0,
                lines: ['music_directory "/mnt/musics"', 'password «redacted»'],
            },
        ],
        ...overrides,
    };
}

describe('formatSupportReport', () => {
    it('handles a missing or malformed report instead of throwing', () => {
        expect(formatSupportReport(null)).toBe('No report available.');
        expect(formatSupportReport('nope')).toBe('No report available.');
    });

    it('states when it was generated and which format it is', () => {
        const out = formatSupportReport(fullReport());
        expect(out).toContain('2026-08-23T13:00:00+00:00');
        expect(out).toContain('format v1');
    });

    it('says up front that secrets were removed', () => {
        // The owner is about to paste this into a message; the guarantee has to be
        // visible without reading to the end.
        expect(formatSupportReport(fullReport())).toMatch(/redacted/i);
    });

    // ── The facts that cost the week of guesswork ──────────────────────────────

    it('gives the version and architecture', () => {
        const out = formatSupportReport(fullReport());
        expect(out).toContain('0.9.45');
        expect(out).toContain('aarch64');
    });

    it('gives each managed service its state and whether it starts at boot', () => {
        const out = formatSupportReport(fullReport());
        expect(out).toMatch(/mpd\s+active\/running\s+enabled at boot: no/);
        expect(out).toMatch(/shairport-sync\s+⚠ failed\/failed\s+enabled at boot: yes/);
    });

    it('says whether each config is AG-managed or hand-written', () => {
        const out = formatSupportReport(fullReport());
        expect(out).toMatch(/mpd\s+AG-managed/);
        expect(out).toMatch(/upmpdcli\s+hand-written/);
    });

    it('surfaces a failed unit outside the AG set', () => {
        // A failed NAS mount is exactly the kind of cause that never shows up in the
        // audio stack itself.
        expect(formatSupportReport(fullReport())).toContain('nas-mount');
    });

    it('reports a library path that exists but cannot be read', () => {
        expect(formatSupportReport(fullReport())).toMatch(/exists: yes · readable: no/);
    });

    it('says when MPD has never indexed', () => {
        expect(formatSupportReport(fullReport())).toContain('never indexed');
    });

    it('includes the redacted config lines and what was removed', () => {
        const out = formatSupportReport(fullReport());
        expect(out).toContain('music_directory "/mnt/musics"');
        expect(out).toContain('password «redacted»');
        expect(out).toContain('65 comment lines omitted');
        expect(out).toContain('1 value(s) redacted');
    });

    // ── Degraded answers ───────────────────────────────────────────────────────

    it('prints a section the core could not collect rather than dropping it', () => {
        const out = formatSupportReport(fullReport({
            audio_stack: { error: 'RuntimeError: no such device' },
        }));
        expect(out).toContain('AUDIO STACK');
        expect(out).toContain('could not be collected');
        expect(out).toContain('RuntimeError: no such device');
    });

    it('still renders every other section when one failed', () => {
        const out = formatSupportReport(fullReport({ packages: { error: 'boom' } }));
        expect(out).toContain('0.9.45');
        expect(out).toContain('SERVICES');
        expect(out).toContain('CONFIGURATION FILES');
    });

    it('renders an empty report without throwing', () => {
        const out = formatSupportReport({});
        expect(out).toContain('AUDIOGRAVITY SUPPORT REPORT');
    });

    it('says a box has no local library rather than showing an empty list', () => {
        const out = formatSupportReport(fullReport({
            library: { has_local_library: false, declared_roots: [], roots_detail: [] },
        }));
        expect(out).toContain('streaming sources only');
    });

    it('marks a config file that is missing', () => {
        const out = formatSupportReport(fullReport({
            configs: [{ service_id: 'airplay', path: '/etc/shairport-sync.conf', exists: false }],
        }));
        expect(out).toContain('does not exist');
    });

    // ── Readability ────────────────────────────────────────────────────────────

    it('rounds the load average', () => {
        // The raw value is 0.328125; eleven decimals is noise in a document read by a person.
        const out = formatSupportReport(fullReport());
        expect(out).toContain('0.33 / 0.50 / 0.25');
        expect(out).not.toContain('0.328125');
    });

    it('keeps a space between a long label and its value', () => {
        // 'Music Player Daemon' is longer than the label column and used to run
        // straight into its value ('Music Player Daemoninstalled').
        expect(formatSupportReport(fullReport())).toContain('Music Player Daemon installed');
    });

    it('marks a package unsupported on this architecture', () => {
        expect(formatSupportReport(fullReport())).toContain('not supported on this architecture');
    });
});

describe('formatSupportReport — why a package cannot be installed', () => {
    /**
     * Render a report holding one package.
     * @param {Object} pkg - The package entry, as the core sends it.
     * @returns {string} The report text.
     */
    const render = (pkg) => formatSupportReport(fullReport({ packages: [{ id: 'x', label: 'X', ...pkg }] }));

    it('says a source that could not be asked could not be asked', () => {
        // On 2026-10-22 an x86 box's config held this for UPnP Bridge while its vendor's
        // site was down: "not supported on this architecture" was false there.
        const text = render({
            label: 'UPnP Bridge', status: 'installed', installed_version: '1.9.17-1~ppa1~trixie',
            supported_here: false, availability: 'unknown', availability_reason: 'repository answered HTTP 503',
        });
        expect(text).toContain('installed 1.9.17-1~ppa1~trixie (cannot be checked: repository answered HTTP 503)');
        expect(text).not.toContain('architecture');
    });

    it('names the package in the way rather than the architecture', () => {
        const text = render({
            label: 'Roon Server', status: 'not_installed', supported_here: false, availability: 'blocked',
            availability_reason: 'Roon Bridge is installed — the two cannot run together',
        });
        expect(text).toContain('not_installed (unavailable: Roon Bridge is installed — the two cannot run together)');
        expect(text).not.toContain('architecture');
    });

    it('gives the vendor\'s own no', () => {
        const text = render({
            status: 'not_installed', supported_here: false, availability: 'unsupported',
            availability_reason: 'vendor publishes no build for aarch64',
        });
        expect(text).toContain('(not available here: vendor publishes no build for aarch64)');
    });

    it('falls back to the card\'s words when the core sends no reason', () => {
        const text = render({ status: 'installed', supported_here: false, availability: 'unknown' });
        expect(text).toContain('(cannot be checked: the source could not be reached)');
    });

    it('keeps the architecture sentence for the one case it describes', () => {
        // Available from its source, but this box's architecture is not on its list.
        const text = render({ status: 'not_installed', supported_here: false, availability: 'available' });
        expect(text).toContain('(not supported on this architecture)');
    });

    it('says nothing about a package that can be installed', () => {
        const text = render({ status: 'not_installed', supported_here: true, availability: 'available' });
        expect(text).not.toMatch(/X +not_installed \(/);
    });
});

describe('formatSupportReport — v2 sections', () => {
    const v2 = {
        report_version: 2,
        network: {
            gateway: '10.0.4.1', default_interface: 'wlan0', lan_ip: '10.0.4.254',
            dns_servers: ['1.1.1.1'],
            clock: { timezone: 'Europe/Paris', ntp_synchronized: 'no' },
            reachability: {
                internet: { host: 'audiogravity.app', port: 443, reachable: true, latency_ms: 77 },
                license_server: { host: 'ls.example', port: 443, reachable: false, error: 'TimeoutError' },
            },
        },
        web_ui: {
            port: 8080, lan_ip: '10.0.4.254', scheme: 'https', reachable: true,
            ui_build: { version: '0.9.46', build_date: '2026-08-24T10:00:00Z', git_commit: 'abc1234' },
            certificate: {
                subject: 'Audiogravity UI', not_after: '2028-01-01T00:00:00+00:00',
                days_left: 490, san_ips: ['10.0.4.10'], san_dns: [], covers_lan_ip: false,
            },
            ca: { bootstrap_port: 8081, available: true, subject: 'Audiogravity CA', issuer_matches: true, signature_verified: true },
        },
        self_update: {
            state: { phase: 'idle' },
            bootstrap_url: 'https://audiogravity.app/install-core.sh',
            download_token_present: false,
        },
        env_sanity: {
            path: '/etc/audiogravity/.env', exists: true, mode: '0o644', world_readable: true,
            keys_present: 31, expected_keys: 46,
            missing: ['RELEASE_DOWNLOAD_TOKEN'], unknown: ['OLD_KEY'],
        },
        storage: { mounts: [{ mountpoint: '/mnt/musics', used_percent: 72.6, free_bytes: 2199023255552 }] },
        audio_live: {
            cards: [{ index: 0, id: 'Abacus', description: 'USB-Audio - Heed Abacus', usbid: '20b1:30ab', usbbus: '001/009' }],
            active_streams: [{ stream: 'card0/pcm0p/sub0', direction: 'playback', format: 'S32_LE', rate: '44100 (44100/1)', channels: '2' }],
            cpu_governor: 'performance',
        },
        library: {
            has_local_library: false,
            mpd_stats: { songs: '48312', albums: '3210', artists: '812', db_updated: '2026-08-23T06:12:08+00:00' },
        },
        journal: { priority: 'err', window: '7 days', units: ['mpd.service'], lines: ['2026-08-24 box mpd[1]: something failed'] },
    };

    it('reports NTP not synchronizing — the silent killer', () => {
        expect(formatSupportReport(v2)).toContain('NTP synchronized: no');
    });

    it('reports an unreachable licence server with its error', () => {
        expect(formatSupportReport(v2)).toContain('UNREACHABLE (TimeoutError)');
    });

    it('gives the UI its own version line', () => {
        expect(formatSupportReport(v2)).toContain('0.9.46 · built 2026-08-24T10:00:00Z · commit abc1234');
    });

    it('flags a certificate that does not name the current address', () => {
        expect(formatSupportReport(v2)).toContain('NO — certificate does not name 10.0.4.254');
    });

    it('says the CA signs the served certificate', () => {
        expect(formatSupportReport(v2)).toContain('signs the served certificate: yes');
    });

    it('treats an absent download token as the normal public-releases state', () => {
        expect(formatSupportReport(v2)).toContain('not set (not required — releases are public)');
        expect(formatSupportReport(v2)).not.toContain('MISSING');
    });

    it('reports MEASURED access to the releases repo, with the latest version', () => {
        const ok = { ...v2, box: { ag_version: '0.9.45' }, self_update: { ...v2.self_update, releases: { accessible: true, latest: 'v0.9.46', http_status: 200, latency_ms: 47 } } };
        expect(formatSupportReport(ok)).toContain('access OK · latest v0.9.46 — this box runs 0.9.45 · 47 ms');
    });

    it('says when the box is up to date', () => {
        const same = { ...v2, box: { ag_version: '0.9.46' }, self_update: { ...v2.self_update, releases: { accessible: true, latest: 'v0.9.46', http_status: 200, latency_ms: 47 } } };
        expect(formatSupportReport(same)).toContain('latest v0.9.46 (this box is up to date)');
    });

    it('reports refused access as what breaks updates', () => {
        const no = { ...v2, self_update: { ...v2.self_update, releases: { accessible: false, http_status: 404 } } };
        expect(formatSupportReport(no)).toContain('NO ACCESS (HTTP 404) — updates cannot download');
    });

    it('never converts a GitHub rate limit into a verdict', () => {
        const limited = { ...v2, self_update: { ...v2.self_update, releases: { accessible: null, note: 'rate-limited by GitHub — inconclusive' } } };
        const text = formatSupportReport(limited);
        expect(text).toContain('inconclusive — rate-limited');
        expect(text).not.toContain('NO ACCESS');
    });

    it('warns on a world-readable .env and lists missing keys by name', () => {
        const text = formatSupportReport(v2);
        expect(text).toContain('world-readable');
        expect(text).toContain('RELEASE_DOWNLOAD_TOKEN');
        expect(text).toContain('31 present / 46 expected');
    });

    it('shows storage in terabytes when it is terabytes', () => {
        expect(formatSupportReport(v2)).toContain('72.6% used · 2.0 TB free');
    });

    it('shows the live stream — the bit-perfect proof', () => {
        const text = formatSupportReport(v2);
        expect(text).toContain('card0/pcm0p/sub0 · S32_LE · 44100 (44100/1) Hz · 2 ch');
        expect(text).toContain('[20b1:30ab bus 001/009]');
    });

    it('renders MPD stats even on a streaming-only box', () => {
        expect(formatSupportReport(v2)).toContain('48312 songs · 3210 albums · 812 artists');
    });

    it('renders journal lines, and silence as a real answer', () => {
        expect(formatSupportReport(v2)).toContain('mpd[1]: something failed');
        const quiet = { ...v2, journal: { priority: 'warning', window: '7 days', lines: [] } };
        expect(formatSupportReport(quiet)).toContain('none — no error nor warning, from the AG-managed units or the programs they run.');
    });

    it('renders an idle stream list as a statement, not an absence', () => {
        const idle = { ...v2, audio_live: { cards: [], active_streams: [], cpu_governor: null } };
        expect(formatSupportReport(idle)).toContain('No PCM stream open right now.');
    });

    it('states when the .env does not exist at all', () => {
        const missing = { ...v2, env_sanity: { path: '/etc/audiogravity/.env', exists: false } };
        expect(formatSupportReport(missing)).toContain('DOES NOT EXIST');
    });

    it('a failed v2 section prints its error and sinks nothing', () => {
        const broken = { ...v2, network: { error: 'boom' } };
        const text = formatSupportReport(broken);
        expect(text).toContain('could not be collected — boom');
        expect(text).toContain('AUDIO LIVE');
    });
});

describe('formatSupportReport — AV network', () => {
    const base = {
        report_version: 2,
        system: {
            network_interfaces: [
                { name: 'eth0', ipv4: [], is_up: false },
                { name: 'wlan0', ipv4: ['10.0.4.254'], is_up: true },
            ],
        },
        network: { default_interface: 'wlan0' },
        av_peers: {
            upnp_renderers: [
                { name: 'music.#1', host: '10.0.4.254', is_local: true },
                { name: 'Salon', host: '10.0.4.189', is_local: false },
            ],
            upnp_servers: [{ name: 'MinimServer[nas]', host: '10.0.0.42' }],
            hqplayer: { configured_host: '10.0.4.200', port: 4321, probe: { reachable: true, latency_ms: 3 }, available: true, state: 'playing' },
            roon: { configured_host: '10.0.4.200', probe: { reachable: false, port: 9330, error: 'TimeoutError' } },
        },
    };

    it('lists each renderer with its host and marks this box', () => {
        const text = formatSupportReport(base);
        expect(text).toContain('music.#1 @ 10.0.4.254 (this box)');
        expect(text).toContain('Salon @ 10.0.4.189');
    });

    it('lists media servers such as MinimServer', () => {
        expect(formatSupportReport(base)).toContain('MinimServer[nas] @ 10.0.0.42');
    });

    it('reports HQPlayer reachable with its engine state', () => {
        expect(formatSupportReport(base)).toContain('10.0.4.200:4321 reachable · 3 ms · engine answering (playing)');
    });

    it('reports an unreachable Roon Core as the diagnosis it is', () => {
        expect(formatSupportReport(base)).toContain('10.0.4.200:9330 UNREACHABLE (TimeoutError)');
    });

    it('says none found rather than showing an empty list', () => {
        const empty = { ...base, av_peers: { upnp_renderers: [], upnp_servers: [], hqplayer: {}, roon: {} } };
        const text = formatSupportReport(empty);
        expect(text).toContain('none found on this network segment');
        expect(text).toContain('HQPlayer');
        expect(text).toContain('not configured');
    });

    it('marks the interface carrying the default route', () => {
        const text = formatSupportReport(base);
        expect(text).toContain('net wlan0');
        expect(text).toContain('10.0.4.254 · default route');
        expect(text).toContain('no address (down)');
    });
});

describe('formatSupportReport — links, USB speed, audio tuning', () => {
    const report = {
        report_version: 2,
        network: {
            clock: { timezone: 'Europe/Paris', ntp_synchronized: 'yes', local_time: '2026-08-24T13:51:45+02:00' },
            links: [
                { name: 'eth0', up: true, mtu: 1500, type: 'wired', speed_mbps: 100, duplex: 'full' },
                { name: 'wlan0', up: true, mtu: 1500, type: 'wifi', note: 'iw not installed — WiFi rate/signal unknown' },
                { name: 'wlan1', up: true, mtu: 1500, type: 'wifi', bitrate: '866.7 MBit/s', signal_dbm: -52, ssid: 'Salon' },
            ],
        },
        audio_live: {
            cards: [{ index: 0, id: 'Abacus', description: 'USB-Audio - Heed Abacus', usbid: '20b1:30ab', usbbus: '001/009', usb_speed_mbps: 480, usb_version: '2.00' }],
            active_streams: [],
            cpu_governor: 'performance',
            cpu_mhz: 2415,
        },
        audio_tuning: {
            units: [
                {
                    unit: 'mpd.service', active: 'active',
                    configured: { nice: '0', cpu_affinity: '3', cpu_sched: 'rr', cpu_sched_priority: '45', io_class: 'best-effort', io_priority: '4', io_accounting: 'yes', ip_accounting: 'yes', drop_ins: ['realtime.conf'] },
                    live: { nice: 0, cpu_sched: 'rr', cpu_sched_priority: 45, cpu_affinity: '3', io: 'none: prio 0' },
                },
                {
                    unit: 'upmpdcli.service', active: 'active',
                    configured: { nice: '0', cpu_sched: 'rr', cpu_sched_priority: '35', io_accounting: 'no', ip_accounting: 'no', drop_ins: [] },
                    live: { nice: 0, cpu_sched: 'other', cpu_sched_priority: 0, cpu_affinity: '0-3' },
                },
            ],
        },
    };

    it('gives each wired link its negotiated speed — the 100 Mb gigabit port', () => {
        expect(formatSupportReport(report)).toContain('wired · 100 Mb/s full duplex · mtu 1500');
    });

    it('says WHY the wifi rate is unknown instead of pretending', () => {
        expect(formatSupportReport(report)).toContain('iw not installed');
    });

    it('gives a measured wifi link its bitrate, signal and ssid', () => {
        expect(formatSupportReport(report)).toContain('866.7 MBit/s · -52 dBm · ssid Salon');
    });

    it('shows the local time next to the timezone', () => {
        expect(formatSupportReport(report)).toContain('local time 2026-08-24T13:51:45+02:00');
    });

    it('names the USB link speed of the DAC', () => {
        expect(formatSupportReport(report)).toContain('USB 480 Mb/s (High-Speed)');
    });

    it('shows the current CPU frequency with the governor', () => {
        expect(formatSupportReport(report)).toContain('performance · 2415 MHz');
    });

    it('says a Raspberry Pi short of power is slowed down, where Linux would give the speed it asked for', () => {
        const slowed = { ...report, audio_live: { ...report.audio_live, cpu_governor: 'ondemand', cpu_mhz: null, cpu_slowed: true } };
        const text = formatSupportReport(slowed);
        expect(text).toContain('ondemand · slowed down (undervoltage)');
        expect(text).not.toContain('MHz');
    });

    it('renders live scheduling with accounting and drop-ins', () => {
        const text = formatSupportReport(report);
        expect(text).toContain('rr prio 45 · nice 0 · CPUs 3 · io none: prio 0 · acct io:yes ip:yes');
        expect(text).toContain('drop-ins: realtime.conf');
    });

    it('flags a drop-in that did not apply — configured vs live', () => {
        expect(formatSupportReport(report)).toContain('⚠ configured rr prio 35');
    });
});

describe('formatSupportReport — kernel, boots, ro, restarts, backups, network finds', () => {
    const report = {
        report_version: 2,
        storage: { mounts: [{ mountpoint: '/', used_percent: 42, free_bytes: 1000, read_only: true }] },
        audio_tuning: {
            units: [{
                unit: 'mpd.service', active: 'active', restarts: 7,
                started_at: 'Mon 2026-08-24 13:00:01 CEST',
                memory_bytes: 52428800, cpu_used_seconds: 123,
                configured: { nice: '0', io_accounting: 'yes', ip_accounting: 'yes', drop_ins: [] },
                live: { nice: 0, cpu_sched: 'rr', cpu_sched_priority: 45, cpu_affinity: '3' },
            }],
        },
        av_peers: {
            upnp_renderers: [], upnp_servers: [],
            hqplayer: { configured_host: null, port: 4321, found_on_network: [{ host: '10.0.4.200', active_filter: 'poly-sinc-ext2' }] },
            roon: { configured_host: null, found_on_network: { host: '10.0.4.200', port: 9330 } },
        },
        configs: [{
            service_id: 'mpd', path: '/etc/mpd.conf', exists: true,
            dropped_comments: 3, lines: ['port "6600"'],
            backups_total: 8, last_backup: '2026-08-23T10:00:00+00:00',
        }],
        journal: {
            window: '7 days', units: ['mpd.service'],
            lines: [],
            kernel: ['2026-08-22 kernel: usb 1-8: reset high-speed USB device'],
            boots: { total: 5, recent: ['3 abc… Sat…', '4 def… Sun…', '5 ghi… Mon…'] },
        },
    };

    it('marks a read-only filesystem as the failure it is', () => {
        expect(formatSupportReport(report)).toContain('⚠ READ-ONLY');
    });

    it('unmasks a crash-looping unit hidden by Restart=always', () => {
        const text = formatSupportReport(report);
        expect(text).toContain('⚠ 7 restart(s)');
        expect(text).toContain('started Mon 2026-08-24 13:00:01 CEST');
    });

    it('reads what accounting counts — memory and cpu per unit', () => {
        expect(formatSupportReport(report)).toContain('mem 50.0 MB · cpu 123s');
    });

    it('says an unconfigured HQPlayer was still FOUND on the network', () => {
        expect(formatSupportReport(report)).toContain('not configured · found on network: 10.0.4.200 (filter poly-sinc-ext2)');
    });

    // The instance AG plays through, as its service knows it (2026-09-22): the
    // section used to read a startup setting, and said "not configured" on a box
    // whose HQPlayer card had one — and knew nothing of the box's own HQPlayer.
    const withHqp = (hqplayer) => ({ ...report, av_peers: { ...report.av_peers, hqplayer } });

    it("names this box's own HQPlayer while it plays, with the card's choice alongside", () => {
        const text = formatSupportReport(withHqp({
            configured_host: '10.0.4.200', port: 4321, local: true, output: true,
            product: 'Signalyst HQPlayer Embedded', engine_version: '6.0.4',
            available: true, state: 'playing', found_on_network: [],
        }));
        expect(text).toContain('this box (Signalyst HQPlayer Embedded 6.0.4) · engine answering (playing) · used as output · card: 10.0.4.200:4321');
    });

    it("says when the box's own runs with nothing chosen in the card", () => {
        const text = formatSupportReport(withHqp({ configured_host: null, port: 4321, local: true, output: true, available: false }));
        expect(text).toContain('this box · engine NOT answering · used as output · card: none');
    });

    it("names the card's instance and whether the music goes to it", () => {
        const text = formatSupportReport(withHqp({
            configured_host: '10.0.4.200', port: 4321, local: false, output: false,
            product: 'Signalyst HQPlayer Desktop', engine_version: '5.28.1',
            probe: { reachable: true, latency_ms: 3 }, available: true, state: 'stopped',
        }));
        expect(text).toContain('10.0.4.200:4321 (Signalyst HQPlayer Desktop 5.28.1) reachable · 3 ms · engine answering (stopped) · not used as output');
    });

    it('says the state could not be read rather than "not configured"', () => {
        const text = formatSupportReport(withHqp({ configured_host: null, port: 4321, error: 'RuntimeError: boom', found_on_network: [] }));
        expect(text).toContain('state unreadable (RuntimeError: boom) · none found on the local /24');
        expect(text).not.toContain('not configured · none found');
    });

    it('says an unconfigured Roon Core announces itself', () => {
        expect(formatSupportReport(report)).toContain('announced on network at 10.0.4.200:9330');
    });

    it('counts the backups behind each config', () => {
        expect(formatSupportReport(report)).toContain('8 backup(s), latest 2026-08-23T10:00:00+00:00');
    });

    it('surfaces hardware kernel warnings — the DAC reset', () => {
        expect(formatSupportReport(report)).toContain('usb 1-8: reset');
    });

    it('shows the boot history that reframes a ticket', () => {
        const text = formatSupportReport(report);
        expect(text).toContain('Boots');
        expect(text).toContain('5 recorded');
    });

    it('states kernel silence as an answer', () => {
        const quiet = { ...report, journal: { ...report.journal, kernel: [] } };
        expect(formatSupportReport(quiet)).toContain('no hardware-related kernel warning');
    });
});

describe('formatSupportReport — post-review corrections', () => {
    it('a box without Roon says "not in use", never a false UNREACHABLE', () => {
        const report = {
            report_version: 2,
            av_peers: {
                upnp_renderers: [], upnp_servers: [], hqplayer: {},
                roon: { configured_host: '127.0.0.1', in_use: false, found_on_network: null },
            },
        };
        const text = formatSupportReport(report);
        expect(text).toContain('not in use on this box · no Core announced on the network');
        expect(text).not.toContain('UNREACHABLE');
    });

    it('keys on code defaults read as inventory, not as an alarm', () => {
        const report = {
            report_version: 2,
            env_sanity: { path: '/etc/audiogravity/.env', exists: true, mode: '0o600', keys_present: 26, expected_keys: 46, missing: ['TIDAL_QUALITY', 'JWT_ENABLED'], unknown: [] },
        };
        const text = formatSupportReport(report);
        expect(text).toContain('2 key(s) on code defaults: TIDAL_QUALITY, JWT_ENABLED');
        expect(text).not.toContain('Missing');
    });
});

describe('formatSupportReport — a failed measurement is never a negative diagnosis', () => {
    it('a v1 core: absent v2 sections are stated as absent, not fabricated', () => {
        const text = formatSupportReport({ report_version: 1, box: { ag_version: '0.9.45' } });
        expect(text).toContain('not provided by this core (report v1');
        expect(text).not.toContain('no default route');
        expect(text).not.toContain('No PCM stream open');
        expect(text).not.toContain('none found on this network segment');
        expect(text).not.toContain('none — ');
    });

    it('a failed gateway or DNS read is shown as a failed read', () => {
        const text = formatSupportReport({ report_version: 2, network: { gateway_error: 'ip: not found', dns_error: 'EACCES' } });
        expect(text).toContain('Gateway');
        expect(text).toContain('could not be read — ip: not found');
        expect(text).toContain('could not be read — EACCES');
        expect(text).not.toContain('no default route');
    });

    it('a failed live scheduling probe falls back to configured values and says so', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_tuning: { units: [{ unit: 'mpd.service', configured: { nice: '0', cpu_sched: 'rr', cpu_sched_priority: '45', cpu_affinity: '3', io_accounting: 'yes', ip_accounting: 'yes' }, live: { error: 'ProcessLookupError: pid gone' } }] },
        });
        expect(text).toContain('rr prio 45');
        expect(text).toContain('live read failed — ProcessLookupError: pid gone');
        expect(text).not.toContain('— · nice —');
    });

    it('a failed unit query still shows kernel warnings and boot history', () => {
        const text = formatSupportReport({
            report_version: 2,
            journal: { window: '7 days', error: 'journalctl timed out', kernel: ['kernel: usb 1-8: reset'], boots: { total: 3, recent: [] } },
        });
        expect(text).toContain('unit errors could not be read — journalctl timed out');
        expect(text).toContain('usb 1-8: reset');
        expect(text).toContain('3 recorded');
    });

    it('kernel and boot read failures are rendered, not swallowed', () => {
        const text = formatSupportReport({ report_version: 2, journal: { window: '7 days', lines: [], kernel_error: 'no pcre2', boots_error: 'denied' } });
        expect(text).toContain('kernel journal could not be read — no pcre2');
        expect(text).toContain('boot history could not be read — denied');
        expect(text).not.toContain('no hardware-related kernel warning');
    });

    it('an unreadable /proc/asound/cards is not "no DAC"', () => {
        const text = formatSupportReport({ report_version: 2, audio_live: { cards: [], cards_error: 'EIO', active_streams: [] } });
        expect(text).toContain('could not be read — EIO');
    });

    it('backups are shown even for a config file that is missing', () => {
        const text = formatSupportReport({
            report_version: 2,
            configs: [{ service_id: 'mpd', path: '/etc/mpd.conf', exists: false, backups_total: 4, last_backup: '2026-08-20T10:00:00+00:00' }],
        });
        expect(text).toContain('4 backup(s), latest 2026-08-20T10:00:00+00:00');
        expect(text).toContain('(file does not exist)');
    });
});

describe('formatSupportReport — a probe that could not run never reads as a negative', () => {
    it('a streaming account whose probe failed is unknown, not "not signed in"', () => {
        // The regression this guards: `is_connected` is a property, the collector
        // called it, the TypeError went into a bare except that wrote false, and
        // every box reported "not signed in" while its accounts were connected.
        const text = formatSupportReport({
            report_version: 2,
            streaming: {
                qobuz: null,
                tidal: false,
                highresaudio: true,
                probe_errors: { qobuz: "TypeError: 'bool' object is not callable" },
            },
        });
        expect(text).toContain("qobuz");
        expect(text).toMatch(/qobuz\s+unknown — TypeError/);
        expect(text).toMatch(/tidal\s+not signed in/);
        expect(text).toMatch(/highresaudio\s+signed in/);
    });

    it('renders a streaming service the core added that the UI never heard of', () => {
        // A hardcoded service list would drop this line and still look complete.
        const text = formatSupportReport({
            report_version: 2,
            streaming: { qobuz: true, deezer: false },
        });
        expect(text).toMatch(/deezer\s+not signed in/);
    });

    it('probe_errors is never rendered as if it were a streaming service', () => {
        const text = formatSupportReport({
            report_version: 2,
            streaming: { qobuz: null, probe_errors: { qobuz: 'module not enabled' } },
        });
        expect(text).not.toMatch(/^\s*probe_errors/m);
    });

    it('a masked unit is not called missing', () => {
        // The unit file exists; masking is deliberate. Calling it "not installed"
        // sends the reader to reinstall software that is already there.
        const text = formatSupportReport({
            report_version: 2,
            audio_tuning: { units: [{ unit: 'audiogravity-pulse.service', load_state: 'masked' }] },
        });
        expect(text).toContain('MASKED');
        expect(text).not.toContain('not installed on this box');
    });

    it('an unknown load state is reported neutrally, never as absence', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_tuning: { units: [{ unit: 'mpd.service', load_state: 'merged' }] },
        });
        expect(text).toContain('unit not loaded (merged)');
        expect(text).not.toContain('not installed on this box');
    });

    it('a unit that is not installed is said to be missing, not tuned', () => {
        // `systemctl show` answers for an absent unit with systemd's defaults, so
        // the report used to print a full tuning line for software the box lacks.
        const text = formatSupportReport({
            report_version: 2,
            audio_tuning: {
                units: [
                    { unit: 'audiogravity-camilladsp.service', load_state: 'not-found' },
                    { unit: 'mpd.service', load_state: 'loaded', configured: { nice: '0', cpu_sched: 'rr', cpu_sched_priority: '45', io_class: 'best-effort', io_priority: '4' } },
                ],
            },
        });
        expect(text).toContain('not installed on this box (not-found)');
        expect(text).not.toMatch(/audiogravity-camilladsp\s+.*best-effort/);
        expect(text).toMatch(/mpd\s+rr prio 45/);
    });
});

describe('formatSupportReport — what the box does, not only what AG believes', () => {
    it('tells two outputs of the same card apart', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: {
                outputs: [
                    { card_name: 'PCH', hw: 'hw:1,0', label: 'PCH — CS4208 Analog' },
                    { card_name: 'PCH', hw: 'hw:1,1', label: 'PCH — CS4208 Digital' },
                ],
                services: [],
            },
        });
        expect(text).toContain('PCH — CS4208 Analog (hw:1,0)');
        expect(text).toContain('PCH — CS4208 Digital (hw:1,1)');
    });

    it('never prints the same USB id twice on one line', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: {
                outputs: [{ card_name: 'Abacus', hw: 'hw:0,0', label: 'Abacus — USB Audio (USB 20b1:30ab)', usb_id: '20b1:30ab' }],
                services: [],
            },
        });
        expect(text).toContain('Abacus — USB Audio (USB 20b1:30ab) (hw:0,0)');
        expect(text).not.toContain('[20b1:30ab]');
    });

    it('still names the USB id when the label does not carry it', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: { outputs: [{ card_name: 'Abacus', usb_id: '20b1:30ab' }], services: [] },
        });
        expect(text).toContain('Abacus [20b1:30ab]');
    });

    it('says nothing about the config device when the core did not send one', () => {
        // A core predating these fields sends no key at all. Printing "no device in
        // config" would assert a fact the report never carried.
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: {
                outputs: [],
                services: [{ service_id: 'mpd', configured: true, output: { card_name: 'Abacus', device_id: 0 } }],
            },
        });
        expect(text).toContain('AG-managed · Abacus (device 0)');
        expect(text).not.toContain('no device in config');
        expect(text).not.toContain('config says');
    });

    it('reports an unreadable config device as such, distinctly from an absent field', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: {
                outputs: [],
                services: [{ service_id: 'mpd', configured: true, output: null, configured_device: null }],
            },
        });
        expect(text).toContain('no device in config');
    });

    it('shows the device each config actually names', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: {
                outputs: [],
                services: [
                    { service_id: 'mpd', configured: true, output: { card_name: 'Abacus', device_id: 0 }, configured_device: 'hw:0,0', pinned_device: 'hw:0,0', device_matches_pin: true },
                ],
            },
        });
        expect(text).toContain('config says hw:0,0');
        expect(text).not.toContain('does not match the pin');
    });

    it('flags a config that plays somewhere other than the pinned output', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: {
                outputs: [],
                services: [
                    { service_id: 'airplay', configured: true, output: { card_name: 'Abacus', device_id: 0 }, configured_device: 'hw:1,1', pinned_device: 'hw:0,0', device_matches_pin: false },
                ],
            },
        });
        expect(text).toContain('config says hw:1,1');
        expect(text).toContain('does not match the pin (hw:0,0)');
    });

    it('says nothing about agreement when there is no pin to compare against', () => {
        const text = formatSupportReport({
            report_version: 2,
            audio_stack: {
                outputs: [],
                services: [
                    { service_id: 'mpd', configured: true, output: null, configured_device: 'hw:0,0', pinned_device: null },
                ],
            },
        });
        expect(text).toContain('not pinned');
        expect(text).toContain('config says hw:0,0');
        expect(text).not.toContain('does not match the pin');
    });
});

describe('formatSupportReport — the facts a certificate incident turns on', () => {
    it('dates the served certificate, not only its expiry', () => {
        // The day a certificate was reissued is the day devices trusting it stopped.
        // It used to be computable only by subtracting the issuing policy from the
        // expiry, by hand.
        const out = formatSupportReport({
            web_ui: {
                certificate: {
                    subject: '192.168.178.84',
                    not_before: '2026-08-31T17:44:35+00:00',
                    not_after: '2028-12-03T17:44:35+00:00',
                    days_left: 824,
                },
            },
        });
        expect(out).toContain('issued 2026-08-31T17:44:35+00:00');
    });

    it('dates and fingerprints the authority, which an upgrade never reissues', () => {
        const out = formatSupportReport({
            web_ui: {
                ca: {
                    available: true, bootstrap_port: 8081, subject: 'Audiogravity Local CA',
                    signature_verified: true,
                    not_before: '2026-08-20T19:15:00+00:00',
                    fingerprint_sha256: 'ab12cd34',
                },
            },
        });
        expect(out).toContain('CA created');
        expect(out).toContain('ab12cd34');
    });

    it('says a leased address is leased', () => {
        const out = formatSupportReport({
            network: {
                links: [{ name: 'wlan0', type: 'wifi', mtu: 1500, up: true,
                    bitrate: '390 MBit/s', addr_source: 'dynamic' }],
            },
        });
        expect(out).toContain('dynamic');
    });

    it('reports the name the box announces, as avahi gives it', () => {
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'HiRasp.local' } },
        });
        expect(out).toContain('HiRasp.local');
        expect(out).toContain('avahi-daemon active');
    });

    it('still says something on a box where nothing announces the name', () => {
        // The shape this line exists for: avahi missing, so the .local the certificate
        // promises answers to nothing. Dropping the line left the report silent there.
        const out = formatSupportReport({
            network: { mdns: { service: 'inactive', announced: null } },
        });
        expect(out).toContain('mDNS');
        expect(out).toContain('not announced');
    });

    it('does not turn "could not ask" into "announces nothing"', () => {
        // avahi running, the read failed: unknown. Printing "not answered" there would
        // accuse a box that may be fine.
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: null } },
        });
        expect(out).toContain('unknown · avahi-daemon active');
    });

    // ── The address to type ────────────────────────────────────────────────────
    // Every half was in the report already and no line held them together: the port
    // under WEB INTERFACE, the announced name under NETWORK, the LAN address only ever
    // quoted inside a certificate warning. Joining them by hand is what sends a reader
    // to port 80, where nothing listens, off a box answering perfectly on 8080.

    /** The `Address` line, or undefined when the report printed none. */
    const addressLine = out => out.split('\n').find(l => l.includes('Address'));

    it('gives the address to type, the LAN one first', () => {
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'musics.local' } },
            web_ui: { scheme: 'http', port: 8080, reachable: true, lan_ip: '10.0.4.254' },
        });
        expect(addressLine(out)).toContain('http://10.0.4.254:8080 · also http://musics.local:8080');
    });

    it('drops the port when it is the scheme default', () => {
        // `https://box.local:443` reads as a second, different address.
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'box.local' } },
            web_ui: { scheme: 'https', port: 443, reachable: true, lan_ip: '10.0.4.254' },
        });
        expect(addressLine(out)).toContain('https://box.local');
        expect(addressLine(out)).not.toContain(':443');
    });

    it('drops a port that arrives as text just the same', () => {
        // The core sends an integer; this file exists to survive a report that does not.
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'box.local' } },
            web_ui: { scheme: 'https', port: '443', reachable: true, lan_ip: '10.0.4.254' },
        });
        expect(addressLine(out)).not.toContain(':443');
    });

    it('gives no address where the interface did not answer', () => {
        // A TLS handshake alone sets the scheme — the core clears it only when the
        // handshake failed too. Guarding on the scheme printed an address two lines
        // above the report's own "NOT REACHABLE on port 8443".
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'musics.local' } },
            web_ui: { scheme: 'https', port: 8443, reachable: false, lan_ip: '10.0.4.254' },
        });
        expect(out).toContain('NOT REACHABLE on port 8443');
        expect(addressLine(out)).toBeUndefined();
    });

    it('does not offer a name whose daemon is known to be down', () => {
        // The two probes behind the mDNS line are independent and can disagree. A name
        // announced by a stopped daemon resolves for nobody.
        const out = formatSupportReport({
            network: { mdns: { service: 'inactive', announced: 'musics.local' } },
            web_ui: { scheme: 'http', port: 8080, reachable: true, lan_ip: '10.0.4.254' },
        });
        expect(addressLine(out)).toContain('http://10.0.4.254:8080');
        expect(addressLine(out)).not.toContain('musics.local');
    });

    it('keeps the name avahi itself returned when systemd could not be asked', () => {
        // A null service is "could not ask", never "the daemon is down" — and the name
        // came back from the daemon, which is the stronger measurement of the two.
        const out = formatSupportReport({
            network: { mdns: { service: null, announced: 'musics.local' } },
            web_ui: { scheme: 'http', port: 8080, reachable: true, lan_ip: '10.0.4.254' },
        });
        expect(addressLine(out)).toContain('musics.local');
    });

    it('still gives an address on a box that announces nothing', () => {
        // The population this section is FOR. The name is missing, the LAN address is
        // not, and a report that prints neither leaves the reader with nothing to type.
        const out = formatSupportReport({
            network: { mdns: { service: 'inactive', announced: null } },
            web_ui: { scheme: 'http', port: 8080, reachable: true, lan_ip: '10.0.4.254' },
        });
        expect(addressLine(out)).toContain('http://10.0.4.254:8080');
        expect(addressLine(out)).not.toContain('also');
    });

    it('falls back to the name when the LAN address could not be read', () => {
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'musics.local' } },
            web_ui: { scheme: 'http', port: 8080, reachable: true },
        });
        expect(addressLine(out)).toContain('http://musics.local:8080');
    });

    it('prints no address line when it has neither half', () => {
        const out = formatSupportReport({
            network: { mdns: { service: 'inactive', announced: null } },
            web_ui: { scheme: 'http', port: 8080, reachable: true },
        });
        expect(addressLine(out)).toBeUndefined();
    });

    it('omits the issue date rather than printing undefined', () => {
        // The interface and the core install as separate packages: a newer interface
        // reading an older core's report must not paste `issued undefined` into a mail.
        const out = formatSupportReport({
            web_ui: { certificate: { subject: 'box', not_after: 'b', days_left: 10 } },
        });
        const certLine = out.split('\n').find(l => l.includes('Certificate'));
        expect(certLine).toBeDefined();
        expect(certLine).not.toContain('issued');
        expect(certLine).not.toContain('undefined');
    });

    it('compares the announced name without case, as DNS does', () => {
        // RFC 4343, and two producers: avahi on one side, openssl and the hostname on
        // the other. A difference of case is not a mismatch.
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'HiRasp.local' } },
            web_ui: {
                certificate: { subject: '192.168.178.84', not_after: 'b', days_left: 10,
                    san_dns: ['localhost', 'hirasp.local'], san_ips: [] },
            },
        });
        expect(out).not.toContain('NOT in the certificate');
    });

    it('flags an announced name the certificate does not carry', () => {
        // The certificate is built from the whole hostname, avahi announces the first
        // label only. On a box named `musics.1` the two differ and the promised name
        // answers to nothing — invisible unless the report says so, the two facts
        // living two sections apart.
        const out = formatSupportReport({
            network: { mdns: { service: 'active', announced: 'musics.local' } },
            web_ui: {
                certificate: { subject: '10.0.4.254', not_before: 'a', not_after: 'b',
                    days_left: 800, san_dns: ['localhost', 'musics.1.local'], san_ips: [] },
            },
        });
        expect(out).toContain('Announced name');
        expect(out).toContain('NOT in the certificate');
    });

    it('explains no_license instead of letting it read as a refusal', () => {
        // It means "no .lic on this box, nothing was sent" — the ordinary state of a
        // trial. Read as a server verdict it starts a hunt for a problem that is not there.
        const out = formatSupportReport({
            licence: { online_check: { status: 'no_license', checked_at: '2026-08-31T17:44:32Z' } },
        });
        expect(out).toContain('nothing was sent');
    });

    it('dates the self-update, so "done" says when', () => {
        const out = formatSupportReport({
            self_update: { state: { phase: 'done', from: '0.9.49', to: '0.9.50',
                updated_at: '2026-08-31T17:44:00Z' } },
        });
        expect(out).toContain('at 2026-08-31T17:44:00Z');
    });

    it('marks MPD\'s last error as undated, since MPD keeps it until cleared', () => {
        const out = formatSupportReport({
            library: { mpd_stats: { mpd_error: 'Failed to decode http://127.0.0.1:8000/...' } },
        });
        expect(out).toContain('undated');
    });
});

/** The text of one section, its title left out. */
function section(report, title) {
    const text = formatSupportReport(report);
    const start = text.indexOf(`\n${title}`);
    expect(start, `no section ${title}`).toBeGreaterThan(-1);
    const next = text.slice(start + 1).search(/\n\n[A-Z][^a-z\n]+\n─/);
    return text.slice(start + 1, next === -1 ? undefined : start + 1 + next);
}

describe('formatSupportReport — the journal says what it holds, and what it does not', () => {
    const journal = {
        priority: 'warning', window: '7 days', units: ['mpd.service'],
        lines: ['2026-12-30T21:33:12+01:00 box main.bin[8]: ERROR:m:package_install_failed', '    the reason'],
        left_out: 0, read_since: null, kernel: [], kernel_left_out: 0, kernel_read_since: null,
        kept_since: null, boots: { total: 4, recent: [] },
    };
    const shown = changes => section({ report_version: 2, journal: { ...journal, ...changes } }, 'RECENT ERRORS');

    it('announces errors and warnings, and shows the reason below the message', () => {
        const text = shown({});
        expect(text).toMatch(/^RECENT ERRORS AND WARNINGS \(JOURNAL, 7 DAYS\)/);
        expect(text).toContain('package_install_failed\n      the reason');
        expect(text).not.toContain('left out');
        expect(text).not.toContain('This journal starts');
    });

    it('says a silence is only that of the week when the journal covers it', () => {
        const text = shown({ lines: [], kept_since: '2026-12-31T06:00:00+01:00' });
        expect(text).toContain('This journal starts at 2026-12-31T06:00:00+01:00 — nothing is known of what came before.');
    });

    it('counts what did not fit, apart for the units and the kernel', () => {
        const text = shown({ left_out: 12, kernel: ['usb 1-2: USB disconnect'], kernel_left_out: 3 });
        expect(text).toContain('  … 12 more message(s), older or alike, left out');
        expect(text).toContain('    … 3 more message(s), older or alike, left out');
    });

    it('says when there was too much to read, apart for the units and the kernel', () => {
        const text = shown({ read_since: '2026-12-30T10:00:00+01:00', kernel: ['x'], kernel_read_since: '2026-12-29T09:00:00+01:00' });
        expect(text).toContain('  ⚠ too many messages to read them all — only those since 2026-12-30T10:00:00+01:00 were');
        expect(text).toContain('    ⚠ too many messages to read them all — only those since 2026-12-29T09:00:00+01:00 were');
    });

    it('shows what one reading brought when the other failed', () => {
        const text = shown({ error: 'timed out', kernel: ['usb 1-2: USB disconnect'], kernel_error: 'no pcre2' });
        expect(text).toContain('unit errors could not all be read — timed out');
        expect(text).toContain('package_install_failed');
        expect(text).toContain('kernel journal could not all be read — no pcre2');
        expect(text).toContain('usb 1-2: USB disconnect');
    });

    it('does not lend an older core what it never read', () => {
        // It asked for `-p err`: systemd's own errors, never the programs'.
        const text = section({ report_version: 2, journal: { priority: 'err', window: '7 days', lines: [] } }, 'RECENT ERRORS');
        expect(text).toMatch(/^RECENT ERRORS \(JOURNAL/);
        expect(text).toContain('what the programs print themselves is not read by this core');
        expect(text).not.toContain('the programs they run');
    });
});

describe('formatSupportReport — a library whose disk is not there', () => {
    const mount = { path: '/mnt/nas', source: '//nas/music', fstype: 'cifs' };
    const shown = root => section({
        library: { has_local_library: true, roots_detail: [{ path: '/mnt/nas', exists: true, readable: true, ...root }] },
    }, 'MUSIC LIBRARY');

    it('names what a folder in good order is served from', () => {
        const text = shown({ empty: false, mount });
        expect(text).toContain('exists: yes · readable: yes · on //nas/music (cifs)');
        expect(text).not.toContain('⚠');
    });

    it('says a share is not mounted, which "exists, readable" hid', () => {
        const text = shown({
            empty: true, mount: { path: '/', source: '/dev/root', fstype: 'ext4' },
            not_mounted: { path: '/mnt/nas', source: '//nas/music', state: 'failed, exit-code' },
        });
        expect(text).toContain('⚠ NOT MOUNTED — //nas/music should be on /mnt/nas (failed, exit-code)');
        expect(text).toContain('⚠ EMPTY');
        expect(text).not.toContain('/dev/root');
    });

    it('says a share does not answer, which is neither present nor missing', () => {
        const text = shown({ exists: null, readable: null, no_answer: '5 s', mount });
        expect(text).toContain('⚠ NO ANSWER after 5 s — its disk or its server is gone · on //nas/music (cifs)');
        expect(text).not.toContain('exists:');
    });

    it('gives the reason a folder could not be read', () => {
        expect(shown({ exists: null, readable: null, error: 'Input/output error' })).toContain('⚠ could not be read — Input/output error');
    });

    // Mounted on demand, its server off: opening the folder is what fails, and the disk
    // under it is the box's own.
    it.each([
        [{ no_answer: '5 s' }, '⚠ NO ANSWER after 5 s — its disk or its server is gone'],
        [{ error: 'No such device' }, '⚠ could not be read — No such device'],
    ])('gives the address of a share that would not mount, not the disk of the box: %o', (failure, said) => {
        const text = shown({
            exists: null, readable: null, ...failure, mount: { path: '/', source: '/dev/root', fstype: 'ext4' },
            not_mounted: { path: '/mnt/nas', source: '//nas/music', state: 'inactive' },
        });
        expect(text).toContain(`${said} · //nas/music should be on /mnt/nas (inactive)`);
        expect(text).not.toContain('/dev/root');
    });

    it('does not name a disk for a folder that is not on it', () => {
        const text = shown({ exists: false, readable: false, mount: { path: '/', source: '/dev/root', fstype: 'ext4' } });
        expect(text).toContain('exists: no · readable: no');
        expect(text).not.toContain('/dev/root');
    });

    it('reads as before from a core that says no more', () => {
        expect(shown({})).toMatch(/exists: yes · readable: yes\n/);
    });

    it('gives MPD\'s state and its volume, zero included', () => {
        const mpd = stats => section({ library: { has_local_library: false, mpd_stats: { songs: '1', ...stats } } }, 'MUSIC LIBRARY');
        expect(mpd({ state: 'play', volume: '0' })).toMatch(/MPD\s+play · volume 0%/);
        // MPD without a volume of its own: no figure rather than an invented one.
        expect(mpd({ state: 'stop', volume: '-1' })).toMatch(/MPD\s+stop\n/);
        expect(mpd({ state: 'stop' })).toMatch(/MPD\s+stop\n/);
        expect(mpd({})).not.toMatch(/MPD\s+undefined/);
    });
});

describe('formatSupportReport — services and packages', () => {
    const shown = services => section({ services }, 'SERVICES');

    it('marks a failed service, and says a masked one is', () => {
        const text = shown({
            managed: [
                { name: 'mpd', state: 'failed', sub_state: 'failed', enabled: true, masked: false },
                { name: 'roonbridge', state: 'inactive', sub_state: 'dead', enabled: false, masked: true },
                { name: 'upmpdcli', state: 'inactive', sub_state: 'dead', enabled: false, masked: false },
            ],
            failed_elsewhere: [], total_units: 107,
        });
        expect(text).toMatch(/mpd\s+⚠ failed\/failed\s+enabled at boot: yes/);
        expect(text).toMatch(/roonbridge\s+inactive\/dead\s+MASKED/);
        expect(text).toMatch(/upmpdcli\s+inactive\/dead\s+enabled at boot: no/);
        expect(text).toContain('107 services in total');
    });

    it('says what a failed unit is, once', () => {
        const text = shown({ managed: [], failed_elsewhere: [
            { name: 'mnt-nas.mount', state: 'failed', sub_state: 'failed', description: '/mnt/nas' },
            { name: 'x.service', state: 'failed', sub_state: 'failed', description: 'x.service' },
            { name: 'old', state: 'failed', sub_state: 'failed' },
        ] });
        expect(text).toContain('mnt-nas.mount — /mnt/nas\n');
        expect(text).toContain('    x.service\n');
        expect(text).toContain('    old\n');
    });

    it('says what systemd did not answer, and shows what it did', () => {
        const managed = [{ name: 'mpd', state: 'failed', sub_state: 'failed', enabled: true, masked: null }];
        const text = shown({
            managed, failed_elsewhere: [], total_units: 107,
            unit_files_error: 'timed out', failed_units_error: 'Failed to connect to bus',
        });
        expect(text).toMatch(/mpd\s+⚠ failed\/failed\s+enabled at boot: yes/);
        expect(text).toContain('what is installed could not be read — timed out. A stopped service may be missing');
        expect(text).toContain('the other failed units could not be read — Failed to connect to bus');
        expect(text).toContain('107 services in total');
        expect(shown({ managed, failed_elsewhere: [], total_units: 107 })).not.toContain('could not be read');
    });

    it('says a package installed and not running yet needs a restart', () => {
        const packages = [
            { id: 'mpd', label: 'MPD', status: 'installed', installed_version: '0.24.6', restart_needed: true },
            { id: 'roon', label: 'Roon Bridge', status: 'installed', installed_version: '2.71', restart_needed: false },
        ];
        const text = section({ packages }, 'AUDIO PACKAGES');
        expect(text).toMatch(/MPD\s+installed 0\.24\.6 · ⚠ restart needed/);
        expect(text).toMatch(/Roon Bridge\s+installed 2\.71(\n|$)/);
    });
});

describe('formatSupportReport — an output that is not there', () => {
    const abacus = { card_name: 'Abacus', device_id: 0, usb_id: '20b1:30ab' };
    const shown = (services, extra = {}) => section({
        audio_stack: { selected_output: abacus, outputs: [], services, library_sources: [], ...extra },
    }, 'AUDIO STACK');

    it('says the chosen DAC is not detected', () => {
        const text = shown([{ service_id: 'mpd', configured: true, output: abacus, pinned_device: null }]);
        expect(text).toMatch(/Selected output\s+Abacus \(device 0\) · ⚠ NOT DETECTED now/);
        expect(text).toMatch(/mpd\s+AG-managed · Abacus \(device 0\), not detected now/);
    });

    it('says nothing of the kind when it is there, or when the core does not tell', () => {
        for (const service of [{ pinned_device: 'hw:CARD=Abacus,DEV=0' }, {}]) {
            const text = shown([{ service_id: 'mpd', configured: true, output: abacus, ...service }]);
            expect(text.toLowerCase()).not.toContain('not detected');
        }
    });

    it("calls a file Audiogravity never generates its vendor's, whatever its output", () => {
        // `configured` says there that it has an output, HQPlayer's own page having set it or not.
        for (const configured of [true, false]) {
            const text = shown([{ service_id: 'hqplayerd', regenerable: false, configured, output: null,
                configured_device: 'hw:CARD=Abacus,DEV=0', pinned_device: null }]);
            expect(text).toMatch(/hqplayerd\s+vendor-managed · not pinned · config says hw:CARD=Abacus,DEV=0/);
        }
        const text = shown([{ service_id: 'mpd', regenerable: true, configured: false, output: null }]);
        expect(text).toMatch(/mpd\s+hand-written · not pinned/);
    });

    it('reads the service the selection comes from: AirPlay\'s when MPD has none', () => {
        const text = shown([
            { service_id: 'mpd', configured: true, output: null, pinned_device: null },
            { service_id: 'hqplayerd', configured: true, output: { card_name: 'Other', device_id: 0 }, pinned_device: 'hw:CARD=Other,DEV=0' },
            { service_id: 'airplay', configured: true, output: abacus, pinned_device: null },
        ]);
        expect(text).toContain('⚠ NOT DETECTED now');
        expect(text).toMatch(/mpd\s+AG-managed · not pinned/);
    });

    it('says a source of music is not mounted', () => {
        const text = shown([], { library_sources: [
            { kind: 'partition', path: '/dev/sdb1', label: 'MUSIC', mounted: false },
            { kind: 'mount', path: '/mnt/nas', label: 'nas', mounted: true },
        ] });
        expect(text).toContain('partition /dev/sdb1 MUSIC (not mounted)');
        expect(text).toMatch(/mount \/mnt\/nas nas(\n|$)/);
    });

    it('does not present as running what a stopped service would run with', () => {
        const configured = { nice: '0', cpu_sched: 'rr', cpu_sched_priority: '35', drop_ins: [] };
        const units = [
            { unit: 'upmpdcli.service', load_state: 'loaded', active: 'inactive', configured },
            { unit: 'mpd.service', load_state: 'loaded', active: 'active', configured },
        ];
        const text = section({ report_version: 2, audio_tuning: { units } }, 'AUDIO TUNING');
        expect(text).toMatch(/upmpdcli\s+inactive — would run with rr prio 35/);
        expect(text).toMatch(/mpd\s+rr prio 35/);
    });
});

describe('formatSupportReport — where the music goes, and what answers on the network', () => {
    const shown = peers => section({ report_version: 2, av_peers: { hqplayer: {}, roon: {}, ...peers } }, 'AV NETWORK');

    it('names the output the library plays on', () => {
        expect(shown({ output: { kind: 'box' } })).toMatch(/Library plays on\s+this box/);
        expect(shown({ output: { kind: 'hqplayer', name: 'HQPlayer Desktop' } })).toMatch(/Library plays on\s+HQPlayer Desktop/);
        expect(shown({ output: { kind: 'speaker', name: 'Kitchen', protocol: 'cast', connected: true } }))
            .toMatch(/Library plays on\s+Kitchen \(cast speaker\) · connected/);
        expect(shown({ output: { kind: 'speaker', name: 'Kitchen', protocol: 'airplay', connected: false } }))
            .toContain('Kitchen (airplay speaker) · ⚠ NOT CONNECTED');
        expect(shown({ output_error: 'RuntimeError: x' })).toMatch(/Library plays on\s+could not be read — RuntimeError: x/);
        expect(shown({})).not.toContain('Library plays on');
    });

    it('lists the Cast and AirPlay speakers with their model', () => {
        const text = shown({
            cast_speakers: [{ name: 'Kitchen', model: 'Nest Mini', host: '192.0.2.9' }],
            airplay_speakers: [{ name: 'Bedroom', model: '', host: '192.0.2.10' }],
        });
        expect(text).toMatch(/Cast speaker\s+Kitchen \(Nest Mini\) @ 192\.0\.2\.9/);
        expect(text).toMatch(/AirPlay speaker\s+Bedroom @ 192\.0\.2\.10/);
    });

    it('tells none found, not searched and could not search apart', () => {
        const text = shown({ cast_speakers: [], airplay_speakers_error: 'RuntimeError: avahi' });
        expect(text).toMatch(/Cast speakers\s+none found on this network segment/);
        expect(text).toMatch(/AirPlay speakers\s+could not scan — RuntimeError: avahi/);
        expect(text).not.toContain('UPnP');  // this report never searched for them
    });

    it('gives Roon the state its card shows', () => {
        const roon = fields => shown({ roon: fields });
        // Found by itself: no address set by hand, and it read "not configured".
        const found = roon({ configured_host: null, in_use: true, state: 'connected', zones: 2, found_on_network: null });
        expect(found).toMatch(/Roon Core\s+paired · no address set by hand · connected \(2 zone\(s\)\)/);
        expect(found).not.toMatch(/Roon Core\s+not configured/);
        expect(roon({ configured_host: '127.0.0.1', in_use: false, state: 'waiting_authorization', zones: 0 }))
            .toContain('never paired · waiting for the extension to be enabled in Roon');
        expect(roon({ configured_host: '192.0.2.4', in_use: true, state: 'core_not_found', probe: { reachable: false, port: 9330, error: 'TimeoutError' } }))
            .toContain('192.0.2.4:9330 UNREACHABLE (TimeoutError) · no Roon Core answers');
        expect(roon({ configured_host: null, in_use: true, state: 'brand_new' })).toContain('· brand_new');
        expect(roon({ configured_host: null, in_use: true })).toMatch(/Roon Core\s+paired · no address set by hand(\n|$)/);
    });

    it('names the machine, its processor and its memory', () => {
        const report = {
            box: { ag_version: '1.1.0', machine: 'Raspberry Pi 4 Model B Rev 1.5' },
            system: { cpu: { model: 'Cortex-A72', physical_cores: 4, logical_cores: 4 }, memory: { percent: 42, total_gb: 3.71 } },
        };
        expect(section(report, 'BOX')).toMatch(/Machine\s+Raspberry Pi 4 Model B Rev 1\.5/);
        const system = section(report, 'SYSTEM');
        expect(system).toMatch(/CPU\s+Cortex-A72 · 4 cores, 4 threads/);
        expect(system).toMatch(/Memory\s+42% used of 3\.71 GB/);
    });

    it('says which build of its version the core is, as for the interface', () => {
        const box = fields => section({ box: { ag_version: '1.1.0', ...fields } }, 'BOX');
        expect(box({ build: { build_date: '2026-12-30T21:36:12Z', git_commit: 'ad8580d' } }))
            .toMatch(/Version\s+1\.1\.0 · built 2026-12-30T21:36:12Z · commit ad8580d\n/);
        expect(box({ build: null })).toMatch(/Version\s+1\.1\.0 · build not known/);
        expect(box({})).toMatch(/Version\s+1\.1\.0\n/);  // an older core does not say
    });

    it('says "no carrier" only when the box was asked and has none', () => {
        const link = fields => section({ report_version: 2, network: { links: [{ name: 'br0', type: 'wired', mtu: 1500, up: true, ...fields }] } }, 'NETWORK');
        expect(link({ carrier: false })).toContain('wired · no carrier');
        expect(link({ carrier: true })).toContain('wired · speed not given');
        expect(link({})).toContain('wired · speed not given');
    });

    it('names the account that has no subscription, and lists it as nothing else', () => {
        const text = section({ streaming: { qobuz: true, tidal: true, highresaudio: false, no_subscription: ['tidal'] } }, 'STREAMING ACCOUNTS');
        expect(text).toMatch(/tidal\s+signed in · ⚠ NO SUBSCRIPTION on this account/);
        expect(text).toMatch(/qobuz\s+signed in\n/);
        expect(text).toMatch(/highresaudio\s+not signed in(\n|$)/);
        expect(text).not.toContain('no_subscription');
    });
});

describe('formatSupportReport — which program has the sound card', () => {
    const live = fields => section({
        report_version: 2,
        audio_live: {
            cards: [], cpu_governor: null,
            active_streams: [{ stream: 'card1/pcm0p/sub0', direction: 'playback', format: '', rate: '', channels: '', ...fields }],
        },
    }, 'AUDIO LIVE');
    const dsd = { format: 'DSD_U32_BE', rate: '88200 (88200/1)', channels: '2' };

    it('names the one that plays', () => {
        expect(live({ ...dsd, state: 'RUNNING', held_by: 'Music Player Daemon' }))
            .toMatch(/playback\s+card1\/pcm0p\/sub0 · DSD_U32_BE · 88200 \(88200\/1\) Hz · 2 ch · held by Music Player Daemon\n/);
    });

    it('names the one that keeps the card and plays nothing', () => {
        // HQPlayer Embedded keeps its DAC from its start: no format is set, and the line
        // read " ·  ·  Hz ·  ch".
        expect(live({ state: 'OPEN', held_by: 'HQPlayer Embedded' }))
            .toMatch(/playback\s+card1\/pcm0p\/sub0 · NOT PLAYING \(open\) · held by HQPlayer Embedded\n/);
        expect(live({ ...dsd, state: 'PAUSED', held_by: 'Music Player Daemon' }))
            .toContain('2 ch · NOT PLAYING (paused) · held by Music Player Daemon');
        expect(live({ ...dsd, state: 'DRAINING', held_by: 'aplay' })).not.toContain('NOT PLAYING');
    });

    it('says when nobody can tell, and nothing for a core that was not asked', () => {
        expect(live({ ...dsd, state: 'RUNNING', held_by: null })).toContain('held by a program the kernel does not name');
        expect(live(dsd)).toMatch(/2 ch\n/);
    });
});
