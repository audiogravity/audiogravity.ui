/**
 * @module AgPerformancePage
 * @description Page component for the Performance tuning tab. Orchestrates CPU governors, Latency and Network tests.
 * 
 * @element ag-performance-page
 * 
 * @property {Array} cpuInfo - The processors, one per governor card
 * @property {Object|null} cpuGeneralInfo - Model, architecture, cores and speeds, shown above the cards
 * 
 * @dependency ag-latency-test
 * @dependency ag-network-test
 * @dependency ag-governor-card
 * @dependency ag-rt-monitor
 */
import { LitElement, html } from 'lit';
import {
    apiGet,
    apiPost,
    showToast,
    showConfirm,
    AppState,
    addToHistory,
    handleError,
    EventEmitter
} from '../../common.js';
import { isGuest } from '../../auth.js';
import { FetchController } from '../../core/FetchController.js';
import { ContextConsumer } from '@lit/context';
import { appContext } from '../../core/app-context.js';
import { logger } from '../../utils.js';
import { CPU_CORE_METRICS_WINDOW, appendSample, appendSampleTime, isPause, spanOfLast } from '../../core/metrics-window.js';
import { formatCpuFrequency, slowedBySupply } from '../utils-lit.js';
import '../../components/molecules/ag-rt-monitor.js';
import '../atoms/ag-button.js';
import './ag-card-grid.js';
import '../molecules/ag-governor-card.js';
import '../atoms/ag-stat-box.js';

/**
 * AgPerformancePage
 * Orchestrates the Performance tab: CPU Governors, Latency Test, and Network Test.
 */
export class AgPerformancePage extends LitElement {
    static properties = {
        cpuInfo: { type: Array },
        cpuGeneralInfo: { type: Object },
        _shown: { state: true }
    };

    constructor() {
        super();
        this.cpuInfo = [];
        /** @type {string|null} The governor last chosen on a card — what Apply All offers. */
        this._lastChosenGovernor = null;
        this.cpuGeneralInfo = null;
        this._loaded = false;
        /** @type {boolean} Whether the Performance tab is the one shown. */
        this._shown = false;
        this._cpuMetricsMap = new Map(); // Store real-time metrics and history
        /** @type {number[]} Arrival time (ms) of each sample the cores' histories hold. */
        this._historyTimes = [];
        /** @type {boolean[]|null} Per logical CPU: throttled since the previous monitoring tick. */
        this._cpuThrottled = null;

        this._onSysinfoUpdate = this._handleSysinfoUpdate.bind(this);

        this.dataFetch = new FetchController(this, {
            autoFetch: false,
            fetchFn: async () => {
                const [cpuGen, cpuDetailed] = await Promise.all([
                    apiGet('/sysinfo/cpu').catch(e => { logger.warn(e); return null; }),
                    apiGet('/performance/cpu/info')
                ]);

                const formattedCpuInfo = cpuDetailed.map(cpu => {
                    const cpusWithSameCore = cpuDetailed.filter(
                        c => c.physical_id === cpu.physical_id && c.core_id === cpu.core_id
                    );
                    const threadIndex = cpusWithSameCore.findIndex(c => c.cpu_id === cpu.cpu_id);
                    cpu.threadLabel = threadIndex > 0 ? `, Thread: ${threadIndex}` : '';

                    // Add grouping info for sibling identification
                    cpu.isSibling = cpusWithSameCore.length > 1;
                    // Use physical_id and core_id to create a unique enough stable index
                    cpu.coreGroupIndex = (cpu.physical_id * 100) + cpu.core_id;
                    
                    return cpu;
                });

                return { cpuGeneralInfo: cpuGen, cpuInfo: formattedCpuInfo };
            },
            // The description of the processor: model, cores, threads. As stable as anything
            // this interface shows — it cannot change unless the hardware does — so serving
            // it from a snapshot says nothing false. Only this panel is covered: the latency
            // and network tests on the same tab measure the network, and reporting a stored
            // result for those would be an outright lie. They report their own failure.
            snapshotKey: 'cpu-info',
            // `/sysinfo/cpu` is swallowed to null above, so a half-answer still resolves.
            snapshotWhen: (data) => !!data.cpuGeneralInfo
                && Array.isArray(data.cpuInfo) && data.cpuInfo.length > 0,
            onSuccess: (data) => {
                this.cpuGeneralInfo = data.cpuGeneralInfo;
                this.cpuInfo = data.cpuInfo;
            }
        });

        // Subscribe to Global App Context for Tab Changes
        new ContextConsumer(this, {
            context: appContext,
            subscribe: true,
            callback: (state) => {
                if (state && state.currentTab) {
                    this._handleTabChanged({ active: state.currentTab });
                }
            }
        });
    }

    createRenderRoot() {
        return this; // Light DOM
    }

    async connectedCallback() {
        super.connectedCallback();
        EventEmitter.on('sysinfo-update', this._onSysinfoUpdate);

        if (AppState.currentTab === 'performance' || window.location.hash === '#performance') {
            await this.updateComplete;
            this._loadData();
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        EventEmitter.off('sysinfo-update', this._onSysinfoUpdate);
    }

    _handleTabChanged(data) {
        this._shown = data.active === 'performance';
        if (this._shown && !this._loaded) {
            this._loadData();
        }
    }

    _handleSysinfoUpdate(data) {
        if (!data || !data.cpu_per_core) return;

        // Which cores were throttled since the previous tick, as the core decided it;
        // null on a processor that exposes no throttle counter.
        this._cpuThrottled = Array.isArray(data.cpu_throttled) ? data.cpu_throttled : null;

        // A pause in the stream (app hidden, offline): the next sample opens a gap, so
        // samples minutes apart are not drawn side by side as if consecutive.
        const now = Date.now();
        const paused = isPause(this._historyTimes[this._historyTimes.length - 1], now);
        this._historyTimes = appendSampleTime(this._historyTimes, now, paused, CPU_CORE_METRICS_WINDOW);

        data.cpu_per_core.forEach((usage, index) => {
            // By position: psutil lists the CPUs /proc/stat shows, in order — the cpu_id
            // while every CPU is online, not once one in the middle is taken offline.
            // BACKLOG: see "Un processeur mis hors ligne décale les charges de la page
            // Performance" in audiogravity.ops/BACKLOG.md.
            let metrics = this._cpuMetricsMap.get(index);
            if (!metrics) {
                metrics = { usage: 0, temp: null, history: [] };
                this._cpuMetricsMap.set(index, metrics);
            }

            metrics.usage = usage;
            metrics.history = appendSample(metrics.history, usage, paused, CPU_CORE_METRICS_WINDOW);

            // Intelligent Temperature Mapping:
            // Find the CPU object for this index to get its core_id
            const cpu = this.cpuInfo.find(c => c.cpu_id === index);
            if (cpu && data.cpu_core_temps) {
                // Try to find a sensor named "Core X" where X is core_id
                const coreTemp = data.cpu_core_temps[`Core ${cpu.core_id}`] 
                               || data.cpu_core_temps[`Package id 0`] // Fallback to package
                               || Object.values(data.cpu_core_temps)[0]; // Fallback to first available sensor
                
                if (coreTemp !== undefined) {
                    metrics.temp = coreTemp;
                }
            }
        });

        // Optimization: only update if on performance tab
        if (AppState.currentTab === 'performance') {
            this.requestUpdate();
        }
    }

    /**
     * Whether a Raspberry Pi short of power slowed the processor down since the previous
     * monitoring tick (slowedBySupply). It slows every core at once; the speed written
     * above the cards is then the one Linux asked for, not the one it runs at.
     * @returns {boolean}
     */
    _slowedBySupply() {
        return (this.cpuInfo || []).some((cpu) =>
            slowedBySupply(this._cpuThrottled?.[cpu.cpu_id], cpu.throttle_count));
    }

    /**
     * The processor's speed as written above the cards (formatCpuFrequency).
     * @returns {string} "Slowed down", the speed ("1800 MHz"), or "N/A".
     */
    _currentFreqText() {
        return formatCpuFrequency(this.cpuGeneralInfo?.current_freq, this._slowedBySupply());
    }

    _loadData() {
        this._loaded = true;
        return this.dataFetch.fetch();
    }

    async _handleGovernorChange(e) {
        const { cpuId, governor } = e.detail;
        try {
            await apiPost('/performance/cpu/governor/set', {
                governor: governor,
                cpu_id: cpuId
            });
            if (showToast) showToast('success', 'Governor set', `CPU ${cpuId} now runs ${governor}.`);
            if (addToHistory) addToHistory('performance', `Set governor ${governor} on CPU ${cpuId}`, true);

            // Keep what the page knows in step, without a reload: Apply All used to offer
            // the first core's governor as read at the last load, so a choice just made on
            // a card was offered back as its old value.
            const cpu = this.cpuInfo.find(c => c.cpu_id === cpuId);
            if (cpu) cpu.current_governor = governor;
            this._lastChosenGovernor = governor;
        } catch (error) {
            console.error(`Failed to set governor for CPU ${cpuId}:`, error);
            handleError(error, 'Failed to set governor');
            this._loadData(); // Reset state on failure
        }
    }

    async _applyAllGovernors() {
        // The governor last chosen on a card, else the first core's. The API field is
        // `current_governor` (see ag-governor-card.js); using `.governor` yielded
        // undefined, which surfaced as 'Set "undefined"...' and a backend
        // "governor: Field required".
        const governor = this._lastChosenGovernor
            || this.cpuInfo[0]?.current_governor
            || 'performance';

        const confirmed = await showConfirm(
            'Apply Governor to All CPUs',
            `Set "${governor}" governor on all CPUs?`
        );
        if (!confirmed) return;

        try {
            await apiPost('/performance/cpu/governor/set', {
                governor: governor,
                scope: 'all'
            });

            if (showToast) showToast('success', 'Governor set', `Every CPU now runs ${governor}.`);
            if (addToHistory) addToHistory('performance', `Applied governor ${governor} to all CPUs`, true);
            await this._loadData();
        } catch (error) {
            handleError(error, 'Failed to apply governor');
        }
    }

    async _saveGovernorConfig() {
        try {
            await apiPost('/performance/cpu/governor/save');
            if (showToast) showToast('success', 'Governors saved', 'The box keeps these settings.');
            if (addToHistory) addToHistory('performance', 'Saved CPU governor configuration to disk', true);
        } catch (error) {
            handleError(error, 'Failed to save configuration');
        }
    }

    async _createGovernorService() {
        const confirmed = await showConfirm(
            'Create Systemd Service',
            'Create systemd service to apply CPU governors at boot?'
        );
        if (!confirmed) return;

        try {
            await apiPost('/performance/cpu/governor/systemd/create');
            if (showToast) showToast('success', 'Service created', 'The governors are applied at every start of the box.');
            if (addToHistory) addToHistory('performance', 'Created and enabled governor systemd service', true);
        } catch (error) {
            handleError(error, 'Failed to create service');
        }
    }

    render() {
        return html`
            <div class="performance-zone">
                <!-- CPU Governor Section -->
                <div class="performance-section tab-zone">
                    <div class="tab-title-container">
                        <h2>PERFORMANCE</h2>
                    </div>
                    
                    ${this.cpuGeneralInfo ? html`
                        <div class="cpu-general-info grid-fit" style="--grid-min-width: 200px;">
                            <ag-stat-box variant="tertiary" label="CPU Model" value-class="cpu-stat-value" .value=${this.cpuGeneralInfo.model}></ag-stat-box>
                            <ag-stat-box variant="tertiary" label="Architecture" value-class="cpu-stat-value" .value=${this.cpuGeneralInfo.architecture}></ag-stat-box>
                            <ag-stat-box variant="tertiary" label="Core Topology" value-class="cpu-stat-value" .value="${this.cpuGeneralInfo.physical_cores}P / ${this.cpuGeneralInfo.logical_cores}L Cores"></ag-stat-box>
                            <ag-stat-box variant="tertiary" label="Current Freq" value-class="cpu-stat-value" .value=${this._currentFreqText()}></ag-stat-box>
                            <ag-stat-box variant="tertiary" label="Freq Range" value-class="cpu-stat-value" .value="${this.cpuGeneralInfo.min_freq} - ${this.cpuGeneralInfo.max_freq}" unit="MHz"></ag-stat-box>
                        </div>
                    ` : ''}

                    <ag-card-grid 
                        id="governorGrid" 
                        class="governor-grid" 
                        grid-class="governor-grid"
                        skeleton-class="governor-tile" 
                        empty-message="No CPU information available"
                        .items=${this.cpuInfo}
                        ?loading=${this.dataFetch.loading}
                        error=${this.dataFetch.error || ''}
                        .renderItem=${(cpu, index) => {
                            const metrics = this._cpuMetricsMap.get(cpu.cpu_id) || { usage: 0, temp: null, history: [] };
                            return html`
                                <ag-governor-card
                                    .cpu=${cpu}
                                    .delayIndex=${index}
                                    .usage=${metrics.usage}
                                    .temp=${metrics.temp}
                                    .usageHistory=${metrics.history}
                                    .usageSpan=${spanOfLast(this._historyTimes, metrics.history.length)}
                                    .throttled=${this._cpuThrottled?.[cpu.cpu_id] === true}>
                                </ag-governor-card>
                            `;
                        }}
                        @governor-change=${this._handleGovernorChange}>
                    </ag-card-grid>

                    ${!isGuest() ? html`
                        <div class="config-actions" style="justify-content: flex-start; margin-top: var(--spacing-md); gap: var(--spacing-sm);">
                            <ag-button type="secondary" compact icon="icon-spinner11" label="Refresh" @click=${this._loadData}></ag-button>
                            <ag-button type="secondary" compact icon="icon-stack" label="Apply All" @click=${this._applyAllGovernors}></ag-button>
                            <ag-button type="secondary" compact icon="icon-floppy-disk" label="Save Conf" @click=${this._saveGovernorConfig}></ag-button>
                            <ag-button type="secondary" compact icon="icon-cog" label="Create Service" @click=${this._createGovernorService}></ag-button>
                        </div>
                    ` : ''}
                </div>

                ${!isGuest() ? html`
                <!-- Latency Test Component -->
                <ag-latency-test id="agLatencyTest"></ag-latency-test>

                <!-- Network Stability Test -->
                <ag-network-test id="agNetworkTest"></ag-network-test>
                ` : ''}

                <!-- RT Process Monitor -->
                <ag-rt-monitor ?visible=${this._shown}></ag-rt-monitor>
            </div>
        `;
    }
}

customElements.define('ag-performance-page', AgPerformancePage);
