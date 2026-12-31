import { html } from 'lit';
import './ag-support-report.js';
import { formatSupportReport } from '../../core/support-report-format.js';

export default {
    title: 'Organisms/SupportReport',
    component: 'ag-support-report',
    argTypes: {
        show: { control: 'boolean' },
    },
};

/** A box in trouble, shaped like the core's real payload, for the stories below. */
const SAMPLE = {
    report_version: 2,
    generated_at: '2026-12-31T06:24:47+00:00',
    box: {
        ag_version: '1.1.0',
        build: { version: '1.1.0', arch: 'aarch64', build_date: '2026-12-30T21:52:41Z', git_commit: 'def5678', git_branch: 'main' },
        machine: 'Raspberry Pi 4 Model B Rev 1.5',
        architecture: 'aarch64',
        hostname: 'lounge',
        os: 'Linux 6.12.0-rpi',
        enabled_modules: ['auth', 'license', 'sysinfo', 'services'],
    },
    licence: {
        status: 'lifetime',
        plan: 'perpetual',
        device_id: '5637e65cac19c793aede9ad4b9f4b18afcb91b97',
        order_id: 'AG-F7W9…',
        activated_at: '2026-01-14',
        online_check: { status: 'valid', checked_at: '2026-12-31T06:00:00+00:00' },
    },
    system: {
        uptime: '9 hours 12 minutes',
        kernel: '6.12.0-rpi',
        os_release: 'Debian GNU/Linux 13 (trixie)',
        load_average: { one_minute: 0.33, five_minutes: 0.51, fifteen_minutes: 0.42 },
        cpu: { model: 'Cortex-A72', physical_cores: 4, logical_cores: 4 },
        memory: { percent: 60.8, total_gb: 3.71 },
        temperature: { cpu_temp: 55.7 },
        network_interfaces: [{ name: 'eth0', ipv4: ['192.0.2.42'], ipv6: [], is_up: true }],
    },
    network: {
        gateway: '192.0.2.1',
        default_interface: 'eth0',
        lan_ip: '192.0.2.42',
        dns_servers: ['192.0.2.1'],
        clock: { timezone: 'Europe/Paris', ntp_synchronized: 'yes', local_time: '2026-12-31T07:24:47+01:00' },
        links: [{ name: 'eth0', up: true, mtu: 1500, type: 'wired', carrier: true, speed_mbps: 1000, duplex: 'full', addr_source: 'dynamic' }],
        mdns: { service: 'active', announced: 'lounge.local' },
        reachability: { internet: { host: 'audiogravity.app', port: 443, reachable: true, latency_ms: 24 } },
    },
    web_ui: {
        port: 8080, lan_ip: '192.0.2.42', scheme: 'http', reachable: true,
        ui_build: { version: '1.1.0', build_date: '2026-12-30T21:58:00Z', git_commit: 'abc1234' },
    },
    self_update: {
        state: { phase: 'idle' },
        bootstrap_url: 'https://audiogravity.app/install-core.sh',
        releases: { accessible: true, latest: 'v1.1.0', http_status: 200, latency_ms: 47 },
        download_token_present: false,
    },
    env_sanity: { path: '/etc/audiogravity/.env', exists: true, mode: '0o600', keys_present: 31, expected_keys: 43, missing: [], unknown: [] },
    storage: {
        mounts: [
            { mountpoint: '/', used_percent: 33.1, free_bytes: 38654705664, read_only: false },
            { mountpoint: '/mnt/nas', error: 'no answer after 5 s' },
        ],
    },
    packages: [
        { id: 'mpd', label: 'Music Player Daemon', status: 'installed', installed_version: '0.24.6', supported_here: true, restart_needed: true },
        { id: 'airplay', label: 'Shairport Sync', status: 'installed', installed_version: '5.6.3', supported_here: true },
    ],
    services: {
        managed: [
            { name: 'mpd', state: 'active', sub_state: 'running', enabled: true, masked: false },
            { name: 'shairport-sync', state: 'failed', sub_state: 'failed', enabled: true, masked: false },
            { name: 'upmpdcli', state: 'inactive', sub_state: 'dead', enabled: false, masked: false },
        ],
        failed_elsewhere: [{ name: 'mnt-music.mount', state: 'failed', sub_state: 'failed', description: '/mnt/music' }],
        total_units: 118,
    },
    audio_stack: {
        selected_output: { card_name: 'Abacus', device_id: 0 },
        outputs: [{ card_name: 'Headphones', label: 'Headphones — bcm2835 Headphones', hw: 'hw:CARD=Headphones,DEV=0' }],
        services: [
            { service_id: 'mpd', configured: false, output: { card_name: 'Abacus', device_id: 0 }, configured_device: 'hw:2,0', pinned_device: null },
            { service_id: 'airplay', configured: true, output: { card_name: 'Abacus', device_id: 0 }, configured_device: 'hw:CARD=Abacus,DEV=0', pinned_device: null },
        ],
        library_sources: [{ kind: 'mount', path: '/mnt/nas', label: 'nas (cifs)', mounted: true }],
    },
    audio_live: {
        cards: [{ index: 0, id: 'Headphones', description: 'bcm2835_headpho - bcm2835 Headphones' }],
        active_streams: [{ stream: 'card0/pcm0p/sub0', direction: 'playback', format: '', rate: '', channels: '', state: 'OPEN', held_by: 'HQPlayer NAA' }],
        cpu_governor: 'ondemand',
        cpu_mhz: null,
        cpu_slowed: true,
    },
    audio_tuning: {
        units: [
            {
                unit: 'mpd.service', load_state: 'loaded', active: 'active', started_at: 'Wed 2026-12-30 22:12:03 CET',
                configured: { nice: '0', cpu_affinity: '3', cpu_sched: 'rr', cpu_sched_priority: '45', io_accounting: 'yes', ip_accounting: 'yes', drop_ins: ['override.conf'] },
                live: { nice: 0, cpu_sched: 'rr', cpu_sched_priority: 45, cpu_affinity: '3', io: 'none: prio 0' },
            },
            {
                unit: 'upmpdcli.service', load_state: 'loaded', active: 'inactive',
                configured: { nice: '0', cpu_affinity: '2', cpu_sched: 'rr', cpu_sched_priority: '35', io_accounting: 'yes', ip_accounting: 'yes', drop_ins: [] },
            },
        ],
    },
    av_peers: {
        output: { kind: 'speaker', name: 'Kitchen', protocol: 'cast', connected: false },
        upnp_renderers: [],
        cast_speakers: [],
        airplay_speakers: [{ name: 'Bedroom', model: 'AudioAccessory5,1', host: '192.0.2.50' }],
        upnp_servers: [{ name: 'MinimServer[nas]', host: '192.0.2.10' }],
        hqplayer: { configured_host: null, found_on_network: [] },
        roon: { configured_host: null, in_use: true, state: 'core_not_found', zones: 0, found_on_network: null },
    },
    library: {
        has_local_library: true,
        declared_roots: ['/mnt/music', '/mnt/nas'],
        roots_detail: [
            {
                path: '/mnt/music', exists: true, readable: true, empty: true,
                mount: { path: '/', source: '/dev/mmcblk0p2', fstype: 'ext4' },
                not_mounted: { path: '/mnt/music', source: '//192.0.2.10/music', state: 'failed, exit-code' },
            },
            {
                path: '/mnt/nas', exists: null, readable: null, no_answer: '5 s',
                mount: { path: '/', source: '/dev/mmcblk0p2', fstype: 'ext4' },
                not_mounted: { path: '/mnt/nas', source: '//192.0.2.11/nas', state: 'activating' },
            },
        ],
        mpd_database: { path: '/var/lib/mpd/db', declared: 'declared', exists: false },
        mpd_stats: { songs: '0', albums: '0', artists: '0', state: 'stop', volume: '80' },
    },
    streaming: { qobuz: true, tidal: true, highresaudio: false, roon: true, no_subscription: ['tidal'] },
    configs: [
        {
            service_id: 'mpd',
            path: '/etc/mpd.conf',
            exists: true,
            dropped_comments: 65,
            redacted: 1,
            truncated: 0,
            lines: [
                'music_directory "/mnt/music"',
                'password «redacted»',
                'audio_output {',
                '    type "alsa"',
                '    device "hw:2,0"',
                '}',
            ],
        },
    ],
    journal: {
        priority: 'warning',
        window: '7 days',
        units: ['ag-core-server.service', 'mpd.service', 'mnt-music.mount'],
        boots: { total: 1, recent: ['  0  2026-12-30T22:12:01+01:00 → 2026-12-31T07:24:39+01:00'] },
        kept_since: '2026-12-30T22:12:01+01:00',
        lines: [
            '2026-12-30T22:12:20+01:00 lounge mount[612]: mount error(113): could not connect to 192.0.2.10 Unable to find suitable address.',
            '2026-12-30T22:12:20+01:00 lounge systemd[1]: mnt-music.mount: Mount process exited, code=exited, status=32/n/a',
            '2026-12-30T22:14:02+01:00 lounge mpd[818]: exception: Failed to open ALSA device "hw:2,0": No such file or directory  [×6, last 2026-12-31T07:02:11+01:00]',
        ],
        left_out: 0,
        read_since: null,
        kernel: [
            '2026-12-30T22:12:09+01:00 lounge kernel: hwmon hwmon1: Undervoltage detected!  [×4, last 2026-12-31T06:19:31+01:00]',
            '2026-12-30T23:40:17+01:00 lounge kernel: usb 1-2: USB disconnect, device number 4',
        ],
        kernel_left_out: 0,
        kernel_read_since: null,
    },
};

/** Render the window with a report already loaded — no core needed in Storybook. */
const Template = (args) => {
    const element = document.createElement('ag-support-report');
    element.show = args.show;
    element._text = args.text;
    element._error = args.error || '';
    element._loading = args.loading || false;
    return html`<div style="height: 640px; padding: 20px;">${element}</div>`;
};

export const HandEditedConfig = Template.bind({});
HandEditedConfig.args = { show: true, text: formatSupportReport(SAMPLE) };
HandEditedConfig.parameters = {
    docs: {
        description: {
            story:
                'The case the report was built for: MPD hand-written rather than AG-managed, ' +
                'its DAC gone after an undervoltage, a share that did not mount and another ' +
                'whose server is silent, the music sent to a speaker that is not there, and an ' +
                'account without a subscription. Each of those had to be guessed at, one ' +
                'round-trip at a time.',
        },
    },
};

export const Collecting = Template.bind({});
Collecting.args = { show: true, text: '', loading: true };

export const Failed = Template.bind({});
Failed.args = { show: true, text: '', error: 'Could not collect the report.' };
