<template>
  <aside class="side" :class="{ 'side-compact': collapsed }" aria-label="平台导航">
    <RouterLink class="side-brand" to="/homePage" aria-label="热轧智维首页" :title="collapsed ? '热轧智维' : undefined">
      <span class="icon-slot"><ProductMark class="brand-mark" /></span>
      <div class="brand-copy wide-copy">
        <strong class="brand-name">热轧智维</strong>
      </div>
    </RouterLink>

    <nav ref="navigation" class="side-navigation" aria-label="核心工作区">
      <span ref="indicator" class="nav-indicator" aria-hidden="true" />
      <RouterLink
        v-if="canOpenPage('/homePage')"
        to="/homePage"
        class="nav-item direct-item"
        :class="{ 'is-active': activePath === '/homePage' }"
        aria-label="产线总览"
        :title="collapsed ? '产线总览' : undefined"
      >
        <span class="icon-slot"><el-icon class="nav-icon"><House /></el-icon></span>
        <span class="nav-label wide-copy">产线总览</span>
      </RouterLink>

      <div class="nav-groups">
        <section
          v-for="group in visibleGroups"
          :key="group.key"
          class="nav-group"
        >
          <button
            type="button"
            class="group-trigger"
            :class="{ 'is-active': !isGroupVisible(group) && groupHasActive(group) }"
            :aria-label="group.label"
            :aria-description="group.hasAlertDot ? `${abnormalCount} 台异常` : undefined"
            :aria-expanded="collapsed ? flyoutGroup?.key === group.key : isGroupVisible(group)"
            :aria-controls="collapsed ? (flyoutGroup?.key === group.key ? 'sidebar-flyout' : undefined) : `sidebar-group-${group.key}`"
            :title="collapsed ? group.label : undefined"
            @click="onGroupClick($event, group)"
            @mouseenter="collapsed ? openFlyout($event, group) : undefined"
            @mouseleave="collapsed ? scheduleCloseFlyout() : undefined"
            @keydown.esc="onFlyoutEscape"
          >
            <span class="icon-slot"><el-icon class="nav-icon"><component :is="group.icon" /></el-icon></span>
            <span class="trigger-copy wide-copy">
              <span class="nav-label">{{ group.label }}</span>
              <el-icon class="group-chevron" :class="{ open: isGroupVisible(group) }">
                <ArrowRight />
              </el-icon>
            </span>
            <span
              v-if="group.hasAlertDot"
              class="alert-dot group-alert"
              :class="{ 'is-visible': !isGroupVisible(group), critical: hasCritical }"
              aria-hidden="true"
            />
          </button>

          <div
            :id="`sidebar-group-${group.key}`"
            class="group-panel"
            :class="{ 'is-expanded': isGroupVisible(group) }"
            :inert="!isGroupVisible(group)"
            role="group"
            :aria-label="group.label"
          >
            <div class="group-viewport">
              <div class="group-children">
                <RouterLink
                  v-for="item in group.items"
                  :key="item.to"
                  :to="item.to"
                  class="sub-item"
                  :class="{ 'is-active': isGroupVisible(group) && activePath === item.to }"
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
            </div>
          </div>
        </section>
      </div>

      <div v-if="canOpenPage('/agent')" class="agent-divider" role="separator" aria-hidden="true" />

      <RouterLink
        v-if="canOpenPage('/agent')"
        to="/agent"
        class="nav-item agent-item"
        :class="{ 'is-active': activePath === '/agent' }"
        :aria-label="hasPermission(permission.analysis) ? 'AI 分析' : 'AI 对话'"
        :title="collapsed ? (hasPermission(permission.analysis) ? 'AI 分析' : 'AI 对话') : undefined"
      >
        <span class="icon-slot"><el-icon class="nav-icon"><Cpu /></el-icon></span>
        <span class="nav-label wide-copy">{{ hasPermission(permission.analysis) ? "AI 分析" : "AI 对话" }}</span>
      </RouterLink>
    </nav>

    <div v-if="hasPermission(permission.assets)" class="side-footer" :title="collapsed ? `热轧一线 · ${devices.length} 台授权设备` : undefined">
      <span class="status-dot" :class="{ warning: abnormalCount > 0 && !hasCritical, critical: hasCritical }" aria-hidden="true" />
      <span class="footer-label wide-copy">热轧一线</span>
      <span class="footer-count mono">{{ devices.length }}</span>
    </div>

    <Teleport to="body">
      <Transition name="flyout-glide">
        <nav
          v-if="collapsed && flyoutGroup"
          id="sidebar-flyout"
          ref="flyout"
          class="side-flyout"
          :style="{ top: `${flyoutPos.top}px`, left: `${flyoutPos.left}px`, '--flyout-rows': flyoutGroup.items.length }"
          :aria-label="flyoutGroup.label"
          @mouseenter="cancelCloseFlyout"
          @mouseleave="scheduleCloseFlyout"
          @focusout="onFlyoutFocusout"
          @keydown.esc="onFlyoutEscape"
        >
          <div class="flyout-title">{{ flyoutGroup.label }}</div>
          <div class="flyout-links">
            <RouterLink
              v-for="item in flyoutGroup.items"
              :key="item.to"
              :to="item.to"
              class="flyout-link"
              :class="{ 'is-active': activePath === item.to }"
              @click="closeFlyout"
            >
              <span>{{ item.label }}</span>
              <span v-if="item.to === '/alerts' && abnormalCount > 0" class="alert-dot" :class="{ critical: hasCritical }" />
            </RouterLink>
          </div>
        </nav>
      </Transition>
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
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import type { Component } from "vue";
import { useRoute } from "vue-router";
import type { Alert, Device } from "../../../api/thesis";
import { canOpenPage, hasPermission, pagePermission, permission } from "../../../api/thesis";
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

function isGroupVisible(group: NavGroup): boolean {
  return !props.collapsed && Boolean(openState[group.key]);
}

const navigation = ref<HTMLElement>();
const indicator = ref<HTMLElement>();
let activeRow: HTMLElement | null = null;
let indicatorMotion: Animation | undefined;
let navigationResize: ResizeObserver | undefined;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function syncIndicator() {
  const nav = navigation.value;
  const marker = indicator.value;
  if (!nav || !marker) return;
  const row = nav.querySelector<HTMLElement>(".is-active");
  if (!row) {
    indicatorMotion?.cancel();
    activeRow = null;
    marker.style.opacity = "0";
    return;
  }

  const changed = activeRow !== row;
  const previous = changed && activeRow ? marker.getBoundingClientRect() : undefined;
  const destination = row.getBoundingClientRect();
  const origin = nav.getBoundingClientRect();
  marker.style.translate = `${destination.left - origin.left}px ${destination.top - origin.top}px`;
  marker.style.width = `${destination.width}px`;
  marker.style.height = `${destination.height}px`;
  marker.style.opacity = "1";
  if (!changed) return;

  activeRow = row;
  indicatorMotion?.cancel();
  if (previous && destination.width && destination.height && !reducedMotion.matches) {
    // ResizeObserver keeps the base position attached to the row during accordion motion.
    const offset = `translate(${previous.left - destination.left}px, ${previous.top - destination.top}px)`;
    const scale = `scale(${previous.width / destination.width}, ${previous.height / destination.height})`;
    indicatorMotion = marker.animate([{ transform: `${offset} ${scale}` }, { transform: "none" }], {
      duration: 260,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
  }
}

const flyoutKey = ref<NavGroup["key"]>();
const flyoutGroup = computed(() => visibleGroups.value.find((group) => group.key === flyoutKey.value));
const flyout = ref<HTMLElement>();
const flyoutPos = reactive({ top: 0, left: 0 });
let flyoutAnchor: HTMLElement | undefined;
let flyoutPinned = false;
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
  if (!(event.currentTarget instanceof HTMLElement)) return;
  if (flyoutKey.value !== group.key) flyoutPinned = false;
  flyoutAnchor = event.currentTarget;
  flyoutKey.value = group.key;
  syncFlyoutPosition();
}

function syncFlyoutPosition() {
  if (!flyoutAnchor?.isConnected) return;
  const rect = flyoutAnchor.getBoundingClientRect();
  flyoutPos.top = Math.max(12, Math.min(rect.top, window.innerHeight - 164));
  flyoutPos.left = rect.right + 10;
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
    if (!flyoutPinned && !flyout.value?.contains(document.activeElement)) closeFlyout();
  }, 120);
}

function closeFlyout() {
  cancelCloseFlyout();
  flyoutPinned = false;
  flyoutKey.value = undefined;
  flyoutAnchor = undefined;
}

async function onGroupClick(event: MouseEvent, group: NavGroup) {
  if (props.collapsed) {
    if (flyoutKey.value === group.key && flyoutPinned) {
      closeFlyout();
    } else {
      openFlyout(event, group);
      flyoutPinned = true;
      if (event.detail === 0) {
        await nextTick();
        (flyout.value?.querySelector<HTMLElement>(".is-active") ??
          flyout.value?.querySelector<HTMLElement>("a"))?.focus();
      }
    }
    return;
  }
  openState[group.key] = !openState[group.key];
  persistGroups();
}

function onFlyoutEscape(event: KeyboardEvent) {
  if (!flyoutKey.value) return;
  event.preventDefault();
  event.stopPropagation();
  const anchor = flyoutAnchor;
  closeFlyout();
  anchor?.focus();
}

function onFlyoutFocusout(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && flyout.value?.contains(event.relatedTarget)) return;
  closeFlyout();
}

function onOutsidePointer(event: PointerEvent) {
  if (!flyoutKey.value || !(event.target instanceof Node)) return;
  if (flyout.value?.contains(event.target) || flyoutAnchor?.contains(event.target)) return;
  closeFlyout();
}

watch(() => props.collapsed, () => closeFlyout());
watch([activePath, () => props.collapsed, openState, visibleGroups], syncIndicator, { flush: "post" });
onMounted(() => {
  if (navigation.value) {
    navigationResize = new ResizeObserver(() => {
      syncIndicator();
      syncFlyoutPosition();
    });
    navigationResize.observe(navigation.value);
  }
  syncIndicator();
  window.addEventListener("scroll", syncFlyoutPosition, true);
  window.addEventListener("resize", syncFlyoutPosition);
  document.addEventListener("pointerdown", onOutsidePointer);
});
onBeforeUnmount(() => {
  closeFlyout();
  indicatorMotion?.cancel();
  navigationResize?.disconnect();
  window.removeEventListener("scroll", syncFlyoutPosition, true);
  window.removeEventListener("resize", syncFlyoutPosition);
  document.removeEventListener("pointerdown", onOutsidePointer);
});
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
  height: 44px;
  overflow: hidden;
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
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}

.nav-indicator {
  position: absolute;
  z-index: -1;
  inset: 0 auto auto 0;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--accent) 15%, transparent);
  border-radius: 9px;
  background: var(--accent-soft);
  pointer-events: none;
  opacity: 0;
  transform-origin: top left;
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
  height: 38px;
  padding: 0;
  overflow: hidden;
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
.nav-item:hover:not(.is-active) .nav-icon,
.group-trigger:hover:not(.is-active) .nav-icon {
  color: var(--ink);
}

.nav-item.is-active,
.group-trigger.is-active,
.sub-item.is-active {
  color: var(--accent);
  font-weight: 630;
}
.direct-item.is-active .nav-icon,
.group-trigger.is-active .nav-icon,
.agent-item.is-active .nav-icon {
  color: var(--accent);
}

.icon-slot {
  display: grid;
  flex: 0 0 40px;
  place-items: center;
}

.nav-icon {
  flex: none;
  font-size: 16.5px;
  color: var(--muted);
  transition: color var(--motion-fast);
}
.nav-icon :deep(svg) {
  overflow: visible;
}
.nav-icon :deep(path) {
  stroke: currentColor;
  stroke-width: 10;
  stroke-linejoin: round;
  stroke-linecap: round;
  paint-order: stroke fill;
}
.direct-item.is-active .nav-icon :deep(path),
.group-trigger.is-active .nav-icon :deep(path),
.agent-item.is-active .nav-icon :deep(path) {
  stroke-width: 12;
}

.nav-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wide-copy {
  transition: opacity var(--motion-fast) var(--ease-out), transform var(--motion-panel) var(--ease-out);
}
.side-compact .wide-copy {
  opacity: 0;
  transform: translateX(-5px);
}
.trigger-copy {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  padding-inline-end: 10px;
}

.group-chevron {
  flex: none;
  font-size: 12px;
  color: var(--muted);
  transition: transform var(--motion-panel) var(--ease-out), color var(--motion-fast);
}
.group-chevron :deep(path) {
  stroke: currentColor;
  stroke-width: 10;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.group-chevron.open {
  transform: rotate(90deg);
  color: var(--ink);
}

.group-panel {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows var(--motion-panel) var(--ease-out), opacity var(--motion-fast) var(--ease-out);
}
.group-panel.is-expanded {
  grid-template-rows: 1fr;
  opacity: 1;
}
.group-viewport {
  min-height: 0;
  overflow: hidden;
}
.group-children {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 2px 0 4px 19px;
  padding-left: 10px;
  border-left: 1px solid var(--border-strong);
}
.sub-item:focus-visible {
  outline-offset: -3px;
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
.group-alert {
  position: absolute;
  top: 50%;
  right: 29px;
  margin: 0;
  opacity: 0;
  transform: translateY(-50%) scale(0.7);
  transition: opacity var(--motion-fast), transform var(--motion-fast) var(--ease-out),
    top var(--motion-panel) var(--ease-out), right var(--motion-panel) var(--ease-out);
}
.group-alert.is-visible {
  opacity: 1;
  transform: translateY(-50%) scale(1);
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
.agent-item .nav-icon {
  color: var(--accent);
}
.agent-item:hover:not(.is-active) {
  background: var(--rail-raised);
  color: var(--ink);
}
.agent-item:hover:not(.is-active) .nav-icon {
  color: var(--accent);
}
.side-footer {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  margin-top: auto;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface) 52%, transparent);
  color: var(--muted);
  font-size: 12.5px;
  transition: padding var(--motion-panel) var(--ease-out), gap var(--motion-panel) var(--ease-out);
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
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}

.side-compact .group-alert {
  top: 10px;
  right: 7px;
  box-shadow: 0 0 0 2px var(--rail);
}
.side-compact .group-trigger.is-active .group-alert {
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.side-compact .side-footer {
  gap: 4px;
  padding-inline: 5px;
}

@media (prefers-reduced-motion: reduce) {
  .nav-item, .group-trigger, .group-chevron, .brand-mark, .wide-copy,
  .group-panel, .group-alert, .side-footer, .sub-item { transition: none; }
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
  transform-origin: left center;
  transition: top var(--motion-panel) var(--ease-out);
}
.side-flyout::before {
  content: "";
  position: absolute;
  inset: 0 100% 0 auto;
  width: 11px;
}
.side-flyout .flyout-links {
  height: calc(var(--flyout-rows) * 34px);
  overflow: hidden;
  transition: height var(--motion-panel) var(--ease-out);
}
.side-flyout.flyout-glide-enter-active,
.side-flyout.flyout-glide-leave-active {
  transition: opacity var(--motion-fast) var(--ease-out), transform var(--motion-fast) var(--ease-out);
}
.side-flyout.flyout-glide-enter-from,
.side-flyout.flyout-glide-leave-to {
  opacity: 0;
  transform: translateX(-7px) scale(0.98);
}
.side-flyout.flyout-glide-leave-active {
  pointer-events: none;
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
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 630;
}
.side-flyout .flyout-link:focus-visible {
  outline-offset: -3px;
}
@media (prefers-reduced-motion: reduce) {
  .side-flyout,
  .side-flyout .flyout-links,
  .side-flyout.flyout-glide-enter-active,
  .side-flyout.flyout-glide-leave-active { transition: none; }
}
</style>
