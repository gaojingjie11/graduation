<template>
  <el-header class="nav-header" :class="{ 'is-theater': theaterWorkspace }">
    <div class="nav-left">
      <el-button class="sidebar-toggle" text :aria-label="collapsed ? '展开侧栏' : '折叠侧栏'" :aria-expanded="!collapsed" @click="emit('toggleSidebar')">
        <el-icon :size="19"><component :is="collapsed ? Expand : Fold" /></el-icon>
      </el-button>
      <div class="location-path" aria-label="钢铁制造，热轧一线">
        <span class="location-domain">钢铁制造</span>
        <span class="location-separator" aria-hidden="true">/</span>
        <strong>热轧一线</strong>
      </div>
    </div>
    <div class="nav-right">
      <button type="button" class="palette-trigger" aria-label="打开全局快速定位面板" @click="emit('openPalette')">
        <el-icon><Search /></el-icon>
        <span class="palette-label">快速定位</span>
        <kbd>⌘K</kbd>
      </button>
      <RouterLink class="visualization-link" to="/visualization">
        <el-icon><DataAnalysis /></el-icon><span>可视化大屏</span><el-icon class="launch-icon"><TopRight /></el-icon>
      </RouterLink>
      <el-button class="devices-button" text :icon="Monitor" aria-label="查看设备状态" @click="showDevices = true">
        <span class="device-button-label">设备状态</span>
        <span v-if="abnormalCount" class="abnormal-pill" :aria-label="`${abnormalCount} 台异常`">{{ abnormalCount }}</span>
      </el-button>
      <span class="header-divider" aria-hidden="true" />
      <el-dropdown trigger="click" @command="logout">
        <el-button text class="account-button" aria-label="账号菜单">
          <el-avatar :size="28"><el-icon><User /></el-icon></el-avatar>
          <span class="account-name">{{ session?.name ?? "账号" }}</span>
          <el-icon class="account-chevron"><ArrowDown /></el-icon>
        </el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-if="session" disabled>
              授权设备 · {{ devices.length }} 台
            </el-dropdown-item>
            <el-dropdown-item command="logout">退出登录</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </el-header>

  <el-main
    id="workspace"
    class="route-content"
    :class="{
      'agent-workspace': route.path === '/agent',
      'theater-workspace': theaterWorkspace,
      'viewport-workspace': viewportWorkspace,
    }"
  >
    <RouterView v-slot="{ Component }">
      <div :key="stageKey" class="route-stage">
        <component :is="Component" />
      </div>
    </RouterView>
  </el-main>

  <el-drawer v-model="showDevices" title="设备运行状态" size="min(620px, 100vw)">
    <el-alert v-if="devicesError" :title="devicesError" type="error" :closable="false" show-icon />
    <el-button v-if="devicesError" @click="emit('retryDevices')">重新加载</el-button>
    <el-table v-else v-loading="devicesLoading" :data="devices" row-key="code" empty-text="当前账号暂无授权设备">
      <el-table-column label="设备" min-width="146">
        <template #default="{ row }: { row: Device }">
          <strong>{{ row.name }}</strong>
          <div class="muted mono">{{ row.code }} · {{ row.area }}</div>
        </template>
      </el-table-column>
      <el-table-column label="运行状态" width="88">
        <template #default="{ row }: { row: Device }"><el-tag :type="statusType[row.status]">{{ statusText[row.status] }}</el-tag></template>
      </el-table-column>
      <el-table-column label="末次主指标" min-width="110">
        <template #default="{ row }: { row: Device }">
          <span class="mono">{{ primaryReading(row) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="直达" width="160">
        <template #default="{ row }: { row: Device }">
          <div class="drawer-actions">
            <RouterLink class="section-link" :to="`/device/${row.code}`" @click="showDevices = false">孪生档案</RouterLink>
            <RouterLink class="section-link" :to="{ path: '/dataCenter', query: { code: row.code } }" @click="showDevices = false">历史数据</RouterLink>
          </div>
        </template>
      </el-table-column>
    </el-table>
  </el-drawer>
</template>

<script setup lang="ts">
import { ArrowDown, DataAnalysis, Expand, Fold, Monitor, Search, TopRight, User } from "@element-plus/icons-vue";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { clearToken, getSession } from "../../../api/thesis";
import type { Alert, Device } from "../../../api/thesis";
import { formatValue, statusText, statusType } from "../../thesis/format";

const props = defineProps<{ collapsed: boolean; devices: Device[]; alerts: Alert[]; devicesError: string; devicesLoading: boolean }>();
const emit = defineEmits<{ toggleSidebar: []; retryDevices: []; openPalette: [] }>();
const route = useRoute();
const router = useRouter();
const session = ref<Awaited<ReturnType<typeof getSession>>>();
const showDevices = ref(false);
const abnormalCount = computed(() => props.devices.filter((device) => device.status !== "normal").length);
const theaterWorkspace = computed(() => route.path === "/replay");
const stageKey = computed(() => {
  if (route.path.startsWith("/alerts")) return "/alerts";
  if (route.path.startsWith("/device/")) return `/device/${route.params.code}`;
  return route.path;
});
const viewportWorkspace = computed(() => ["/homePage", "/dataCenter", "/device"].includes(route.path) || route.path.startsWith("/alerts"));

function primaryReading(device: Device): string {
  const m = device.metrics[0];
  return m ? `${formatValue(device.latest[m.key])} ${m.unit}` : "—";
}

onMounted(async () => {
  try { session.value = await getSession(); } catch { /* The session interceptor handles expiration. */ }
});

function logout() {
  clearToken();
  void router.replace("/login");
}
</script>

<style scoped>
.nav-header { position: relative; z-index: 10; display: flex; align-items: center; justify-content: space-between; flex: none; gap: 12px; padding-inline: clamp(12px, 2vw, 26px); --el-header-height: 60px; border-bottom: 1px solid var(--border); background: #ffffffde; backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); }
.nav-header.is-theater { background: #101929f0; border-bottom-color: #243652; color: #eef4fc; }
.nav-header.is-theater .location-domain { color: #8da2be; }
.nav-header.is-theater .location-path strong { color: #eef4fc; }
.nav-header.is-theater :deep(.el-button.is-text) { color: #a7bad3; }
.nav-header.is-theater :deep(.el-button.is-text:hover) { background: #1d2d47; color: #ffffff; }
.nav-header.is-theater .account-name { color: #eef4fc; }
.nav-header.is-theater .palette-trigger { background: #17253b; border-color: #2c4162; color: #b4c7e2; }
.nav-header.is-theater .palette-trigger:hover { border-color: #5b89d9; color: #fff; }
.nav-header.is-theater .palette-trigger kbd { background: #101b2c; border-color: #2e4260; color: #9db2ce; }
.nav-header.is-theater .visualization-link { background: #17253b; border-color: #2c4162; color: #eef4fc; }
.nav-header.is-theater .visualization-link > .el-icon { color: #7aa7ff; }
.nav-header.is-theater .visualization-link:hover { background: #213453; border-color: #5b89d9; }
.nav-header.is-theater .header-divider { background: #263954; }
.nav-left, .nav-right { display: flex; align-items: center; gap: 12px; min-width: 0; }
.nav-right { flex: 0 0 auto; gap: 9px; }
.nav-header :deep(.el-button.is-text) { padding: 8px; min-height: 34px; border-radius: 8px; color: var(--muted); }
.nav-header :deep(.el-button.is-text:hover) { background: #e8eef7; color: var(--ink); }
.nav-header :deep(.el-button:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.sidebar-toggle { width: 32px; }
.location-path { display: flex; align-items: center; gap: 10px; white-space: nowrap; font-size: 12px; color: var(--muted); }
.location-path strong { color: var(--ink); font-size: 12px; font-weight: 600; }
.location-separator { color: #b5bfce; font-size: 14px; }
.palette-trigger { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 6px 10px; border: 1px solid #d4ddeb; border-radius: 8px; background: #f7f9fc; color: var(--muted); font-size: 12px; cursor: pointer; transition: border-color .16s, color .16s, background-color .16s; }
.palette-trigger:hover { border-color: #9bb5e4; background: #fff; color: var(--accent); }
.palette-trigger kbd { padding: 1px 5px; border: 1px solid #d4ddeb; border-radius: 4px; background: #fff; font-size: 10px; font-family: ui-monospace, monospace; color: var(--muted); }
.visualization-link { display: inline-flex; align-items: center; gap: 7px; min-height: 34px; padding: 7px 11px; border: 1px solid #d4dcea; border-radius: 8px; color: var(--ink); background: #fff; font-size: 12px; font-weight: 600; white-space: nowrap; box-shadow: 0 1px 2px #15213206; transition: background-color .18s ease, border-color .18s ease, color .18s ease; }
.visualization-link > .el-icon { color: var(--accent); font-size: 15px; }
.visualization-link .launch-icon { font-size: 12px; color: var(--muted); }
.visualization-link:hover { border-color: #9cb6e8; background: var(--accent-soft); color: var(--accent); }
.visualization-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.devices-button { margin-left: 0; font-size: 12px; }
.header-divider { width: 1px; height: 22px; background: var(--border); }
.account-button :deep(span) { gap: 8px; }
.account-button .el-avatar { --el-avatar-bg-color: #e4ebf7; color: #2254b8; border: 1px solid #d4e0f2; }
.account-name { max-width: 105px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); font-size: 12px; }
.account-chevron { font-size: 11px; color: var(--muted); }
.abnormal-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 17px; height: 17px; margin-left: 5px; padding: 0 4px; border-radius: 5px; background: #fdeee6; color: #b94c19; font-size: 10px; font-weight: 650; font-variant-numeric: tabular-nums; }
.drawer-actions { display: flex; gap: 12px; }
.route-content { width: 100%; flex: 1; min-width: 0; min-height: 0; max-width: 1800px; padding: clamp(12px, 1.8vw, 26px); margin-inline: auto; overflow-y: auto; }
.route-content.viewport-workspace { display: flex; flex-direction: column; overflow: hidden; }
.route-content.viewport-workspace .route-stage { height: 100%; min-height: 0; flex: 1; display: flex; flex-direction: column; }
.route-content.agent-workspace, .route-content.theater-workspace { max-width: none; padding: 0; overflow: hidden; flex: 1; min-height: 0; display: flex; flex-direction: column; }
.route-content.theater-workspace { background: var(--board-bg); }
.route-stage { min-width: 0; animation: route-enter .22s var(--ease-out); }
.route-content.agent-workspace .route-stage, .route-content.theater-workspace .route-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; animation: none; }
@media (max-width: 1120px) {
  .palette-label, .palette-trigger kbd { display: none; }
}
@media (max-width: 1040px) {
  .nav-left, .nav-right { gap: 7px; }
  .device-button-label { display: none; }
  .route-content.viewport-workspace { overflow-y: auto; }
  .route-content.viewport-workspace .route-stage { height: auto; min-height: 100%; }
}
@media (max-width: 760px) {
  .nav-header { --el-header-height: 56px; padding-inline: 10px; gap: 8px; }
  .route-content { padding: 12px; }
}
@media (max-width: 560px) {
  .location-domain, .location-separator, .account-name, .account-chevron, .header-divider, .launch-icon { display: none; }
  .nav-left, .nav-right { gap: 4px; }
  .visualization-link { padding: 7px 9px; font-size: 11px; gap: 5px; }
  .nav-header :deep(.el-button.is-text) { padding-inline: 5px; }
  .abnormal-pill { margin-left: 3px; }
}
@media (max-width: 360px) { .location-path { display: none; } }
@media (prefers-reduced-motion: reduce) {
  .route-stage { animation: none; }
  .visualization-link, .palette-trigger { transition: none; }
}
</style>
