<template>
  <section class="board-data board-history" aria-labelledby="board-history-title">
    <header class="data-heading">
      <div>
        <h2 id="board-history-title">时序明细</h2>
        <span v-if="mode === 'matrix'">{{ filteredMatrixRows.length }} 个采样时刻 · {{ matrixColumns.length }} 台设备同刻对齐</span>
        <span v-else-if="!deviceCode">{{ selectedDevices.length }} 台设备</span>
        <button v-else-if="selectedDevices.length" type="button" class="board-button" @click="emit('locate', deviceCode)">
          产线定位
        </button>
      </div>

      <div class="history-filters">
        <div class="table-filters" role="group" aria-label="展示形式">
          <button type="button" :aria-pressed="mode === 'matrix'" @click="mode = 'matrix'">全线宽表</button>
          <button type="button" :aria-pressed="mode === 'cards'" @click="mode = 'cards'">分设备卡</button>
        </div>

        <button
          v-if="mode === 'matrix'"
          type="button"
          class="board-button filter-toggle"
          :aria-pressed="onlyBreachedRows"
          @click="
            onlyBreachedRows = !onlyBreachedRows;
            matrixPage = 1;
          "
        >
          仅越限时刻
        </button>

        <label v-else>
          设备
          <select v-model="deviceCode">
            <option value="">全部设备</option>
            <option v-for="device in readableDevices" :key="device.code" :value="device.code">{{ device.name }}</option>
          </select>
        </label>

        <div class="table-filters" role="group" aria-label="时间区间">
          <button
            v-for="opt in dayOptions"
            :key="opt.days"
            type="button"
            :aria-pressed="days === opt.days"
            @click="days = opt.days"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>
    </header>

    <!-- Mode 1: Full-Widescreen Synchronized Multi-Station Telemetry Matrix -->
    <template v-if="mode === 'matrix'">
      <p v-if="matrixBusy" class="board-empty" role="status">正在同步全产线时序矩阵…</p>
      <div v-else-if="matrixError" class="board-empty" role="alert">
        {{ matrixError }}
        <button type="button" class="board-button" @click="matrixRetry++">重试</button>
      </div>
      <p v-else-if="!filteredMatrixRows.length" class="board-empty">
        {{ onlyBreachedRows ? "所选时段内暂无越限采样时刻。" : "所选时段暂无采样记录。" }}
      </p>
      <template v-else>
        <div
          :key="`${days}-${onlyBreachedRows}`"
          ref="matrixWrap"
          class="board-table-scroll board-pane-enter"
          tabindex="0"
          aria-label="全产线同步时序矩阵"
        >
          <table class="board-table matrix-wide-table">
            <thead>
              <tr>
                <th scope="col" class="sticky-time-col">采样时刻</th>
                <th
                  v-for="col in matrixColumns"
                  :key="col.device.code"
                  scope="col"
                  class="number matrix-col-head"
                >
                  <button
                    type="button"
                    class="matrix-station-btn"
                    :title="`在三维产线定位 ${col.device.name}`"
                    @click="emit('locate', col.device.code)"
                  >
                    <strong>{{ shortName(col.device.name) }}</strong>
                    <small>{{ col.metric.name }} ({{ col.metric.unit }})</small>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedMatrixRows" :key="row.ts" :class="{ 'row-has-breach': row.hasBreach }">
                <th scope="row" class="mono sticky-time-col">
                  <time :datetime="row.iso">{{ formatDate(row.ts).slice(5) }}</time>
                </th>
                <td
                  v-for="col in matrixColumns"
                  :key="col.device.code"
                  class="number mono"
                  :class="cellClass(col, row.iso, row.cells[col.device.code])"
                >
                  {{ formatCell(row.cells[col.device.code]) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <footer v-if="matrixPageCount > 1" class="board-device-pages" aria-label="时序矩阵分页">
          <span>
            第 {{ (matrixPage - 1) * matrixPageSize + 1 }}–{{ Math.min(matrixPage * matrixPageSize, filteredMatrixRows.length) }} 条 / 共 {{ filteredMatrixRows.length }} 个时刻
          </span>
          <div class="pager-btns">
            <button type="button" class="board-button" :disabled="matrixPage <= 1" @click="matrixPage--">上一页</button>
            <span class="mono">{{ matrixPage }} / {{ matrixPageCount }}</span>
            <button type="button" class="board-button" :disabled="matrixPage >= matrixPageCount" @click="matrixPage++">下一页</button>
          </div>
        </footer>
      </template>
    </template>

    <!-- Mode 2: Per-Device Table + Sparkline Cards -->
    <template v-else>
      <p v-if="!selectedDevices.length" class="board-empty">
        {{ deviceCode ? "当前设备无可查看的时序，请重新选择设备。" : "当前范围内没有采样设备。" }}
      </p>
      <div
        v-else
        :key="`${deviceCode}-${days}-${page}`"
        ref="grid"
        class="board-history-grid"
        :class="{ 'single-device': visibleDevices.length === 1 }"
      >
        <BoardHistoryCard
          v-for="(device, idx) in visibleDevices"
          :key="device.code"
          :device="device"
          :range="range"
          :style="{ '--card-idx': idx }"
        />
      </div>
      <footer v-if="pageCount > 1" class="board-device-pages" aria-label="设备分页">
        <span>设备 {{ (page - 1) * perPage + 1 }}–{{ Math.min(page * perPage, selectedDevices.length) }} / {{ selectedDevices.length }}</span>
        <div class="pager-btns">
          <button type="button" class="board-button" :disabled="page <= 1" aria-label="上一组设备" @click="page--">上一组</button>
          <span class="mono">{{ page }} / {{ pageCount }}</span>
          <button type="button" class="board-button" :disabled="page >= pageCount" aria-label="下一组设备" @click="page++">下一组</button>
        </div>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { deviceAllows, errorMessage, getHistory, permission, type Device, type Metric, type Overview } from "../../api/thesis";
import BoardHistoryCard from "./BoardHistoryCard.vue";
import { formatDate, formatValue } from "./format";
import { sampleStatus, isMetricBreached } from "./metrics";

const props = defineProps<{ overview: Overview }>();
const emit = defineEmits<{ locate: [code: string]; focus: [code: string] }>();
const route = useRoute();
const router = useRouter();

const dayOptions = [
  { days: 1, label: "24 小时" },
  { days: 3, label: "3 天" },
  { days: 7, label: "7 天" },
] as const;

// A direct link opens the scoped card before the matrix watcher can fetch other devices.
const mode = computed({
  get: () => route.query.device === undefined ? "matrix" : "cards",
  set: (value: string) => {
    void router.replace({ query: { ...route.query, device: value === "cards" ? "" : undefined } });
  },
});
const onlyBreachedRows = ref(false);
const deviceCode = computed({
  get: () => typeof route.query.device === "string" ? route.query.device : "",
  set: (device: string) => { void router.replace({ query: { ...route.query, device } }); },
});
const days = ref<number>(1);
const page = ref(1);
const perPage = 4;
const grid = ref<HTMLElement>();

const readableDevices = computed(() =>
  props.overview.devices.filter((device) => deviceAllows(device, permission.telemetry) && device.metrics.length > 0),
);
const selectedDevices = computed(() =>
  readableDevices.value.filter((device) => !deviceCode.value || device.code === deviceCode.value),
);
const pageCount = computed(() => Math.max(1, Math.ceil(selectedDevices.value.length / perPage)));
const visibleDevices = computed(() => selectedDevices.value.slice((page.value - 1) * perPage, page.value * perPage));

const range = computed(() => {
  const to = props.overview.end;
  const start = Math.max(
    Date.parse(props.overview.start),
    Date.parse(to) - days.value * 86400000 + props.overview.sampleMinutes * 60000,
  );
  return { from: new Date(start).toISOString(), to };
});

// Synchronized widescreen matrix state
interface MatrixColumn {
  device: Device;
  metric: Metric;
}
interface MatrixRow {
  ts: number;
  iso: string;
  cells: Record<string, number | undefined>;
  hasBreach: boolean;
}

const matrixColumns = computed<MatrixColumn[]>(() =>
  readableDevices.value.map((device) => ({ device, metric: device.metrics[0] })),
);

const matrixRows = shallowRef<MatrixRow[]>([]);
const matrixBusy = ref(false);
const matrixError = ref("");
const matrixRetry = ref(0);
const matrixPage = ref(1);
const matrixPageSize = 20;
const matrixWrap = ref<HTMLElement>();

const filteredMatrixRows = computed(() =>
  onlyBreachedRows.value ? matrixRows.value.filter((r) => r.hasBreach) : matrixRows.value,
);
const matrixPageCount = computed(() => Math.max(1, Math.ceil(filteredMatrixRows.value.length / matrixPageSize)));
const pagedMatrixRows = computed(() =>
  filteredMatrixRows.value.slice((matrixPage.value - 1) * matrixPageSize, matrixPage.value * matrixPageSize),
);

function shortName(name: string): string {
  return name.replace("步进梁", "").replace("炉烟气", "");
}

function formatCell(val: number | undefined): string {
  return val === undefined || !Number.isFinite(val) ? "—" : formatValue(val);
}

function cellClass(col: MatrixColumn, iso: string, val: number | undefined): string {
  if (val === undefined || !isMetricBreached(col.metric, val)) return "";
  const status = sampleStatus(col.device, Date.parse(iso), { [col.metric.key]: val }, props.overview.alerts);
  return status === "critical" ? "breach-crit" : "breach";
}

watch(
  [mode, range, matrixColumns, matrixRetry],
  async ([activeMode, bounds, cols, attempt], [, , , prevAttempt], onCleanup) => {
    if (activeMode !== "matrix") return;
    if (!cols.length) {
      matrixRows.value = [];
      matrixBusy.value = false;
      matrixError.value = "";
      return;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    matrixBusy.value = true;
    matrixError.value = "";
    matrixPage.value = 1;
    const force = prevAttempt !== undefined && attempt !== prevAttempt;
    try {
      const results = await Promise.all(
        cols.map(async ({ device, metric }) => {
          const pts = await getHistory(device.code, bounds, controller.signal, force);
          return { code: device.code, metric, pts };
        }),
      );
      if (controller.signal.aborted) return;

      const timeMap = new Map<number, { iso: string; cells: Record<string, number | undefined>; hasBreach: boolean }>();
      for (const { code, metric, pts } of results) {
        for (const p of pts) {
          const ts = Date.parse(p.time);
          if (!Number.isFinite(ts)) continue;
          let entry = timeMap.get(ts);
          if (!entry) {
            entry = { iso: p.time, cells: {}, hasBreach: false };
            timeMap.set(ts, entry);
          }
          const v = p.values[metric.key];
          entry.cells[code] = v;
          if (isMetricBreached(metric, v)) entry.hasBreach = true;
        }
      }

      matrixRows.value = [...timeMap.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([ts, data]) => ({ ts, ...data }));
    } catch (cause) {
      if (!controller.signal.aborted) matrixError.value = errorMessage(cause);
    } finally {
      if (!controller.signal.aborted) matrixBusy.value = false;
    }
  },
  { immediate: true },
);

watch(deviceCode, () => {
  page.value = 1;
  if (deviceCode.value && selectedDevices.value.length) emit("focus", deviceCode.value);
}, { immediate: true });
watch(pageCount, count => { page.value = Math.min(page.value, count); });
watch(page, () => {
  if (grid.value) grid.value.scrollTop = 0;
});
watch(matrixPage, () => {
  if (matrixWrap.value) matrixWrap.value.scrollTop = 0;
});
</script>
