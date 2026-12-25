<template>
  <Teleport to="body">
    <dialog ref="dialogEl" class="cmdk-backdrop" aria-label="全局快速定位面板"
      @cancel.prevent="close" @click.self="close" @keydown="onKeydown">
      <div v-if="modelValue" class="cmdk-dialog">
        <div class="cmdk-input-row">
          <el-icon class="cmdk-search-icon"><Search /></el-icon>
          <input
            ref="inputEl"
            v-model="query"
            type="text"
            class="cmdk-input"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="cmdk-results"
            :aria-expanded="!!items.length"
            :aria-activedescendant="items.length ? 'cmdk-entry-' + activeIndex : undefined"
            placeholder="搜索页面、设备、告警，或向 AI 提问"
            aria-label="搜索命令或设备"
          />
          <button class="cmdk-esc" type="button" aria-label="关闭搜索" @click="close">Esc</button>
        </div>

        <div id="cmdk-results" ref="resultsEl" class="cmdk-body" role="listbox" aria-label="匹配结果">
          <p v-if="!items.length" class="cmdk-empty" role="status">没有匹配结果，试试设备编号或页面名称</p>

          <button
            v-for="(item, index) in items"
            :key="item.key"
            type="button"
            class="cmdk-item"
            :class="{ active: index === activeIndex }"
            role="option"
            :id="'cmdk-entry-' + index"
            tabindex="-1"
            @mousedown.prevent
            :aria-selected="index === activeIndex"
            @pointermove="activeIndex = index"
            @click="execute(item)"
          >
            <span class="cmdk-item-icon" :class="item.tone">
              <el-icon><component :is="item.icon" /></el-icon>
            </span>
            <span class="cmdk-item-copy">
              <strong>{{ item.title }}</strong>
              <small>{{ item.subtitle }}</small>
            </span>
            <span class="cmdk-item-kind">{{ item.kind }}</span>
          </button>
        </div>

        <footer class="cmdk-footer">
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 打开</span>
          <span><kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd> 随时唤起</span>
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  Bell,
  Cpu,
  DataAnalysis,
  DataLine,
  DocumentChecked,
  House,
  Lock,
  Monitor,
  Search,
  Setting,
  Tickets,
  User,
  VideoPlay,
} from "@element-plus/icons-vue";
import type { Component } from "vue";
import type { Alert, Device } from "../api/thesis";
import { canOpenPage, deviceAllows, hasPermission, pagePermission, permission } from "../api/thesis";
import { formatDate, formatValue, statusText } from "../view/thesis/format";

interface PaletteItem {
  key: string;
  title: string;
  subtitle: string;
  kind: string;
  tone?: string;
  icon: Component;
  to: string | { path: string; query?: Record<string, string> };
}

const props = defineProps<{ modelValue: boolean; devices: Device[]; alerts: Alert[] }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean] }>();
const router = useRouter();
const dialogEl = ref<HTMLDialogElement>();
const resultsEl = ref<HTMLElement>();
const inputEl = ref<HTMLInputElement>();
const query = ref("");
const activeIndex = ref(0);

const pageEntries: PaletteItem[] = [
  { key: "p-home", title: "总览", subtitle: "三维产线沙盘、实时状态与近期告警", kind: "工作区", icon: House, to: "/homePage" },
  { key: "p-replay", title: "产线回放", subtitle: "时序逐帧推演与双通道对照", kind: "回放", icon: VideoPlay, to: "/replay" },
  { key: "p-device", title: "设备台账", subtitle: "查看设备工况和档案", kind: "资产", icon: Tickets, to: "/device" },
  { key: "p-data", title: "数据趋势", subtitle: "查询、对比和导出历史采样", kind: "数据", icon: DataLine, to: "/dataCenter" },
  { key: "p-alerts", title: "告警中心", subtitle: "越限记录、偏差刻度与排查指引", kind: "现场运维", icon: Bell, to: "/alerts" },
  { key: "p-operations", title: "运维协同", subtitle: "检修工单流转、班次通报与跨组协查申请", kind: "现场运维", icon: DocumentChecked, to: "/operations" },
  { key: "p-security", title: "加密与凭证", subtitle: "查看密钥签发记录、试算解密条件或验证权限", kind: "安全与治理", icon: Lock, to: "/security" },
  { key: "p-audit", title: "审计与性能", subtitle: "密文访问审计导出与双引擎性能基准对比", kind: "安全与治理", icon: DataLine, to: "/audit-bench" },
  { key: "p-agent", title: "AI 分析", subtitle: "多智能体采样核查与运维取证", kind: "AI", icon: Cpu, to: "/agent" },
  { key: "p-profile", title: "个人中心", subtitle: "查看本人授权设备、角色范围与修改密码", kind: "账号", icon: User, to: "/profile" },
  { key: "p-system", title: "系统管理", subtitle: "账号授权、设备分组和角色权限", kind: "管理", icon: Setting, to: "/system" },
  { key: "p-board", title: "可视化大屏", subtitle: "全屏监测与自动巡检", kind: "大屏", icon: DataAnalysis, to: "/visualization" },
];

const items = computed<PaletteItem[]>(() => {
  const kw = query.value.trim().toLowerCase();
  const matches = (text: string) => !kw || text.toLowerCase().includes(kw);

  const routes = pageEntries.filter((entry) => {
    if (typeof entry.to !== "string") return false;
    return canOpenPage(entry.to) && matches(`${entry.title} ${entry.subtitle} ${entry.kind}`);
  });

  const deviceItems: PaletteItem[] = props.devices
    .filter((device) => deviceAllows(device, pagePermission("/device")) && matches(`${device.name} ${device.code} ${device.area} ${device.type}`))
    .slice(0, 10)
    .map((device) => {
      const m = device.metrics[0];
      const reading = m && Number.isFinite(device.latest[m.key]) ? `${m.name} ${formatValue(device.latest[m.key])} ${m.unit}` : "";
      return {
        key: `d-${device.code}`,
        title: `${device.name} (${device.code})`,
        subtitle: `${device.area} · ${statusText[device.status]}${reading ? " · " + reading : ""}`,
        kind: "设备孪生",
        tone: device.status,
        icon: Monitor,
        to: `/device/${encodeURIComponent(device.code)}`,
      };
    });

  const alertItems: PaletteItem[] = props.alerts
    .filter((alert) => matches(`${alert.title} ${alert.deviceName} ${alert.deviceCode} ${alert.id}`))
    .slice(0, 5)
    .map((alert) => ({
      key: `a-${alert.id}`,
      title: alert.title,
      subtitle: `${alert.deviceName} · ${formatDate(alert.occurredAt)}${Number.isFinite(alert.value) ? ` · 读数 ${formatValue(alert.value)} ${alert.unit}` : ""}`,
      kind: "告警详情",
      tone: alert.severity,
      icon: Bell,
      to: `/alerts/${encodeURIComponent(alert.id)}`,
    }));

  const pageItems = routes.map(entry => entry.to === "/agent" && !hasPermission(permission.analysis)
    ? { ...entry, title: "AI 对话", subtitle: "普通问答，不读取设备数据" }
    : entry.to === "/homePage" && !hasPermission(permission.overview) && hasPermission(permission.linePreview)
      ? { ...entry, subtitle: "三维产线工艺展示" } : entry);
  const combined = [...deviceItems, ...alertItems, ...pageItems];
  if (hasPermission(permission.analysis) && kw.length >= 2) {
    const analyzable = props.devices.filter(device => deviceAllows(device, permission.analysis));
    const single = analyzable.length === 1 ? analyzable[0] : undefined;
    const scopeHint = single ? `（仅限 ${single.name} ${single.code}）` : "";
    combined.push({
      key: "ai-ask",
      title: `向 AI 提问：「${query.value.trim()}」`,
      subtitle: `带入 AI 对话，确认后发送${scopeHint}`,
      kind: "AI 诊断",
      icon: Cpu,
      to: {
        path: "/agent",
        query: {
          ...(single ? { device: single.code } : {}),
          prompt: query.value.trim(),
          draft: "1",
        },
      },
    });
  }
  return combined.slice(0, 18);
});

watch([query, () => items.value.length], () => {
  activeIndex.value = 0;
  if (resultsEl.value) resultsEl.value.scrollTop = 0;
});

watch(
  () => props.modelValue,
  async (open) => {
    if (open) {
      query.value = "";
      activeIndex.value = 0;
      await nextTick();
      if (!props.modelValue) return;
      dialogEl.value?.showModal();
      inputEl.value?.focus();
    } else {
      dialogEl.value?.close();
    }
  },
);

function close() {
  emit("update:modelValue", false);
}

function execute(item: PaletteItem) {
  close();
  void router.push(item.to);
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.target !== inputEl.value) return;
  const count = items.value.length;
  if (!count) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    activeIndex.value = (activeIndex.value + direction + count) % count;
    void nextTick(() => resultsEl.value?.querySelector(".active")?.scrollIntoView({ block: "nearest" }));
  } else if (event.key === "Enter" && items.value[activeIndex.value]) {
    event.preventDefault();
    execute(items.value[activeIndex.value]);
  }
}
</script>

<style scoped>
.cmdk-backdrop::backdrop { background: transparent; }
.cmdk-backdrop[open] {
  position: fixed;
  margin: 0;
  border: 0;
  width: 100%;
  height: 100dvh;
  max-width: none;
  max-height: none;
  box-sizing: border-box;
  grid-template-columns: minmax(0, 1fr);
  overscroll-behavior: contain;
  inset: 0;
  display: grid;
  place-items: start center;
  padding: clamp(48px, 11vh, 120px) 16px 24px;
  background: var(--workspace-scrim);
  backdrop-filter: blur(6px);
  animation: cmdk-fade 150ms ease-out;
}
.cmdk-dialog {
  width: min(600px, 100%);
  border: 1px solid var(--border-strong);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: var(--specular-card), var(--floating-shadow);
  overflow: hidden;
  animation: cmdk-pop 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.cmdk-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--border);
}
.cmdk-search-icon { font-size: 18px; color: var(--accent); }
.cmdk-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ink);
  font-size: 14px;
}
.cmdk-input::placeholder { color: var(--muted); }
.cmdk-esc {
  cursor: pointer;
  padding: 5px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface-raised);
  color: var(--muted);
  font-size: 10px;
  font-family: ui-monospace, monospace;
}
.cmdk-body {
  max-height: min(410px, 56dvh);
  overflow-y: auto;
  padding: 8px;
}
.cmdk-empty {
  padding: 28px 16px;
  text-align: center;
  color: var(--muted);
  font-size: 13px;
}
.cmdk-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 9px 11px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms, border-color 120ms;
}
.cmdk-item.active {
  background: var(--accent-soft);
  border-color: var(--border-strong);
}
.cmdk-item-icon {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--accent);
  font-size: 16px;
}
.cmdk-item-icon.warning { background: var(--heat-soft); color: var(--heat); }
.cmdk-item-icon.critical { background: var(--danger-soft); color: var(--status-critical); }
.cmdk-item-icon.normal { background: color-mix(in srgb, var(--status-normal) 14%, var(--surface)); color: var(--status-normal); }
.cmdk-item-copy {
  flex: 1;
  min-width: 0;
}
.cmdk-item-copy strong {
  display: block;
  color: var(--ink);
  font-size: 13px;
  font-weight: 620;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cmdk-item-copy small {
  display: block;
  margin-top: 2px;
  color: var(--muted);
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cmdk-item-kind {
  flex: none;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--inset);
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
}
.cmdk-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  padding: 8px 16px;
  border-top: 1px solid var(--border);
  background: var(--surface-raised);
  color: var(--muted);
  font-size: 11px;
}
.cmdk-footer kbd {
  padding: 1px 5px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  font-size: 10px;
  font-family: ui-monospace, monospace;
}
@keyframes cmdk-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes cmdk-pop { from { opacity: 0; transform: translateY(-6px) scale(0.985); } to { opacity: 1; transform: none; } }
@media (max-width: 600px), (max-height: 500px) {
  .cmdk-backdrop[open] { padding: 12px; }
  .cmdk-footer { display: none; }
  .cmdk-input-row { padding: 10px; }
  .cmdk-input { font-size: 16px; }
  .cmdk-body { max-height: calc(100dvh - 96px); }
  .cmdk-item-kind { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .cmdk-backdrop[open], .cmdk-dialog { animation: none; }
}
</style>
