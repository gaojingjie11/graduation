<template>
  <header class="page-heading asset-heading">
    <div>
      <h1>设备管理</h1>
      <p>进入单机数字孪生档案，或调阅历史采样趋势。</p>
    </div>
    <div class="heading-right">
      <div class="view-toggle" role="group" aria-label="切换设备展示方式">
        <button type="button" :aria-pressed="displayMode === 'cards'" @click="displayMode = 'cards'">
          <el-icon><Grid /></el-icon>孪生卡片
        </button>
        <button type="button" :aria-pressed="displayMode === 'table'" @click="displayMode = 'table'">
          <el-icon><Tickets /></el-icon>资产列表
        </button>
      </div>
      <span v-if="!error && !busy" class="asset-count"><el-icon><Tickets /></el-icon>{{ devices.length }} 台授权设备</span>
    </div>
  </header>

  <section class="panel device-workspace" v-loading="busy">
    <header class="panel-head">
      <el-form class="device-filter" :model="draft" inline label-position="top" @submit.prevent="search">
        <el-form-item label="设备名称" for="device-keyword">
          <el-input id="device-keyword" v-model="draft.keyword" clearable placeholder="名称或设备 ID" :prefix-icon="Search" @input="search" @clear="search" />
        </el-form-item>
        <el-form-item label="所属工段">
          <el-select v-model="draft.area" aria-label="所属工段" placeholder="全部工段" clearable @change="search">
            <el-option v-for="area in deviceAreas" :key="area" :label="area" :value="area" />
          </el-select>
        </el-form-item>
        <el-form-item label="设备类型">
          <el-select v-model="draft.type" aria-label="设备类型" placeholder="全部类型" clearable @change="search">
            <el-option v-for="type in deviceTypes" :key="type" :label="type" :value="type" />
          </el-select>
        </el-form-item>
        <el-form-item label="运行状态">
          <el-select v-model="draft.status" aria-label="运行状态" placeholder="全部状态" clearable @change="search">
            <el-option v-for="(label, key) in statusText" :key="key" :label="label" :value="key" />
          </el-select>
        </el-form-item>
        <div class="filter-actions">
          <el-button type="primary" native-type="submit" :icon="Search">查询</el-button>
          <el-button @click="reset">重置</el-button>
        </div>
      </el-form>
    </header>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon class="error-box" />
    <el-button v-if="error" @click="load(true)">重新加载</el-button>
    <template v-else>
      <div class="table-caption"><span>设备档案</span><span class="muted" aria-live="polite">{{ filtered.length }} 条记录</span></div>

      <!-- Twin Card Grid View -->
      <div v-if="displayMode === 'cards'" class="asset-card-scroll">
        <el-empty v-if="!filtered.length" description="没有符合条件的设备" :image-size="76" />
        <div v-else class="asset-cards">
          <article
            v-for="(row, idx) in filtered"
            :key="row.code"
            class="asset-card stagger-in"
            :class="row.status"
            :style="{ '--stagger': idx }"
          >
            <div class="card-top">
              <RouterLink :to="`/device/${encodeURIComponent(row.code)}`" class="card-identity">
                <span class="asset-symbol"><el-icon><Monitor /></el-icon></span>
                <div>
                  <strong>{{ row.name }}</strong>
                  <small class="mono">{{ row.code }} · {{ row.area }}</small>
                </div>
              </RouterLink>
              <div class="card-tags">
                <el-tag v-if="row.status === 'normal' && alertCodes.has(row.code)" type="warning" size="small" effect="plain">曾越限</el-tag>
                <el-tag :type="statusType[row.status]" size="small">{{ statusText[row.status] }}</el-tag>
              </div>
            </div>

            <div class="card-metrics">
              <div v-for="metric in row.metrics" :key="metric.key" class="card-metric-row">
                <div class="cm-head">
                  <span>{{ metric.name }}</span>
                  <strong class="mono" :class="{ 'breach-reading': isMetricBreached(metric, row.latest[metric.key]) }">
                    {{ formatValue(row.latest[metric.key]) }} <small>{{ metric.unit }}</small>
                  </strong>
                </div>
                <div v-if="metric.threshold !== undefined" class="cm-bar-track">
                  <div
                    class="cm-bar-fill"
                    :class="{ breached: isMetricBreached(metric, row.latest[metric.key]) }"
                    :style="{ width: `${barPct(row.latest[metric.key], metric.threshold)}%` }"
                  />
                </div>
              </div>
            </div>

            <footer class="card-foot">
              <span class="mono muted">{{ formatDate(row.updatedAt) }}</span>
              <div class="card-links">
                <RouterLink class="section-link" :to="`/device/${encodeURIComponent(row.code)}`">孪生档案</RouterLink>
                <RouterLink class="section-link" :to="{ path: '/dataCenter', query: { code: row.code } }">历史数据</RouterLink>
              </div>
            </footer>
          </article>
        </div>
      </div>

      <!-- Data Table View -->
      <template v-else>
        <el-table class="device-table" height="100%" :data="visibleRows" row-key="code" empty-text="没有符合条件的设备">
          <el-table-column label="设备名称 / ID" min-width="200">
            <template #default="{ row }: { row: Device }">
              <RouterLink class="asset-identity" :to="`/device/${encodeURIComponent(row.code)}`">
                <span class="asset-symbol"><el-icon><Monitor /></el-icon></span>
                <span><strong>{{ row.name }}</strong><small class="mono">{{ row.code }}</small></span>
              </RouterLink>
            </template>
          </el-table-column>
          <el-table-column prop="type" label="设备类型" min-width="96" />
          <el-table-column prop="area" label="所属工段" min-width="96" />
          <el-table-column label="运行状态" width="132">
            <template #default="{ row }: { row: Device }">
              <div class="status-cell">
                <el-tag :type="statusType[row.status]">{{ statusText[row.status] }}</el-tag>
                <el-tag v-if="row.status === 'normal' && alertCodes.has(row.code)" type="warning" size="small" effect="plain">曾越限</el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="最新读数" min-width="184">
            <template #default="{ row }: { row: Device }">
              <div v-for="metric in row.metrics" :key="metric.key" class="reading">
                <span>{{ metric.name }}</span>
                <strong class="mono" :class="{ 'breach-reading': isMetricBreached(metric, row.latest[metric.key]) }">
                  {{ formatValue(row.latest[metric.key]) }} {{ metric.unit }}
                </strong>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="采样时间（UTC+8）" min-width="155">
            <template #default="{ row }: { row: Device }"><span class="mono">{{ formatDate(row.updatedAt) }}</span></template>
          </el-table-column>
          <el-table-column label="操作" width="160" fixed="right">
            <template #default="{ row }: { row: Device }">
              <div class="table-actions">
                <RouterLink class="section-link asset-action" :to="`/device/${encodeURIComponent(row.code)}`">孪生档案</RouterLink>
                <RouterLink class="section-link asset-action" :to="{ path: '/dataCenter', query: { code: row.code } }">
                  历史数据<el-icon><ArrowRight /></el-icon>
                </RouterLink>
              </div>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination v-if="filtered.length > pageSize" v-model:current-page="currentPage" :page-size="pageSize"
          :total="filtered.length" layout="prev, pager, next" class="device-pages" />
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight, Grid, Monitor, Search, Tickets } from "@element-plus/icons-vue";
import { computed, onMounted, reactive, ref } from "vue";
import { errorMessage, getAlerts, getDevices } from "../../api/thesis";
import type { Alert, Device, DeviceStatus } from "../../api/thesis";
import { formatDate, formatValue, statusText, statusType } from "../thesis/format";
import { isMetricBreached } from "../thesis/metrics";

const initialFilter = { keyword: "", area: "", type: "", status: "" as DeviceStatus | "" };
const draft = reactive({ ...initialFilter });
const active = ref({ ...initialFilter });
const displayMode = ref<"cards" | "table">("cards");
const devices = ref<Device[]>([]);
const alerts = ref<Alert[]>([]);
const currentPage = ref(1);
const pageSize = 10;
const busy = ref(false);
const error = ref("");

const alertCodes = computed(() => new Set(alerts.value.map((a) => a.deviceCode)));
const deviceAreas = computed(() => [...new Set(devices.value.map((device) => device.area))]);
const deviceTypes = computed(() => [...new Set(devices.value.map((device) => device.type))]);
const filtered = computed(() => {
  const { keyword, area, type, status } = active.value;
  return devices.value.filter((device) =>
    (!area || device.area === area) && (!type || device.type === type) && (!status || device.status === status) &&
    (device.name.toLowerCase().includes(keyword) || device.code.toLowerCase().includes(keyword)));
});
const visibleRows = computed(() => filtered.value.slice((currentPage.value - 1) * pageSize, currentPage.value * pageSize));

function barPct(value: number | undefined, threshold: number): number {
  if (value === undefined || threshold <= 0) return 0;
  return Math.max(8, Math.min(100, Math.round((value / (threshold * 1.15)) * 100)));
}

function search() {
  active.value = { ...draft, keyword: draft.keyword.trim().toLowerCase() };
  currentPage.value = 1;
}

function reset() {
  Object.assign(draft, initialFilter);
  search();
}

async function load(force = false) {
  busy.value = true;
  error.value = "";
  try {
    const [devList, alertList] = await Promise.all([
      getDevices(force),
      getAlerts(force).catch(() => [] as Alert[]),
    ]);
    devices.value = devList;
    alerts.value = alertList;
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    busy.value = false;
  }
}
onMounted(() => load());
</script>

<style scoped>
.page-heading { flex: none; margin-bottom: 16px; }
.asset-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.asset-heading h1 { margin: 0; font-size: clamp(23px, 2.2vw, 29px); line-height: 1.2; font-weight: 700; letter-spacing: -.035em; }
.asset-heading p { margin-top: 4px; font-size: 12px; }
.heading-right { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.view-toggle { display: inline-flex; gap: 3px; padding: 3px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); }
.view-toggle button {
  display: inline-flex; align-items: center; gap: 5px; min-height: 30px; padding: 4px 10px;
  border: 0; border-radius: 6px; background: transparent; color: var(--muted); font-size: 12px; font-weight: 600; cursor: pointer;
}
.view-toggle button[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); }
.asset-count { display: inline-flex; flex: none; align-items: center; gap: 7px; padding: 8px 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--muted); font-size: 12px; }
.asset-count .el-icon { color: var(--accent); }

.device-workspace { display: flex; flex-direction: column; flex: 1; min-height: 0; padding: 0 18px 14px; overflow: hidden; }
.device-workspace > .panel-head { flex: none; margin: 0 -18px; padding: 14px 18px; border-bottom: 1px solid var(--border); background: var(--surface-raised); }
.table-caption { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 0 10px; font-size: 13px; font-weight: 650; }
.table-caption .muted { font-size: 12px; font-weight: 500; }

.asset-card-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 2px; }
.asset-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 12px; }
.asset-card {
  display: flex; flex-direction: column; gap: 12px; padding: 14px 15px;
  border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
  transition: border-color .16s, box-shadow .16s, transform .16s;
}
.asset-card:hover { border-color: #9eb9e8; box-shadow: 0 8px 20px #1521320d; transform: translateY(-2px); }
.asset-card.critical { border-top: 3px solid var(--status-critical); }
.asset-card.warning { border-top: 3px solid var(--status-warning); }
.card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
.card-identity { display: flex; align-items: center; gap: 10px; min-width: 0; }
.card-identity strong { display: block; font-size: 13.5px; color: var(--ink); }
.card-identity small { display: block; margin-top: 2px; font-size: 11px; color: var(--muted); }
.card-identity:hover strong { color: var(--accent); }
.card-tags { display: flex; gap: 4px; flex: none; }
.card-metrics { display: grid; gap: 9px; padding: 10px 11px; border-radius: 9px; background: var(--surface-raised); }
.cm-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 12px; }
.cm-head span { color: var(--muted); }
.cm-head strong { color: var(--ink); font-size: 13.5px; }
.cm-head small { font-size: 10.5px; color: var(--muted); font-weight: 500; }
.cm-bar-track { height: 5px; margin-top: 5px; border-radius: 999px; background: #e0e8f3; overflow: hidden; }
.cm-bar-fill { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #2254b8, #5c8be6); }
.cm-bar-fill.breached { background: linear-gradient(90deg, #d95f24, #c83636); }
.card-foot { display: flex; justify-content: space-between; align-items: center; margin-top: auto; padding-top: 8px; border-top: 1px solid var(--border); font-size: 11.5px; }
.card-links { display: flex; gap: 12px; }

.device-table { flex: 1; min-height: 0; }
.device-table :deep(.el-table__cell) { padding-block: 11px; }
.device-filter { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 9px 14px; width: 100%; }
.device-filter .el-form-item { margin: 0; }
.device-filter :deep(.el-form-item__label) { margin-bottom: 5px; color: var(--muted); font-size: 12px; line-height: 18px; }
.device-filter .el-input { width: 170px; }
.device-filter .el-select { width: 120px; }
.filter-actions { display: flex; }
.asset-identity { display: flex; align-items: center; gap: 10px; min-height: 42px; }
.asset-symbol { display: grid; place-items: center; flex: 0 0 33px; height: 34px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-raised); color: var(--accent); font-size: 17px; }
.asset-identity strong { display: block; color: var(--ink); font-size: 13px; font-weight: 650; }
.asset-identity small { display: block; margin-top: 3px; color: var(--muted); font-size: 11px; }
.asset-identity:hover strong { color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
.status-cell, .table-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.asset-action { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; white-space: nowrap; }
.reading { display: flex; justify-content: space-between; gap: 6px; }
.reading + .reading { margin-top: 3px; }
.reading span { color: var(--muted); }
.breach-reading { color: var(--el-color-danger); }
.device-pages { display: flex; align-items: center; justify-content: flex-end; gap: 12px; padding-top: 10px; border-top: 1px solid var(--border); }
@media (max-width: 700px) {
  .asset-heading { align-items: flex-start; }
  .asset-count { font-size: 11px; padding: 7px 8px; }
  .asset-count .el-icon { display: none; }
  .device-workspace { padding-inline: 10px; }
  .device-workspace > .panel-head { margin-inline: -10px; padding: 10px; }
  .device-filter { gap: 8px; }
  .device-filter .el-form-item { flex: 1 1 calc(50% - 8px); min-width: 0; }
  .device-filter .el-input, .device-filter .el-select { width: 100%; }
  .filter-actions { margin-left: auto; }
}
</style>
