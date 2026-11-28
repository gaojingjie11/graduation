<template>
  <el-header class="nav-header">
    <div class="nav-left">
      <el-button class="sidebar-toggle" text :aria-label="collapsed ? '展开侧栏' : '折叠侧栏'" :aria-expanded="!collapsed" @click="emit('toggleSidebar')">
        <el-icon :size="18"><component :is="collapsed ? Expand : Fold" /></el-icon>
      </el-button>
      <span class="location-title">热轧一线</span>
    </div>

    <div class="nav-right">
      <ThemeSwitch />
      <button type="button" class="palette-trigger" aria-label="快速定位" @click="emit('openPalette')">
        <el-icon><Search /></el-icon>
        <kbd>⌘K</kbd>
      </button>
      <RouterLink class="visualization-link" to="/visualization">
        <el-icon><DataAnalysis /></el-icon>
        <span>大屏</span>
      </RouterLink>
      <el-button class="devices-button" text :icon="Monitor" aria-label="设备状态" @click="showDevices = true">
        <span v-if="abnormalCount" class="abnormal-pill" :aria-label="`${abnormalCount} 台异常`">{{ abnormalCount }}</span>
      </el-button>
      <el-dropdown trigger="click" @command="logout">
        <el-button text class="account-button" aria-label="账号菜单">
          <el-avatar :size="26"><el-icon><User /></el-icon></el-avatar>
          <span class="account-name">{{ session?.name ?? "账号" }}</span>
        </el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-if="session" disabled>已授权 {{ devices.length }} 台设备</el-dropdown-item>
            <el-dropdown-item command="logout">退出</el-dropdown-item>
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

  <el-drawer v-model="showDevices" title="设备状态" size="min(560px, 100vw)">
    <el-alert v-if="devicesError" :title="devicesError" type="error" :closable="false" show-icon />
    <el-button v-if="devicesError" @click="emit('retryDevices')">重试</el-button>
    <el-table v-else v-loading="devicesLoading" :data="devices" row-key="code" empty-text="暂无设备">
      <el-table-column label="设备" min-width="150">
        <template #default="{ row }: { row: Device }">
          <strong>{{ row.name }}</strong>
          <div class="muted mono">{{ row.code }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="84">
        <template #default="{ row }: { row: Device }">
          <span class="drawer-state" :class="row.status"><i />{{ statusText[row.status] }}</span>
        </template>
      </el-table-column>
      <el-table-column label="读数" min-width="105">
        <template #default="{ row }: { row: Device }">
          <span class="mono">{{ primaryReading(row) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="" width="110" align="right">
        <template #default="{ row }: { row: Device }">
          <div class="drawer-actions">
            <RouterLink class="section-link" :to="`/device/${row.code}`" @click="showDevices = false">详情</RouterLink>
            <RouterLink class="section-link" :to="{ path: '/dataCenter', query: { code: row.code } }" @click="showDevices = false">趋势</RouterLink>
          </div>
        </template>
      </el-table-column>
    </el-table>
  </el-drawer>
</template>

<script setup lang="ts">
import { DataAnalysis, Expand, Fold, Monitor, Search, User } from "@element-plus/icons-vue";
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { clearToken, getSession } from "../../../api/thesis";
import type { Alert, Device } from "../../../api/thesis";
import ThemeSwitch from "../../../compoents/identity/ThemeSwitch.vue";
import { formatValue, statusText } from "../../thesis/format";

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
.nav-header {
  position: relative;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  gap: 12px;
  padding-inline: clamp(16px, 2.2vw, 28px);
  --el-header-height: 58px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--page) 92%, transparent);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.nav-left, .nav-right { display: flex; align-items: center; gap: 10px; min-width: 0; }
.nav-right { flex: 0 0 auto; gap: 8px; }
.nav-header :deep(.el-button.is-text) { padding: 7px; min-height: 32px; border-radius: 8px; color: var(--muted); }
.nav-header :deep(.el-button.is-text:hover) { background: var(--inset); color: var(--ink); }
.sidebar-toggle { width: 32px; }
.location-title { font-size: 13.5px; font-weight: 600; color: var(--ink); letter-spacing: -0.01em; }

.palette-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
  transition: border-color .16s, color .16s;
}
.palette-trigger:hover { border-color: var(--border-strong); color: var(--accent); }
.palette-trigger kbd {
  padding: 1px 5px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-raised);
  font-size: 10px;
  font-family: ui-monospace, monospace;
  color: var(--muted);
}

.visualization-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 11px;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--ink);
  background: var(--surface);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  transition: border-color .16s, color .16s, background-color .16s;
}
.visualization-link > .el-icon { color: var(--accent); font-size: 14px; }
.visualization-link:hover { border-color: var(--border-strong); background: var(--accent-soft); color: var(--accent); }

.account-button :deep(span) { gap: 7px; }
.account-button .el-avatar { --el-avatar-bg-color: var(--accent-soft); color: var(--accent); }
.account-name { max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); font-size: 12.5px; font-weight: 500; }
.abnormal-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  margin-left: 3px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--heat-soft);
  color: var(--heat);
  font-size: 10px;
  font-weight: 650;
}
.drawer-state { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink); }
.drawer-state i { width: 6px; height: 6px; border-radius: 50%; background: var(--status-normal); }
.drawer-state.warning i { background: var(--status-warning); }
.drawer-state.critical i { background: var(--status-critical); }
.drawer-actions { display: flex; justify-content: flex-end; gap: 12px; }

.route-content { width: 100%; flex: 1; min-width: 0; min-height: 0; max-width: 1680px; padding: clamp(18px, 2.2vw, 28px); margin-inline: auto; overflow-y: auto; }
.route-content.viewport-workspace { display: flex; flex-direction: column; overflow: hidden; }
.route-content.viewport-workspace .route-stage { height: 100%; min-height: 0; flex: 1; display: flex; flex-direction: column; }
.route-content.agent-workspace, .route-content.theater-workspace { max-width: none; padding: 0; overflow: hidden; flex: 1; min-height: 0; display: flex; flex-direction: column; }
.route-stage { min-width: 0; animation: route-enter .2s var(--ease-out); }
.route-content.agent-workspace .route-stage, .route-content.theater-workspace .route-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; animation: none; }

@media (max-width: 1040px) {
  .route-content.viewport-workspace { overflow-y: auto; }
  .route-content.viewport-workspace .route-stage { height: auto; min-height: 100%; }
}
@media (max-width: 760px) {
  .nav-header { --el-header-height: 54px; padding-inline: 12px; }
  .route-content { padding: 14px; }
}
@media (max-width: 560px) {
  .account-name, .palette-trigger kbd { display: none; }
}
@media (max-width: 410px) {
  .nav-header { padding-inline: 8px; gap: 5px; }
  .nav-left, .nav-right { gap: 4px; }
  .location-title { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .visualization-link { padding-inline: 7px; }
  .visualization-link span { display: none; }
}
</style>
