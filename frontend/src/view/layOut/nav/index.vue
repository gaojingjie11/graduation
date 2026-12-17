<template>
  <!-- Dedicated Independent Top Bar (hidden in /agent to avoid double topbars) -->
  <el-header v-if="!isAgentRoute" class="nav-header">
    <div class="nav-left">
      <button
        type="button"
        class="sidebar-toggle"
        :aria-label="collapsed ? '展开侧栏' : '折叠侧栏'"
        :aria-expanded="!collapsed"
        @click="emit('toggleSidebar')"
      >
        <el-icon :size="16" class="sidebar-toggle-icon" :class="{ 'is-collapsed': collapsed }" aria-hidden="true">
          <Fold />
        </el-icon>
      </button>

      <nav class="crumb-trail" aria-label="当前位置">
        <template v-if="crumbParent">
          <RouterLink v-if="crumbParent.to" :to="crumbParent.to" class="crumb-parent">
            {{ crumbParent.label }}
          </RouterLink>
          <span v-else class="crumb-parent static">{{ crumbParent.label }}</span>
          <span class="crumb-sep" aria-hidden="true">/</span>
        </template>
        <Transition name="crumb-glide" mode="out-in">
          <strong :key="crumbCurrent" class="crumb-current">{{ crumbCurrent }}</strong>
        </Transition>
      </nav>

      <div v-if="devices.length" ref="pulseRef" class="line-pulse" aria-label="产线设备工况速览">
        <div class="pulse-capsule" :class="{ 'is-open': showDevices }">
          <button
            type="button"
            class="pulse-seg"
            :class="{ 'is-active': showDevices && pulseTab === 'all' }"
            :aria-expanded="showDevices && pulseTab === 'all'"
            title="展开全部授权设备工况"
            @click="togglePulse('all')"
          >
            <span class="pulse-label">设备</span>
            <b class="pulse-num"><AnimatedNumber :value="devices.length" :duration="300" /></b>
            <el-icon class="pulse-chevron" :class="{ 'is-open': showDevices && pulseTab === 'all' }">
              <ArrowDown />
            </el-icon>
          </button>

          <template v-if="abnormalCount > 0">
            <span class="pulse-sep" aria-hidden="true" />
            <button
              type="button"
              class="pulse-seg is-abnormal"
              :class="{ 'is-active': showDevices && pulseTab === 'abnormal' }"
              :aria-expanded="showDevices && pulseTab === 'abnormal'"
              title="查看末次采样越限的设备"
              @click="togglePulse('abnormal')"
            >
              <span class="pulse-alert-dot" aria-hidden="true" />
              <span class="pulse-label">末次越限</span>
              <b class="pulse-num"><AnimatedNumber :value="abnormalCount" :duration="300" /></b>
              <el-icon class="pulse-chevron" :class="{ 'is-open': showDevices && pulseTab === 'abnormal' }">
                <ArrowDown />
              </el-icon>
            </button>
          </template>
        </div>

        <Transition name="pulse-pop">
          <section
            v-if="showDevices"
            class="pulse-popover glass-island"
            role="dialog"
            aria-label="产线设备实时工况"
          >
            <header class="popover-head">
              <div class="popover-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="pulseTab === 'all'"
                  @click="pulseTab = 'all'"
                >
                  全部 <span class="mono">{{ devices.length }}</span>
                </button>
                <button
                  v-if="abnormalCount > 0"
                  type="button"
                  role="tab"
                  :aria-selected="pulseTab === 'abnormal'"
                  @click="pulseTab = 'abnormal'"
                >
                  末次采样越限 <span class="mono">{{ abnormalCount }} 台</span>
                </button>
              </div>

              <RouterLink
                class="popover-more"
                :to="pulseTab === 'abnormal' && hasPermission(permission.alarms) ? '/alerts' : '/device'"
                @click="showDevices = false"
              >
                {{ pulseTab === "abnormal" ? "告警中心" : "设备总表" }}
                <el-icon><ArrowRight /></el-icon>
              </RouterLink>
            </header>

            <div v-if="devicesError" class="popover-state">
              <span>{{ devicesError }}</span>
              <el-button size="small" @click="emit('retryDevices')">重试</el-button>
            </div>
            <div v-else v-loading="devicesLoading" class="popover-list">
              <p v-if="!devicesLoading && !filteredPulseDevices.length" class="popover-empty">
                末次采样暂无越限设备
              </p>
              <div
                v-for="row in filteredPulseDevices"
                :key="row.code"
                class="popover-row"
              >
                <RouterLink
                  class="popover-row-main"
                  :to="`/device/${encodeURIComponent(row.code)}`"
                  @click="showDevices = false"
                >
                  <span class="drawer-dot" :class="row.status" aria-hidden="true" />
                  <span class="popover-station">
                    <strong>{{ row.name }}</strong>
                    <small class="mono">{{ row.code }} · {{ row.area }}</small>
                  </span>
                  <span class="drawer-reading mono" :class="row.status">{{ primaryReading(row) }}</span>
                </RouterLink>
                <button
                  type="button"
                  class="popover-locate"
                  title="在三维总览中定位"
                  @click="locateStation(row.code)"
                >
                  定位
                </button>
              </div>
            </div>
          </section>
        </Transition>
      </div>
    </div>

    <div class="nav-right">
      <button type="button" class="palette-trigger" aria-label="快速搜索定位" title="快速搜索与跳转 (⌘K)" @click="emit('openPalette')">
        <el-icon><Search /></el-icon>
        <kbd>⌘K</kbd>
      </button>

      <RouterLink v-if="hasPermission(pagePermission('/visualization'))" class="visualization-link" aria-label="大屏" to="/visualization">
        <el-icon><DataAnalysis /></el-icon>
        <span>大屏</span>
      </RouterLink>

      <div class="switch-slot">
        <ThemeSwitch />
      </div>

      <el-dropdown trigger="click" @command="handleAccountCommand">
        <button
          type="button"
          class="account-chip"
          :class="{ 'is-active': route.path === '/profile' }"
          aria-label="账号菜单"
        >
          <span class="account-avatar" aria-hidden="true">
            <img v-if="activeAvatarURL" :src="activeAvatarURL" alt="" />
            <span v-else>{{ accountName.slice(0, 1) }}</span>
          </span>
          <span class="account-name">{{ accountName }}</span>
          <el-icon class="account-caret"><ArrowDown /></el-icon>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="profile">个人中心</el-dropdown-item>
            <el-dropdown-item v-if="hasPermission(permission.manage)" command="system">
              系统管理
            </el-dropdown-item>
            <el-dropdown-item divided command="logout">退出登录</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </el-header>

  <el-main
    id="workspace"
    class="route-content"
    :class="{
      'spatial-workspace': spatialStage,
      'flush-workspace': flushWorkspace,
      'viewport-workspace': viewportWorkspace,
    }"
  >
    <RouterView v-slot="{ Component }">
      <Transition name="stage-glide" mode="out-in">
        <div :key="stageKey" class="route-stage">
          <component :is="Component" />
        </div>
      </Transition>
    </RouterView>
  </el-main>
</template>

<script setup lang="ts">
import { ArrowDown, ArrowRight, DataAnalysis, Fold, Search } from "@element-plus/icons-vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { activeAvatarURL, activeSession, getSession, hasPermission, loadProfileAvatar, logoutSession, pagePermission, permission } from "../../../api/thesis";
import type { Alert, Device } from "../../../api/thesis";
import ThemeSwitch from "../../../compoents/identity/ThemeSwitch.vue";
import AnimatedNumber from "../../../compoents/motion/AnimatedNumber.vue";
import { formatValue } from "../../thesis/format";

const props = defineProps<{ collapsed: boolean; devices: Device[]; alerts: Alert[]; devicesError: string; devicesLoading: boolean }>();
const emit = defineEmits<{ toggleSidebar: []; retryDevices: []; openPalette: [] }>();
const route = useRoute();
const router = useRouter();
const session = ref<Awaited<ReturnType<typeof getSession>>>();
const accountName = computed(() => activeSession.value?.name ?? session.value?.name ?? "账号");
const showDevices = ref(false);
const pulseTab = ref<"all" | "abnormal">("all");
const pulseRef = ref<HTMLElement>();

const abnormalCount = computed(() => props.devices.filter((device) => device.status !== "normal").length);
const filteredPulseDevices = computed(() =>
  pulseTab.value === "abnormal"
    ? props.devices.filter((device) => device.status !== "normal")
    : props.devices,
);

function togglePulse(tab: "all" | "abnormal") {
  if (showDevices.value && pulseTab.value === tab) {
    showDevices.value = false;
    return;
  }
  pulseTab.value = tab;
  showDevices.value = true;
}

function locateStation(code: string) {
  showDevices.value = false;
  void router.push({ path: "/homePage", query: { code } });
}

function handleOutsidePointer(event: PointerEvent) {
  if (!showDevices.value) return;
  if (pulseRef.value && !pulseRef.value.contains(event.target as Node)) {
    showDevices.value = false;
  }
}

function handleEscape(event: KeyboardEvent) {
  if (event.key === "Escape" && showDevices.value) {
    showDevices.value = false;
  }
}

watch(() => route.fullPath, () => {
  showDevices.value = false;
});
const isAgentRoute = computed(() => route.path === "/agent");
const spatialStage = computed(() => route.path === "/homePage");
const flushWorkspace = computed(() =>
  route.path === "/agent" || route.path === "/replay" || route.path === "/no-access",
);
const viewportWorkspace = computed(() =>
  ["/homePage", "/dataCenter", "/device", "/operations", "/audit-bench", "/system", "/no-access"].includes(route.path) || route.path.startsWith("/alerts"),
);

// Only force-remount active route if accessRevision mutates AFTER initial load
const revisionEpoch = ref(0);
watch(
  () => activeSession.value?.accessRevision,
  (next, prev) => {
    if (prev !== undefined && next !== undefined && next !== prev && route.path !== "/system") {
      revisionEpoch.value++;
    }
  },
);

const stageKey = computed(() => {
  if (route.path.startsWith("/alerts")) return `/alerts:${revisionEpoch.value}`;
  if (route.path.startsWith("/device/")) return `/device/${route.params.code}:${revisionEpoch.value}`;
  return `${route.path}:${revisionEpoch.value}`;
});

const crumbParent = computed<{ label: string; to?: string } | undefined>(() => {
  if (route.path.startsWith("/device/") && route.params.code) {
    return { label: "设备台账", to: "/device" };
  }
  if (["/device", "/dataCenter", "/replay"].includes(route.path)) {
    return { label: "生产监控" };
  }
  if (route.path.startsWith("/alerts") || route.path === "/operations") {
    return { label: "现场运维" };
  }
  if (["/security", "/audit-bench", "/system"].includes(route.path)) {
    return { label: "安全与治理" };
  }
  return undefined;
});

const crumbCurrent = computed(() => {
  if (route.path.startsWith("/device/") && typeof route.params.code === "string") {
    const found = props.devices.find((d) => d.code === route.params.code);
    return found ? found.name : route.params.code;
  }
  if (route.path.startsWith("/alerts")) {
    return "告警中心";
  }
  const labels: Record<string, string> = {
    "/homePage": "产线总览",
    "/replay": "时空回放",
    "/device": "设备台账",
    "/dataCenter": "数据趋势",
    "/operations": "运维协同",
    "/profile": "个人中心",
    "/system": "系统管理",
    "/security": "加密与凭证",
    "/audit-bench": "审计与性能",
    "/no-access": "访问受限",
    "/agent": "AI 分析",
  };
  return labels[route.path] ?? "工作台";
});

function primaryReading(device: Device): string {
  const m = device.metrics[0];
  return m && Number.isFinite(device.latest[m.key]) ? `${formatValue(device.latest[m.key])} ${m.unit}` : "—";
}

onMounted(async () => {
  document.addEventListener("pointerdown", handleOutsidePointer);
  window.addEventListener("keydown", handleEscape);
  try {
    session.value = await getSession();
    void loadProfileAvatar().catch(() => {});
  } catch { /* Session interceptor handles expiration. */ }
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", handleOutsidePointer);
  window.removeEventListener("keydown", handleEscape);
});

function handleAccountCommand(cmd: string) {
  if (cmd === "profile") {
    void router.push("/profile");
    return;
  }
  if (cmd === "system") {
    void router.push("/system");
    return;
  }
  if (cmd === "logout") {
    void logoutSession().catch(() => {}).finally(() => router.replace("/login"));
  }
}
</script>

<style scoped>
.nav-header {
  position: relative;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  gap: 12px;
  padding-inline: 14px 16px;
  --el-header-height: 54px;
  height: var(--el-header-height);
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.nav-header::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: var(--surface);
  pointer-events: none;
}

.nav-left,
.nav-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.nav-right {
  flex: 0 0 auto;
  gap: 6px;
}

.sidebar-toggle {
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}
.sidebar-toggle:hover {
  background: var(--surface);
  color: var(--ink);
}
.sidebar-toggle-icon {
  transition: transform var(--motion-panel) var(--ease-out);
}
.sidebar-toggle-icon.is-collapsed {
  transform: rotateY(180deg);
}
@media (prefers-reduced-motion: reduce) {
  .sidebar-toggle-icon { transition: none; }
}

.crumb-trail {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 13.5px;
}
.crumb-parent {
  color: var(--muted);
  font-weight: 500;
  white-space: nowrap;
}
.crumb-parent:hover:not(.static) {
  color: var(--accent);
}
.crumb-sep {
  color: var(--border-strong);
  font-size: 12px;
  user-select: none;
}
.crumb-current {
  color: var(--ink);
  font-weight: 660;
  letter-spacing: -0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
@media (prefers-reduced-motion: no-preference) {
  .nav-header { animation: workbench-top-enter 370ms var(--ease-spring); }
  .crumb-current { animation: workbench-top-enter 230ms var(--ease-spring); }
}
@keyframes workbench-top-enter {
  from { opacity: 0; transform: translateY(-8px); }
  to { opacity: 1; transform: translateY(0); }
}

/* Tactile Status Capsule & In-Place Anchored Popover */
.line-pulse {
  position: relative;
  display: inline-flex;
  align-items: center;
  margin-left: 8px;
}

.pulse-capsule {
  display: inline-flex;
  align-items: stretch;
  height: 31px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  background: var(--surface);
  box-shadow: var(--specular-card), 0 1px 2px rgba(20, 32, 46, 0.04);
  overflow: hidden;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}
.pulse-capsule:hover,
.pulse-capsule.is-open {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--border-strong));
  box-shadow: var(--specular-card), 0 3px 10px rgba(20, 32, 46, 0.07);
}

.pulse-seg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, color 150ms ease;
}
.pulse-seg:hover {
  background: var(--surface-raised);
  color: var(--ink);
}
.pulse-seg.is-active {
  background: var(--accent-soft);
  color: var(--accent);
}
.pulse-seg.is-abnormal.is-active {
  background: var(--danger-soft);
  color: var(--status-critical);
}

.pulse-label {
  font-size: 12.5px;
  font-weight: 560;
}
.pulse-num {
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
  color: var(--ink);
  letter-spacing: -0.02em;
}
.pulse-seg.is-active .pulse-num {
  color: var(--accent);
}
.pulse-seg.is-abnormal .pulse-num {
  color: var(--status-critical);
}

.pulse-alert-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  flex: none;
  background: var(--status-critical);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--status-critical) 20%, transparent);
}

.pulse-sep {
  width: 1px;
  margin-block: 6px;
  background: var(--border);
}

.pulse-chevron {
  font-size: 12px;
  opacity: 0.72;
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease;
}
.pulse-seg:hover .pulse-chevron {
  opacity: 1;
}
.pulse-chevron.is-open {
  transform: rotate(180deg);
  opacity: 1;
}

/* Anchored Frosted Glass Dropdown Panel */
.pulse-popover {
  position: absolute;
  top: calc(100% + 9px);
  left: 0;
  z-index: 45;
  width: min(388px, calc(100vw - 28px));
  padding: 10px 12px 11px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: rgba(250, 252, 255, 0.9);
  backdrop-filter: blur(28px) saturate(1.35);
  -webkit-backdrop-filter: blur(28px) saturate(1.35);
  box-shadow: var(--specular-top), var(--floating-shadow);
  transform-origin: top left;
}
:global(html.dark) .pulse-popover {
  background: rgba(23, 33, 46, 0.9);
  border-color: rgba(74, 98, 124, 0.78);
}

.pulse-pop-enter-active,
.pulse-pop-leave-active {
  transition:
    opacity 190ms ease,
    transform 230ms cubic-bezier(0.16, 1, 0.3, 1);
}
.pulse-pop-enter-from,
.pulse-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.97);
}

.popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 2px 8px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border);
}
.popover-tabs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.popover-tabs button {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 12.5px;
  font-weight: 560;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.popover-tabs button:hover {
  color: var(--ink);
  background: var(--inset);
}
.popover-tabs button[aria-selected="true"] {
  background: var(--surface);
  color: var(--ink);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(20, 32, 46, 0.06);
}
.popover-tabs button span {
  font-size: 12px;
  opacity: 0.85;
}

.popover-more {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 12px;
  font-weight: 580;
  color: var(--accent);
}
.popover-more:hover {
  color: var(--accent-hover);
}

.popover-state {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 4px;
  font-size: 12.5px;
  color: var(--status-critical);
}
.popover-empty {
  padding: 16px 4px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
}

.popover-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: min(440px, calc(100dvh - 120px));
  overflow-y: auto;
  scrollbar-width: thin;
}
.popover-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 4px;
  border-radius: 9px;
  transition: background-color 140ms ease;
}
.popover-row:hover {
  background: color-mix(in srgb, var(--surface) 85%, var(--accent-soft));
}

.popover-row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 6px 7px 8px;
}
.popover-station {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.popover-station strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.popover-station small {
  font-size: 12px;
  color: var(--muted);
}

.popover-locate {
  flex: none;
  height: 24px;
  padding: 0 7px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--muted);
  font-size: 12px;
  font-weight: 560;
  cursor: pointer;
  opacity: 0;
  transition: opacity 140ms ease, border-color 140ms ease, color 140ms ease;
}
.popover-row:hover .popover-locate,
.popover-locate:focus-visible {
  opacity: 1;
}
.popover-locate:hover {
  border-color: var(--accent);
  color: var(--accent);
}

/* Slimmed Right Controls */
.palette-trigger,
.visualization-link,
.account-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color var(--motion-fast), background-color var(--motion-fast), color var(--motion-fast);
}
.palette-trigger {
  color: var(--muted);
  padding-inline: 8px 6px;
}
.palette-trigger kbd {
  font-size: 12px;
  font-family: ui-monospace, monospace;
  color: var(--muted);
}
.palette-trigger:hover,
.visualization-link:hover,
.account-chip:hover {
  border-color: var(--border-strong);
  background: var(--surface-raised);
  color: var(--accent);
}
.account-chip.is-active {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border-strong));
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 630;
}
.account-chip.is-active .account-caret {
  color: var(--accent);
}
.visualization-link > .el-icon {
  color: var(--accent);
  font-size: 13.5px;
}

.switch-slot {
  display: inline-flex;
  align-items: center;
  margin-inline: 2px;
}

.account-name {
  max-width: 84px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.account-avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 21px;
  height: 21px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 13px;
  font-weight: 650;
}
.account-avatar img { width: 100%; height: 100%; object-fit: cover; }
.account-caret {
  font-size: 12px;
  color: var(--muted);
}

/* The route owns the working surface. */
.route-content {
  position: relative;
  width: 100%;
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: clamp(12px, 1.35vw, 20px);
  background: var(--canvas-bg);
  overflow-y: auto;
}
.route-content.spatial-workspace {
  padding: 0;
  overflow: hidden;
}
.route-content.viewport-workspace {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.route-content.viewport-workspace .route-stage {
  height: 100%;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
}
.route-content.flush-workspace {
  padding: 0;
  overflow: hidden;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.route-stage {
  min-width: 0;
}
.route-content.flush-workspace .route-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* Smooth Spatial Route & Breadcrumb Transitions */
@media (prefers-reduced-motion: no-preference) {
  .stage-glide-enter-active {
    transition: opacity 240ms ease, transform 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .stage-glide-leave-active {
    transition: opacity 110ms ease, transform 110ms ease;
  }
  .stage-glide-enter-from {
    opacity: 0;
    transform: translate3d(0, 9px, 0) scale(0.996);
  }
  .stage-glide-leave-to {
    opacity: 0;
    transform: translate3d(0, -4px, 0);
  }

  .crumb-glide-enter-active {
    transition: opacity 180ms ease, transform 210ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .crumb-glide-leave-active {
    transition: opacity 90ms ease;
  }
  .crumb-glide-enter-from {
    opacity: 0;
    transform: translate3d(0, 5px, 0);
  }
  .crumb-glide-leave-to {
    opacity: 0;
  }
}

/* Status Dots & Readings */
.drawer-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: var(--status-normal);
}
.drawer-dot.warning { background: var(--status-warning); }
.drawer-dot.critical { background: var(--status-critical); }
.drawer-reading {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  flex: none;
}
.drawer-reading.warning { color: var(--heat); font-weight: 660; }
.drawer-reading.critical { color: var(--status-critical); font-weight: 660; }

@media (max-width: 1040px) {
  .route-content.viewport-workspace { overflow-y: auto; }
  .route-content.viewport-workspace .route-stage { height: auto; min-height: 100%; }
}
@media (max-width: 760px) {
  .nav-header {
    border: 0;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
    box-shadow: none;
    padding-inline: 12px;
  }
  .route-content {
    border: 0;
    border-radius: 0;
    box-shadow: none;
    padding: 14px;
  }
  .line-pulse { display: none; }
}
@media (max-width: 520px) {
  .crumb-parent, .crumb-sep, .account-name, .palette-trigger kbd { display: none; }
  .nav-header { padding-inline: 8px; gap: 6px; }
  .nav-left { gap: 4px; }
}
@media (max-width: 375px) {
  .visualization-link span { display: none; }
  .visualization-link { width: 30px; padding-inline: 0; justify-content: center; }
}
</style>
