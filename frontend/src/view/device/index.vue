<template>
  <header class="page-heading asset-heading">
    <div><h1>设备管理</h1><p>从设备档案进入采样记录与运行趋势。</p></div>
    <span v-if="!error && !busy" class="asset-count"><el-icon><Tickets /></el-icon>{{ devices.length }} 台授权设备</span>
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
      <el-table class="device-table" height="100%" :data="visibleRows" row-key="code" empty-text="没有符合条件的设备">
        <el-table-column label="设备名称 / ID" min-width="200">
          <template #default="{ row }: { row: Device }">
            <RouterLink class="asset-identity" :to="{ path: '/dataCenter', query: { code: row.code } }">
              <span class="asset-symbol"><el-icon><Monitor /></el-icon></span>
              <span><strong>{{ row.name }}</strong><small class="mono">{{ row.code }}</small></span>
            </RouterLink>
          </template>
        </el-table-column>
        <el-table-column prop="type" label="设备类型" min-width="96" />
        <el-table-column prop="area" label="所属工段" min-width="96" />
        <el-table-column label="运行状态" width="92">
          <template #default="{ row }: { row: Device }"><el-tag :type="statusType[row.status]">{{ statusText[row.status] }}</el-tag></template>
        </el-table-column>
        <el-table-column label="最新读数" min-width="178">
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
        <el-table-column label="操作" width="92" fixed="right">
          <template #default="{ row }: { row: Device }">
            <RouterLink class="section-link asset-action" :to="{ path: '/dataCenter', query: { code: row.code } }">历史数据<el-icon><ArrowRight /></el-icon></RouterLink>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination v-if="filtered.length > pageSize" v-model:current-page="currentPage" :page-size="pageSize"
        :total="filtered.length" layout="prev, pager, next" class="device-pages" />
    </template>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight, Monitor, Search, Tickets } from "@element-plus/icons-vue";
import { computed, onMounted, reactive, ref } from "vue";
import { errorMessage, getDevices } from "../../api/thesis";
import type { Device, DeviceStatus, Metric } from "../../api/thesis";
import { formatDate, formatValue, statusText, statusType } from "../thesis/format";

const initialFilter = { keyword: "", area: "", type: "", status: "" as DeviceStatus | "" };
const draft = reactive({ ...initialFilter });
const active = ref({ ...initialFilter });
const devices = ref<Device[]>([]);
const currentPage = ref(1);
const pageSize = 10;
const busy = ref(false);
const error = ref("");

const deviceAreas = computed(() => [...new Set(devices.value.map((device) => device.area))]);
const deviceTypes = computed(() => [...new Set(devices.value.map((device) => device.type))]);
const filtered = computed(() => {
  const { keyword, area, type, status } = active.value;
  return devices.value.filter((device) =>
    (!area || device.area === area) && (!type || device.type === type) && (!status || device.status === status) &&
    (device.name.toLowerCase().includes(keyword) || device.code.toLowerCase().includes(keyword)));
});
const visibleRows = computed(() => filtered.value.slice((currentPage.value - 1) * pageSize, currentPage.value * pageSize));

function isMetricBreached(metric: Metric, value: number | undefined): boolean {
  if (metric.threshold === undefined || value === undefined) return false;
  const upperBound = metric.key === "temperature" || metric.key === "current";
  return upperBound ? value > metric.threshold : value < metric.threshold;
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
  try { devices.value = await getDevices(force); } catch (cause) { error.value = errorMessage(cause); }
  finally { busy.value = false; }
}
onMounted(() => load());
</script>

<style scoped>
.page-heading { flex: none; margin-bottom: 16px; }
.asset-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.asset-heading h1 { margin: 0; font-size: clamp(23px, 2.2vw, 29px); line-height: 1.2; font-weight: 700; letter-spacing: -.035em; }
.asset-heading p { margin-top: 4px; font-size: 12px; }
.asset-count { display: inline-flex; flex: none; align-items: center; gap: 7px; padding: 8px 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--muted); font-size: 12px; }
.asset-count .el-icon { color: var(--accent); }
.device-workspace { display: flex; flex-direction: column; flex: 1; min-height: 0; padding: 0 18px 12px; overflow: hidden; }
.device-workspace > .panel-head { flex: none; margin: 0 -18px; padding: 14px 18px; border-bottom: 1px solid var(--border); background: var(--surface-raised); }
.table-caption { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 0 10px; font-size: 13px; font-weight: 650; }
.table-caption .muted { font-size: 12px; font-weight: 500; }
.device-table { flex: 1; min-height: 0; }
.device-table :deep(.el-table__cell) { padding-block: 12px; }
.device-filter { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 9px 14px; width: 100%; }
.device-filter .el-form-item { margin: 0; }
.device-filter :deep(.el-form-item__label) { margin-bottom: 5px; color: var(--muted); font-size: 12px; line-height: 18px; }
.device-filter .el-input { width: 170px; }
.device-filter .el-select { width: 120px; }
.filter-actions { display: flex; }
.asset-identity { display: flex; align-items: center; gap: 10px; min-height: 42px; }
.asset-symbol { display: grid; place-items: center; flex: 0 0 33px; height: 36px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-raised); color: var(--accent); font-size: 17px; }
.asset-identity strong { display: block; color: var(--ink); font-size: 13px; font-weight: 650; }
.asset-identity small { display: block; margin-top: 3px; color: var(--muted); font-size: 11px; }
.asset-identity:hover strong { color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
.asset-action { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; white-space: nowrap; }
.reading { display: flex; justify-content: space-between; gap: 6px; }
.reading + .reading { margin-top: 3px; }
.reading span { color: var(--muted); }
.breach-reading { color: var(--el-color-danger); }
.device-pages { display: flex; align-items: center; justify-content: flex-end; gap: 12px; padding-top: 10px; border-top: 1px solid var(--border); }
@media (max-width: 700px) {
  .asset-heading { align-items: flex-start; }
  .asset-heading p { max-width: 24ch; }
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
