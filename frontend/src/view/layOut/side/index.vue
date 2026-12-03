<template>
  <aside class="side" :class="{ 'side-compact': collapsed }" aria-label="平台导航">
    <RouterLink class="side-brand" to="/homePage" aria-label="热轧智维首页" :title="collapsed ? '热轧智维' : undefined">
      <ProductMark class="brand-mark" />
      <div v-if="!collapsed" class="brand-copy">
        <strong class="brand-name">热轧智维</strong>
      </div>
    </RouterLink>

    <nav class="side-navigation" aria-label="核心工作区">
      <div class="primary-track" :style="{ '--active-index': activePrimaryIndex }">
        <span
          class="active-pill"
          :class="{ visible: activePrimaryIndex >= 0 }"
          aria-hidden="true"
        />
        <RouterLink
          v-for="item in visibleItems"
          :key="item.to"
          :to="item.to"
          class="nav-item"
          :class="{ 'is-active': activePath === item.to }"
          :title="collapsed ? item.label : undefined"
        >
          <el-icon class="nav-icon"><component :is="item.icon" /></el-icon>
          <span v-if="!collapsed" class="nav-label">{{ item.label }}</span>
          <span
            v-if="item.to === '/alerts' && abnormalCount > 0"
            class="alert-dot"
            :aria-label="`${abnormalCount} 台异常`"
          />
        </RouterLink>
      </div>

      <div v-if="hasPermission(permission.analysis)" class="agent-divider" role="separator" aria-hidden="true" />

      <RouterLink
        v-if="hasPermission(permission.analysis)"
        to="/agent"
        class="nav-item agent-item"
        :class="{ 'is-active': activePath === '/agent' }"
        :title="collapsed ? 'AI 分析' : undefined"
      >
        <el-icon class="nav-icon"><Cpu /></el-icon>
        <span v-if="!collapsed" class="nav-label">AI 分析</span>
      </RouterLink>
    </nav>

    <div v-if="hasPermission(permission.assets)" class="side-footer" :title="collapsed ? `热轧一线 · ${devices.length} 台授权设备` : undefined">
      <span class="status-dot" :class="{ warning: abnormalCount > 0 }" aria-hidden="true" />
      <template v-if="!collapsed">
        <span class="footer-label">热轧一线</span>
        <span class="footer-count mono">{{ devices.length }}</span>
      </template>
      <span v-else class="footer-count mono">{{ devices.length }}</span>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { Bell, Cpu, DataLine, House, Lock, Setting, Tickets, VideoPlay } from "@element-plus/icons-vue";
import { computed } from "vue";
import { useRoute } from "vue-router";
import type { Alert, Device } from "../../../api/thesis";
import { hasPermission, pagePermission, permission } from "../../../api/thesis";
import ProductMark from "../../../compoents/identity/ProductMark.vue";

const props = defineProps<{ devices: Device[]; alerts?: Alert[]; collapsed: boolean }>();
const route = useRoute();

const primaryItems = [
  { to: "/homePage", label: "总览", icon: House },
  { to: "/replay", label: "回放", icon: VideoPlay },
  { to: "/device", label: "设备", icon: Tickets },
  { to: "/dataCenter", label: "数据", icon: DataLine },
  { to: "/alerts", label: "告警", icon: Bell },
  { to: "/security", label: "加密与凭证", icon: Lock },
  { to: "/audit-bench", label: "审计与性能", icon: DataLine },
  { to: "/system", label: "系统管理", icon: Setting },
] as const;
const visibleItems = computed(() => primaryItems.filter(item => hasPermission(pagePermission(item.to))));

const activePath = computed(() => {
  if (route.path.startsWith("/alerts")) return "/alerts";
  if (route.path.startsWith("/device")) return "/device";
  return route.path;
});

const activePrimaryIndex = computed(() =>
  visibleItems.value.findIndex((item) => item.to === activePath.value),
);

const abnormalCount = computed(
  () => props.devices.filter((device) => device.status !== "normal").length,
);
</script>

<style scoped>
.side {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 420px;
  padding: 10px;
  user-select: none;
}

.side-brand {
  display: flex;
  align-items: center;
  flex: none;
  gap: 10px;
  height: 46px;
  padding: 0 8px;
  border-radius: 11px;
  color: var(--ink);
  white-space: nowrap;
  transition: background-color var(--motion-fast);
}
.side-brand:hover {
  background: color-mix(in srgb, var(--surface) 65%, transparent);
}
.brand-mark {
  flex: none;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  box-shadow: 0 3px 10px rgba(46, 80, 110, 0.18);
  transition: transform 220ms var(--ease-spring);
}
.side-brand:hover .brand-mark {
  transform: scale(1.05);
}
.brand-copy {
  min-width: 0;
  overflow: hidden;
}
.brand-name {
  display: block;
  font-size: 14.5px;
  font-weight: 680;
  letter-spacing: -0.025em;
  color: var(--ink);
}

.side-navigation {
  display: flex;
  flex-direction: column;
  margin-top: 12px;
}

.primary-track {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* Gliding Specular Active Pill */
.active-pill {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 40px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: var(--specular-card), 0 2px 7px rgba(22, 34, 48, 0.06);
  opacity: 0;
  pointer-events: none;
  transform: translate3d(0, calc(max(0, var(--active-index)) * 44px), 0);
  transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
}
.active-pill.visible {
  opacity: 1;
}

.nav-item {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 11px;
  height: 40px;
  padding: 0 11px;
  border-radius: 10px;
  color: var(--el-text-color-regular);
  font-size: 13.5px;
  font-weight: 520;
  white-space: nowrap;
  transition: color var(--motion-fast), background-color var(--motion-fast), transform var(--motion-fast);
}
.nav-item:hover:not(.is-active) {
  color: var(--ink);
  background: var(--rail-raised);
}
.nav-item.is-active {
  color: var(--accent);
  font-weight: 640;
}
.nav-icon {
  flex: none;
  width: 18px;
  font-size: 16px;
  transition: transform 200ms var(--ease-spring);
}
.nav-item:hover .nav-icon {
  transform: scale(1.06);
}
.nav-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.alert-dot {
  width: 6px;
  height: 6px;
  margin-left: auto;
  border-radius: 50%;
  background: var(--heat);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--heat) 18%, transparent);
}

.agent-divider {
  height: 1px;
  margin: 14px 6px;
  background: var(--border);
}

.agent-item {
  border: 1px solid color-mix(in srgb, var(--accent) 20%, var(--border));
  background: color-mix(in srgb, var(--accent-soft) 68%, var(--surface));
  color: var(--accent);
  font-weight: 600;
  box-shadow: var(--specular-card);
}
.agent-item:hover:not(.is-active) {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border));
  background: var(--accent-soft);
  color: var(--accent-hover);
}
.agent-item.is-active {
  border-color: var(--action);
  background: var(--action);
  color: #ffffff;
  box-shadow: var(--specular-button), 0 4px 12px rgba(43, 76, 105, 0.24);
}

.side-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface) 52%, transparent);
  color: var(--muted);
  font-size: 12px;
}
.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--status-normal);
  flex: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--status-normal) 18%, transparent);
}
.status-dot.warning {
  background: var(--heat);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--heat) 20%, transparent);
}
.footer-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.footer-count {
  margin-left: auto;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink);
}

/* Compact Floating Dock Mode */
.side-compact {
  padding-inline: 9px;
}
.side-compact .side-brand {
  justify-content: center;
  padding: 0;
}
.side-compact .nav-item {
  justify-content: center;
  padding: 0;
}
.side-compact .alert-dot {
  position: absolute;
  top: 8px;
  right: 9px;
  margin: 0;
}
.side-compact .side-footer {
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  padding: 8px 4px;
}
.side-compact .footer-count {
  margin-left: 0;
  font-size: 11px;
}

@media (prefers-reduced-motion: reduce) {
  .active-pill, .nav-item, .nav-icon, .brand-mark { transition: none; }
}
</style>
