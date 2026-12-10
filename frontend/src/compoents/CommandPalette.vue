<template>
  <Teleport to="body">
    <div v-if="modelValue" class="cmdk-backdrop" role="presentation" @click.self="close">
      <div
        class="cmdk-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="全局快速定位面板"
        @keydown="onKeydown"
      >
        <div class="cmdk-input-row">
          <el-icon class="cmdk-search-icon"><Search /></el-icon>
          <input
            ref="inputEl"
            v-model="query"
            type="text"
            class="cmdk-input"
            placeholder="搜索页面、设备档案、历史告警，或输入诊断关键词…"
            aria-label="搜索命令或设备"
          />
          <kbd class="cmdk-esc">ESC</kbd>
        </div>

        <div class="cmdk-body" role="listbox" aria-label="匹配结果">
          <p v-if="!items.length" class="cmdk-empty">未找到匹配「{{ query }}」的页面、设备或告警</p>

          <button
            v-for="(item, index) in items"
            :key="item.key"
            type="button"
            class="cmdk-item"
            :class="{ active: index === activeIndex }"
            role="option"
            :aria-selected="index === activeIndex"
            @mouseenter="activeIndex = index"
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
    </div>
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
import { deviceAllows, hasPermission, pagePermission, permission } from "../api/thesis";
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
const inputEl = ref<HTMLInputElement>();
const query = ref("");
const activeIndex = ref(0);

const pageEntries: PaletteItem[] = [
  { key: "p-home", title: "总览", subtitle: "三维产线沙盘、实时状态与近期告警", kind: "工作区", icon: House, to: "/homePage" },
  { key: "p-replay", title: "产线回放", subtitle: "时序逐帧推演与双通道对照", kind: "回放", icon: VideoPlay, to: "/replay" },
  { key: "p-device", title: "设备", subtitle: "全线设备工况与数字孪生档案", kind: "资产", icon: Tickets, to: "/device" },
  { key: "p-data", title: "数据", subtitle: "历史采样查询、叠加对比与导出", kind: "数据", icon: DataLine, to: "/dataCenter" },
  { key: "p-alerts", title: "告警中心", subtitle: "越限记录、偏差刻度与排查指引", kind: "现场运维", icon: Bell, to: "/alerts" },
  { key: "p-operations", title: "运维协同", subtitle: "检修工单流转、班次通报与跨组协查申请", kind: "现场运维", icon: DocumentChecked, to: "/operations" },
  { key: "p-security", title: "加密与凭证", subtitle: "格 CP-ABE 公参、小策略矩阵、沙箱验证与密钥台账", kind: "安全与治理", icon: Lock, to: "/security" },
  { key: "p-audit", title: "审计与性能", subtitle: "密文访问审计导出与双引擎性能基准对比", kind: "安全与治理", icon: DataLine, to: "/audit-bench" },
  { key: "p-agent", title: "AI 分析", subtitle: "多智能体采样核查与运维取证", kind: "AI", icon: Cpu, to: "/agent" },
  { key: "p-profile", title: "个人中心", subtitle: "查看本人授权设备、角色范围与修改密码", kind: "账号", icon: User, to: "/profile" },
  { key: "p-system", title: "系统管理", subtitle: "设备分组、账号与授权", kind: "管理", icon: Setting, to: "/system" },
  { key: "p-board", title: "可视化大屏", subtitle: "全屏监测与自动巡检", kind: "大屏", icon: DataAnalysis, to: "/visualization" },
];

const items = computed<PaletteItem[]>(() => {
  const kw = query.value.trim().toLowerCase();
  const matches = (text: string) => !kw || text.toLowerCase().includes(kw);

  const routes = pageEntries.filter((entry) => {
    if (typeof entry.to !== "string") return false;
    const req = pagePermission(entry.to);
    return (!req || hasPermission(req)) && matches(`${entry.title} ${entry.subtitle} ${entry.kind}`);
  });

  const deviceItems: PaletteItem[] = props.devices
    .filter((device) => deviceAllows(device, pagePermission("/device")) && matches(`${device.name} ${device.code} ${device.area} ${device.type}`))
    .slice(0, 10)
    .map((device) => {
      const m = device.metrics[0];
      const reading = m ? `${m.name} ${formatValue(device.latest[m.key])} ${m.unit}` : "";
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
      subtitle: `${alert.deviceName} · ${formatDate(alert.occurredAt)} · 读数 ${formatValue(alert.value)} ${alert.unit}`,
      kind: "告警详情",
      tone: alert.severity,
      icon: Bell,
      to: `/alerts/${encodeURIComponent(alert.id)}`,
    }));

  const combined = [...deviceItems, ...alertItems, ...routes];
  if (hasPermission(permission.analysis) && kw.length >= 2) {
    const analyzable = props.devices.filter(device => deviceAllows(device, permission.analysis));
    const single = analyzable.length === 1 ? analyzable[0] : undefined;
    const scopeHint = single ? `（仅限 ${single.name} ${single.code}）` : "";
    combined.push({
      key: "ai-ask",
      title: `向 AI 提问：「${query.value.trim()}」`,
      subtitle: `进入多智能体分析工作台检索采样与知识依据${scopeHint}`,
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

watch(() => items.value.length, () => {
  activeIndex.value = 0;
});

watch(
  () => props.modelValue,
  async (open) => {
    if (open) {
      query.value = "";
      activeIndex.value = 0;
      await nextTick();
      inputEl.value?.focus();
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
  if (event.key === "Escape") {
    event.preventDefault();
    close();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    if (items.value.length) activeIndex.value = (activeIndex.value + 1) % items.value.length;
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    if (items.value.length) activeIndex.value = (activeIndex.value - 1 + items.value.length) % items.value.length;
  } else if (event.key === "Enter" && items.value[activeIndex.value]) {
    event.preventDefault();
    execute(items.value[activeIndex.value]);
  }
}
</script>

<style scoped>
.cmdk-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2600;
  display: grid;
  place-items: start center;
  padding: clamp(48px, 11vh, 120px) 16px 24px;
  background: rgba(12, 20, 34, 0.48);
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
  padding: 2px 6px;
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
@media (prefers-reduced-motion: reduce) {
  .cmdk-backdrop, .cmdk-dialog { animation: none; }
}
</style>
