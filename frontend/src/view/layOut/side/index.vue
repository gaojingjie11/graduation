<template>
  <aside class="side" :class="{ 'side-compact': collapsed }" aria-label="平台导航">
    <RouterLink class="side-brand" to="/homePage" aria-label="热轧智维首页" :title="collapsed ? '热轧智维' : undefined">
      <ProductMark class="brand-mark" />
      <div v-if="!collapsed" class="brand-copy">
        <strong class="brand-name">热轧智维</strong>
      </div>
    </RouterLink>

    <nav class="side-navigation" aria-label="核心工作区">
      <RouterLink
        v-if="hasPermission(permission.assets)"
        to="/homePage"
        class="nav-item direct-item"
        :class="{ 'is-active': activePath === '/homePage' }"
        :title="collapsed ? '产线总览' : undefined"
      >
        <span class="nav-badge badge-home" aria-hidden="true">
          <el-icon class="nav-icon"><House /></el-icon>
        </span>
        <span v-if="!collapsed" class="nav-label">产线总览</span>
      </RouterLink>

      <div class="nav-groups">
        <section
          v-for="group in visibleGroups"
          :key="group.key"
          class="nav-group"
          :class="{ 'is-open': isGroupOpen(group.key), 'has-active': groupHasActive(group) }"
        >
          <button
            type="button"
            class="group-trigger"
            :class="{ 'is-active': collapsed && groupHasActive(group) }"
            :aria-expanded="collapsed ? flyoutGroup?.key === group.key : isGroupOpen(group.key)"
            :title="collapsed ? group.label : undefined"
            @click="onGroupClick($event, group)"
            @mouseenter="collapsed ? openFlyout($event, group) : undefined"
            @mouseleave="collapsed ? scheduleCloseFlyout() : undefined"
          >
            <span class="nav-badge" :class="`badge-${group.key}`" aria-hidden="true">
              <el-icon class="nav-icon"><component :is="group.icon" /></el-icon>
            </span>
            <template v-if="!collapsed">
              <span class="nav-label">{{ group.label }}</span>
              <span
                v-if="group.hasAlertDot && !isGroupOpen(group.key)"
                class="alert-dot"
                :class="{ critical: hasCritical }"
                :aria-label="`${abnormalCount} 台异常`"
              />
              <el-icon class="group-chevron" :class="{ open: isGroupOpen(group.key) }">
                <ArrowRight />
              </el-icon>
            </template>
            <span
              v-else-if="group.hasAlertDot"
              class="alert-dot"
              :class="{ critical: hasCritical }"
              :aria-label="`${abnormalCount} 台异常`"
            />
          </button>

          <div v-if="!collapsed && isGroupOpen(group.key)" class="group-children" role="group" :aria-label="group.label">
            <RouterLink
              v-for="item in group.items"
              :key="item.to"
              :to="item.to"
              class="sub-item"
              :class="{ 'is-active': activePath === item.to }"
            >
              <span class="sub-label">{{ item.label }}</span>
              <span
                v-if="item.to === '/alerts' && abnormalCount > 0"
                class="alert-dot"
                :class="{ critical: hasCritical }"
                :aria-label="`${abnormalCount} 台异常`"
              />
            </RouterLink>
          </div>
        </section>
      </div>

      <div v-if="hasPermission(permission.analysis)" class="agent-divider" role="separator" aria-hidden="true" />

      <RouterLink
        v-if="hasPermission(permission.analysis)"
        to="/agent"
        class="nav-item agent-item"
        :class="{ 'is-active': activePath === '/agent' }"
        :title="collapsed ? 'AI 分析' : undefined"
      >
        <span class="nav-badge badge-ai" aria-hidden="true">
          <el-icon class="nav-icon"><Cpu /></el-icon>
        </span>
        <span v-if="!collapsed" class="nav-label">AI 分析</span>
      </RouterLink>
    </nav>

    <div v-if="hasPermission(permission.assets)" class="side-footer" :title="collapsed ? `热轧一线 · ${devices.length} 台授权设备` : undefined">
      <span class="status-dot" :class="{ warning: abnormalCount > 0 && !hasCritical, critical: hasCritical }" aria-hidden="true" />
      <template v-if="!collapsed">
        <span class="footer-label">热轧一线</span>
        <span class="footer-count mono">{{ devices.length }}</span>
      </template>
      <span v-else class="footer-count mono">{{ devices.length }}</span>
    </div>

    <Teleport to="body">
      <div
        v-if="collapsed && flyoutGroup"
        class="side-flyout"
        :style="{ top: `${flyoutPos.top}px`, left: `${flyoutPos.left}px` }"
        role="menu"
        :aria-label="flyoutGroup.label"
        @mouseenter="cancelCloseFlyout"
        @mouseleave="scheduleCloseFlyout"
      >
        <div class="flyout-title">{{ flyoutGroup.label }}</div>
        <RouterLink
          v-for="item in flyoutGroup.items"
          :key="item.to"
          :to="item.to"
          class="flyout-link"
          :class="{ 'is-active': activePath === item.to }"
          role="menuitem"
          @click="closeFlyout"
        >
          <span>{{ item.label }}</span>
          <span v-if="item.to === '/alerts' && abnormalCount > 0" class="alert-dot" :class="{ critical: hasCritical }" />
        </RouterLink>
      </div>
    </Teleport>
  </aside>
</template>

<script setup lang="ts">
import {
  ArrowRight,
  Bell,
  Cpu,
  DataAnalysis,
  DataLine,
  DocumentChecked,
  House,
  Lock,
  Monitor,
  Setting,
  Tickets,
  VideoPlay,
} from "@element-plus/icons-vue";
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import type { Component } from "vue";
import { useRoute } from "vue-router";
import type { Alert, Device } from "../../../api/thesis";
import { hasPermission, pagePermission, permission } from "../../../api/thesis";
import ProductMark from "../../../compoents/identity/ProductMark.vue";

interface NavChild {
  to: string;
  label: string;
  icon: Component;
}
interface NavGroup {
  key: "monitor" | "ops" | "governance";
  label: string;
  icon: Component;
  items: NavChild[];
  hasAlertDot?: boolean;
}

const props = defineProps<{ devices: Device[]; alerts?: Alert[]; collapsed: boolean }>();
const route = useRoute();

const storageKey = "industrial-nav-groups";
const initialOpen = (() => {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw) {
      const state = JSON.parse(raw);
      if (state && typeof state === "object" && !Array.isArray(state)) return state as Record<string, boolean>;
    }
  } catch { /* Ignore invalid session state */ }
  return { monitor: true, ops: true, governance: false };
})();

const openState = reactive<Record<string, boolean>>({
  monitor: initialOpen.monitor ?? true,
  ops: initialOpen.ops ?? true,
  governance: initialOpen.governance ?? false,
});

function persistGroups() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(openState));
  } catch { /* Ignore storage quota errors */ }
}

const abnormalCount = computed(
  () => props.devices.filter((device) => device.status !== "normal").length,
);
const hasCritical = computed(
  () => props.devices.some((device) => device.status === "critical"),
);

const rawGroups: Omit<NavGroup, "hasAlertDot">[] = [
  {
    key: "monitor",
    label: "生产监控",
    icon: Monitor,
    items: [
      { to: "/device", label: "设备台账", icon: Tickets },
      { to: "/dataCenter", label: "数据趋势", icon: DataLine },
      { to: "/replay", label: "时空回放", icon: VideoPlay },
    ],
  },
  {
    key: "ops",
    label: "现场运维",
    icon: Bell,
    items: [
      { to: "/alerts", label: "告警中心", icon: Bell },
      { to: "/operations", label: "运维协同", icon: DocumentChecked },
    ],
  },
  {
    key: "governance",
    label: "安全与治理",
    icon: Lock,
    items: [
      { to: "/security", label: "加密与凭证", icon: Lock },
      { to: "/audit-bench", label: "审计与性能", icon: DataAnalysis },
      { to: "/system", label: "系统管理", icon: Setting },
    ],
  },
];

const visibleGroups = computed<NavGroup[]>(() =>
  rawGroups
    .map((group) => {
      const items = group.items.filter((item) => {
        const req = pagePermission(item.to);
        return !req || hasPermission(req);
      });
      return {
        ...group,
        items,
        hasAlertDot: group.key === "ops" && abnormalCount.value > 0 && items.some((i) => i.to === "/alerts"),
      };
    })
    .filter((group) => group.items.length > 0),
);

const activePath = computed(() => {
  if (route.path.startsWith("/alerts")) return "/alerts";
  if (route.path.startsWith("/device")) return "/device";
  return route.path;
});

function groupHasActive(group: NavGroup): boolean {
  return group.items.some((item) => item.to === activePath.value);
}

function isGroupOpen(key: string): boolean {
  return Boolean(openState[key]);
}

const flyoutGroup = ref<NavGroup>();
const flyoutPos = reactive({ top: 0, left: 0 });
let flyoutTimer: ReturnType<typeof setTimeout> | undefined;

watch(
  activePath,
  (path) => {
    const matched = rawGroups.find((g) => g.items.some((item) => item.to === path));
    if (matched && !openState[matched.key]) {
      openState[matched.key] = true;
      persistGroups();
    }
    closeFlyout();
  },
  { immediate: true },
);

function openFlyout(event: MouseEvent, group: NavGroup) {
  cancelCloseFlyout();
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  flyoutPos.top = Math.max(12, Math.min(rect.top, window.innerHeight - 180));
  flyoutPos.left = rect.right + 10;
  flyoutGroup.value = group;
}

function cancelCloseFlyout() {
  if (flyoutTimer) {
    clearTimeout(flyoutTimer);
    flyoutTimer = undefined;
  }
}

function scheduleCloseFlyout() {
  cancelCloseFlyout();
  flyoutTimer = setTimeout(() => {
    flyoutGroup.value = undefined;
  }, 160);
}

function closeFlyout() {
  cancelCloseFlyout();
  flyoutGroup.value = undefined;
}

function onGroupClick(event: MouseEvent, group: NavGroup) {
  if (props.collapsed) {
    if (flyoutGroup.value?.key === group.key) closeFlyout();
    else openFlyout(event, group);
    return;
  }
  openState[group.key] = !openState[group.key];
  persistGroups();
}

watch(() => props.collapsed, () => closeFlyout());
onBeforeUnmount(() => cancelCloseFlyout());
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
  height: 44px;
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
  gap: 6px;
  margin-top: 10px;
}

.nav-groups {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-item,
.group-trigger {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  gap: 10px;
  height: 38px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--el-text-color-regular);
  font: inherit;
  font-size: 13.5px;
  font-weight: 560;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  transition: color var(--motion-fast), background-color var(--motion-fast), border-color var(--motion-fast);
}

.nav-item:hover:not(.is-active),
.group-trigger:hover:not(.is-active) {
  color: var(--ink);
  background: var(--rail-raised);
}

.direct-item.is-active,
.group-trigger.is-active {
  border-color: transparent;
  background: var(--active-grad);
  color: #ffffff;
  font-weight: 630;
  box-shadow: var(--active-shadow);
}
.direct-item.is-active .nav-badge,
.group-trigger.is-active .nav-badge,
.agent-item.is-active .nav-badge {
  background: rgba(255, 255, 255, 0.24);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.34);
}

.nav-group.has-active:not(.is-open) .group-trigger {
  color: var(--accent);
  font-weight: 640;
}

.nav-badge {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  display: grid;
  place-items: center;
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.32), 0 1px 3px rgba(15, 28, 44, 0.16);
  transition: background 150ms ease, box-shadow 150ms ease;
}
/* Apple macOS System Settings icon palette (reserving red/orange strictly for alerts) */
.badge-home { background: linear-gradient(180deg, #2492ff, #0070e8); }
.badge-monitor { background: linear-gradient(180deg, #42c9f5, #169bd8); }
.badge-ops { background: linear-gradient(180deg, #989ea7, #6d737d); }
.badge-governance { background: linear-gradient(180deg, #42d467, #27ad49); }
.badge-ai { background: linear-gradient(180deg, #776eff, #564be0); }

.nav-icon {
  flex: none;
  font-size: 14px;
}

.nav-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.group-chevron {
  flex: none;
  font-size: 12px;
  color: var(--muted);
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), color 150ms ease;
}
.group-chevron.open {
  transform: rotate(90deg);
  color: var(--ink);
}

.group-children {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 2px 0 4px 23px;
  padding-left: 10px;
  border-left: 1px solid var(--border-strong);
}

.sub-item {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--muted);
  font-size: 13px;
  font-weight: 540;
  white-space: nowrap;
  transition: color 140ms ease, background-color 140ms ease, border-color 140ms ease;
}

.sub-item:hover:not(.is-active) {
  color: var(--ink);
  background: var(--rail-raised);
}

.sub-item.is-active {
  border-color: transparent;
  background: var(--active-grad);
  color: #ffffff;
  font-weight: 630;
  box-shadow: var(--active-shadow);
}
.sub-item.is-active .alert-dot {
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.94);
}

.sub-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.alert-dot {
  width: 7.5px;
  height: 7.5px;
  margin-left: auto;
  border-radius: 50%;
  flex: none;
  background: #ff9500;
  box-shadow: 0 0 0 3px rgba(255, 149, 0, 0.24);
}
.alert-dot.critical {
  background: #ff3b30;
  box-shadow: 0 0 0 3px rgba(255, 59, 48, 0.24);
}

.agent-divider {
  height: 1px;
  margin: 8px 6px 4px;
  background: var(--border);
}

.agent-item {
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink);
  font-weight: 600;
}
.agent-item:hover:not(.is-active) {
  background: var(--rail-raised);
  color: var(--ink);
}
.agent-item.is-active {
  border-color: transparent;
  background: var(--active-grad);
  color: #ffffff;
  font-weight: 630;
  box-shadow: var(--active-shadow);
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
  font-size: 12.5px;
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
  background: #ff9500;
  box-shadow: 0 0 0 3px rgba(255, 149, 0, 0.22);
}
.status-dot.critical {
  background: #ff3b30;
  box-shadow: 0 0 0 3px rgba(255, 59, 48, 0.22);
}
.footer-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.footer-count {
  margin-left: auto;
  font-size: 12.5px;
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
.side-compact .nav-item,
.side-compact .group-trigger {
  justify-content: center;
  padding: 0;
}
.side-compact .alert-dot {
  position: absolute;
  top: 4px;
  right: 6px;
  width: 8px;
  height: 8px;
  margin: 0;
  box-shadow: 0 0 0 2px var(--rail);
}
.side-compact .group-trigger.is-active .alert-dot {
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.94);
}
.side-compact .side-footer {
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  padding: 8px 4px;
}
.side-compact .footer-count {
  margin-left: 0;
  font-size: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .nav-item, .group-trigger, .group-chevron, .brand-mark { transition: none; }
}
</style>

<style>
.side-flyout {
  position: fixed;
  z-index: 2000;
  min-width: 164px;
  padding: 8px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  backdrop-filter: blur(22px) saturate(1.25);
  -webkit-backdrop-filter: blur(22px) saturate(1.25);
  box-shadow: var(--specular-top), var(--floating-shadow);
}
.side-flyout .flyout-title {
  padding: 4px 10px 6px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border);
  color: var(--muted);
  font-size: 12.5px;
  font-weight: 640;
}
.side-flyout .flyout-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  border-radius: 8px;
  color: var(--ink);
  font-size: 13.5px;
  font-weight: 540;
  text-decoration: none;
  transition: background-color 140ms ease, color 140ms ease;
}
.side-flyout .flyout-link:hover {
  background: var(--rail-raised);
}
.side-flyout .flyout-link.is-active {
  background: var(--active-grad);
  color: #ffffff;
  font-weight: 630;
  box-shadow: var(--active-shadow);
}
.side-flyout .flyout-link.is-active .alert-dot {
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.94);
}
</style>
