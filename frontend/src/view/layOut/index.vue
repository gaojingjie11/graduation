<template>
  <el-container class="layout" :class="{ 'is-collapsed': collapsed }">
    <button v-if="narrow && !collapsed" class="sidebar-backdrop" type="button" aria-label="关闭导航菜单" @click="collapsed = true" />
    <el-aside class="sidebar-pane">
      <SideBar :devices="devices" :collapsed="collapsed && !narrow" />
    </el-aside>
    <el-container direction="vertical" class="main-pane">
      <NavBar
        :collapsed="collapsed"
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
import { onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import SideBar from "./side/index.vue";
import NavBar from "./nav/index.vue";
import CommandPalette from "../../compoents/CommandPalette.vue";
import { errorMessage, getAlerts, getDevices } from "../../api/thesis";
import type { Alert, Device } from "../../api/thesis";

const route = useRoute();
const viewport = window.matchMedia("(max-width: 760px)");
const narrow = ref(viewport.matches);
const collapsed = ref(narrow.value);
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

async function loadDevices(force = false) {
  devicesLoading.value = true;
  devicesError.value = "";
  try {
    const [deviceList, alertList] = await Promise.all([
      getDevices(force),
      getAlerts(force).catch(() => [] as Alert[]),
    ]);
    devices.value = deviceList;
    alerts.value = alertList;
  } catch (cause) {
    devicesError.value = errorMessage(cause);
  } finally {
    devicesLoading.value = false;
  }
}

watch(() => route.fullPath, () => { if (narrow.value) collapsed.value = true; });
onMounted(() => {
  viewport.addEventListener("change", syncViewport);
  window.addEventListener("keydown", handleGlobalKeydown);
  void loadDevices();
});
onUnmounted(() => {
  viewport.removeEventListener("change", syncViewport);
  window.removeEventListener("keydown", handleGlobalKeydown);
});
</script>

<style scoped>
.layout { --sidebar-width: 220px; height: 100dvh; min-height: 0; overflow: hidden; background: var(--page); }
.layout.is-collapsed { --sidebar-width: 72px; }
.sidebar-pane { width: var(--sidebar-width); position: sticky; top: 0; flex: none; height: 100dvh; overflow-y: auto; overflow-x: hidden; border-right: 1px solid var(--border); background: var(--rail); color: var(--ink); transition: width .22s cubic-bezier(.2,.8,.2,1); scrollbar-width: thin; scrollbar-color: #c7cfde transparent; }
.main-pane { min-width: 0; min-height: 0; height: 100%; overflow: hidden; }
.sidebar-backdrop { position: fixed; z-index: 30; inset: 56px 0 0; padding: 0; border: 0; background: #15213238; cursor: default; animation: backdrop-reveal .18s ease-out; }
@keyframes backdrop-reveal { from { opacity: 0; } to { opacity: 1; } }
@media (max-width: 760px) {
  .sidebar-pane { position: fixed; z-index: 35; top: 56px; bottom: 0; height: auto; box-shadow: 8px 0 28px #15213218; }
  .layout.is-collapsed .sidebar-pane { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .sidebar-pane { transition: none; }
  .sidebar-backdrop { animation: none; }
}
</style>
