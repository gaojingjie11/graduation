<template>
  <el-container class="layout" :class="{ 'is-collapsed': effectiveCollapsed, 'is-agent-mode': isAgentRoute }">
    <Transition name="sidebar-scrim">
      <button
        v-if="narrow && !collapsed"
        class="sidebar-backdrop"
        type="button"
        aria-label="关闭导航菜单"
        @click="collapsed = true"
      />
    </Transition>
    <el-aside class="sidebar-pane" :inert="narrow && collapsed">
      <SideBar :devices="devices" :alerts="alerts" :collapsed="sidebarCompact" />
    </el-aside>
    <el-container direction="vertical" class="main-column">
      <NavBar
        :collapsed="effectiveCollapsed"
        :devices="devices"
        :alerts="alerts"
        :devices-error="devicesError"
        :devices-loading="devicesLoading"
        @toggle-sidebar="collapsed = !collapsed"
        @retry-devices="loadDevices(true)"
        @open-palette="paletteOpen = true"
      />
    </el-container>
    <CommandPalette v-model="paletteOpen" :devices="devices" :alerts="alerts" />
  </el-container>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import SideBar from "./side/index.vue";
import NavBar from "./nav/index.vue";
import CommandPalette from "../../compoents/CommandPalette.vue";
import { activeSession, errorMessage, getAlerts, getDevices, hasPermission, permission } from "../../api/thesis";
import type { Alert, Device } from "../../api/thesis";

const route = useRoute();
const viewport = window.matchMedia("(max-width: 760px)");
const narrow = ref(viewport.matches);
const collapsed = ref(narrow.value);
const isAgentRoute = computed(() => route.path === "/agent");
const effectiveCollapsed = computed(() => (narrow.value ? collapsed.value : collapsed.value || isAgentRoute.value));
const sidebarCompact = computed(() => !narrow.value && (collapsed.value || isAgentRoute.value));
const devices = ref<Device[]>([]);
const alerts = ref<Alert[]>([]);
const devicesError = ref("");
const devicesLoading = ref(false);
const paletteOpen = ref(false);

function syncViewport(event: MediaQueryListEvent) {
  narrow.value = event.matches;
  collapsed.value = event.matches;
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && narrow.value) {
    collapsed.value = true;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    paletteOpen.value = !paletteOpen.value;
  }
}

let loadVersion = 0;
async function loadDevices(force: boolean | "poll" = false) {
  const version = ++loadVersion;
  devicesLoading.value = true;
  devicesError.value = "";
  try {
    const [deviceList, alertList] = await Promise.all([
      hasPermission(permission.assets) ? getDevices(force) : [],
      hasPermission(permission.alarms) ? getAlerts(force).catch(() => [] as Alert[]) : [],
    ]);
    if (version !== loadVersion) return;
    devices.value = deviceList;
    alerts.value = alertList;
  } catch (cause) {
    if (version !== loadVersion) return;
    devices.value = [];
    alerts.value = [];
    devicesError.value = errorMessage(cause);
  } finally {
    if (version === loadVersion) devicesLoading.value = false;
  }
}

let samplingRefreshTimer: ReturnType<typeof setInterval> | undefined;
function refreshSampling() {
  if (!document.hidden && !devicesLoading.value) void loadDevices(true);
}

watch(() => route.fullPath, () => { if (narrow.value) collapsed.value = true; });
watch(() => activeSession.value?.accessRevision, () => { void loadDevices(true); });
onMounted(() => {
  viewport.addEventListener("change", syncViewport);
  window.addEventListener("keydown", handleGlobalKeydown);
  window.addEventListener("thesis-sampling-updated", refreshSampling);
  window.addEventListener("thesis-business-updated", refreshSampling);
  samplingRefreshTimer = setInterval(() => {
    if (!document.hidden && !devicesLoading.value) void loadDevices("poll");
  }, 30_000);
  void loadDevices();
});
onUnmounted(() => {
  viewport.removeEventListener("change", syncViewport);
  window.removeEventListener("keydown", handleGlobalKeydown);
  window.removeEventListener("thesis-sampling-updated", refreshSampling);
  window.removeEventListener("thesis-business-updated", refreshSampling);
  clearInterval(samplingRefreshTimer);
});
</script>

<style scoped>
.layout {
  --shell-pad: 0px;
  --shell-gap: 0px;
  --sidebar-width: 200px;
  height: 100dvh;
  min-height: 0;
  padding: var(--shell-pad);
  gap: var(--shell-gap);
  overflow: hidden;
  background: var(--shell-bg);
}
.layout.is-collapsed {
  --sidebar-width: 68px;
}
.layout.is-agent-mode {
  --sidebar-width: 64px;
}

.sidebar-pane {
  width: var(--sidebar-width);
  flex: none;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  border: 1px solid var(--shell-border);
  border-radius: var(--island-radius);
  background: var(--rail);
  backdrop-filter: blur(18px) saturate(1.18);
  -webkit-backdrop-filter: blur(18px) saturate(1.18);
  box-shadow: var(--specular-top), var(--island-shadow);
  color: var(--ink);
  transition: width var(--motion-panel) var(--ease-out);
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
}

.main-column {
  position: relative;
  min-width: 0;
  min-height: 0;
  flex: 1;
  height: 100%;
  gap: var(--shell-gap);
  overflow: hidden;
}

.sidebar-backdrop {
  position: fixed;
  z-index: 30;
  inset: 0;
  padding: 0;
  border: 0;
  background: rgba(14, 22, 34, 0.32);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  cursor: default;
}
.sidebar-scrim-enter-active,
.sidebar-scrim-leave-active {
  transition: opacity var(--motion-panel) var(--ease-out);
}
.sidebar-scrim-enter-from,
.sidebar-scrim-leave-to {
  opacity: 0;
}
.sidebar-scrim-leave-active {
  pointer-events: none;
}

@media (min-width: 761px) {
  .sidebar-pane {
    border: none;
    border-right: 1px solid var(--border);
    border-radius: 0;
    box-shadow: none;
    background: var(--surface);
  }
}
@media (max-width: 760px) {
  .layout {
    --shell-pad: 0px;
    --shell-gap: 0px;
  }
  .sidebar-pane {
    position: fixed;
    z-index: 35;
    top: 8px;
    left: 8px;
    bottom: 8px;
    width: 216px;
    height: auto;
    box-shadow: var(--specular-top), var(--floating-shadow);
    transition: transform var(--motion-panel) var(--ease-out), opacity var(--motion-fast) var(--ease-out),
      visibility 0s;
  }
  .layout.is-collapsed .sidebar-pane {
    transform: translateX(calc(-100% - 8px));
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition-delay: 0s, 0s, var(--motion-panel);
  }
}

@media (prefers-reduced-motion: reduce) {
  .layout .sidebar-pane,
  .sidebar-scrim-enter-active,
  .sidebar-scrim-leave-active { transition: none; }
}
</style>
