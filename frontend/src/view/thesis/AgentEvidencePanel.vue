<template>
  <!-- Wide desktop split-pane mode -->
  <aside v-if="docked && modelValue" class="docked-evidence" aria-label="同屏分析依据面板">
    <header class="docked-header">
      <div class="evidence-heading">
        <h2>分析依据</h2>
      </div>
      <nav v-if="turns.length > 1 && index >= 0" class="round-nav" aria-label="切换分析轮次">
        <button type="button" aria-label="上一轮依据" :disabled="index === 0"
          @click="emit('switch-turn', turns[index - 1])"><el-icon><ArrowLeft /></el-icon></button>
        <label>
          第 {{ task?.turn ?? index + 1 }} 轮 <el-icon><ArrowDown /></el-icon>
          <select aria-label="选择分析依据轮次" :value="index"
            @change="emit('switch-turn', turns[Number(($event.target as HTMLSelectElement).value)])">
            <option v-for="(turn, i) in turns" :key="turn.id" :value="i">
              第 {{ turn.turn ?? i + 1 }} 轮 · {{ promptParts(turn.prompt).question.slice(0, 36) }}
            </option>
          </select>
        </label>
        <button type="button" aria-label="下一轮依据" :disabled="index === turns.length - 1"
          @click="emit('switch-turn', turns[index + 1])"><el-icon><ArrowRight /></el-icon></button>
      </nav>
      <button v-if="canReturn" type="button" class="return-to-text" @click="emit('return-to-text')">
        <el-icon><Back /></el-icon>回到原文
      </button>
      <button type="button" class="close-docked" aria-label="关闭分析依据面板" @click="emit('update:modelValue', false)">
        <el-icon><Close /></el-icon>
      </button>
    </header>
    <div class="docked-scroll">
      <EvidenceInspectorContent
        :tab="tab"
        @update:tab="emit('update:tab', $event)"
        :task="task"
        :loading="loading"
        :error="error"
        :focus-id="focusId"
        :mention-labels="mentionLabels"
        :show-turn-badge="turns.length <= 1"
        @locate="emit('locate', $event)"
        @navigate="emit('navigate', $event)"
        @retry="emit('retry')"
      />
    </div>
  </aside>

  <!-- Narrower viewports: drawer fallback -->
  <el-drawer
    v-else
    :model-value="modelValue"
    size="min(510px, 100vw)"
    class="agent-evidence-drawer"
    append-to-body
    @update:model-value="emit('update:modelValue', $event)"
  >
    <template #header>
      <div class="drawer-header-bar">
        <div class="evidence-heading">
          <h2>分析依据</h2>
        </div>
        <nav v-if="turns.length > 1 && index >= 0" class="round-nav" aria-label="切换分析轮次">
          <button type="button" aria-label="上一轮依据" :disabled="index === 0"
            @click="emit('switch-turn', turns[index - 1])"><el-icon><ArrowLeft /></el-icon></button>
          <label>
            第 {{ task?.turn ?? index + 1 }} 轮 <el-icon><ArrowDown /></el-icon>
            <select aria-label="选择分析依据轮次" :value="index"
              @change="emit('switch-turn', turns[Number(($event.target as HTMLSelectElement).value)])">
              <option v-for="(turn, i) in turns" :key="turn.id" :value="i">
                第 {{ turn.turn ?? i + 1 }} 轮 · {{ promptParts(turn.prompt).question.slice(0, 36) }}
              </option>
            </select>
          </label>
          <button type="button" aria-label="下一轮依据" :disabled="index === turns.length - 1"
            @click="emit('switch-turn', turns[index + 1])"><el-icon><ArrowRight /></el-icon></button>
        </nav>
      </div>
    </template>

    <EvidenceInspectorContent
      :tab="tab"
      @update:tab="emit('update:tab', $event)"
      :task="task"
      :loading="loading"
      :error="error"
      :focus-id="focusId"
      :mention-labels="mentionLabels"
      :show-turn-badge="turns.length <= 1"
      @locate="emit('locate', $event)"
      @retry="emit('retry')"
      @navigate="emit('navigate', $event)"
    />
  </el-drawer>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ArrowDown, ArrowLeft, ArrowRight, Back, Close } from "@element-plus/icons-vue";
import type { AgentTask } from "../../api/thesis/agent";
import EvidenceInspectorContent from "./EvidenceInspectorContent.vue";
import { promptParts } from "./agentPresentation";

const props = defineProps<{
  modelValue: boolean;
  docked?: boolean;
  canReturn?: boolean;
  task?: AgentTask;
  turns: AgentTask[];
  mentionLabels: Map<string, string>;
  loading: boolean;
  error: string;
  focusId?: string;
  tab: "sources" | "process";
}>();
const index = computed(() => props.turns.findIndex(turn => turn.id === props.task?.id));
const emit = defineEmits<{
  "update:modelValue": [value: boolean];
  "update:tab": [value: "sources" | "process"];
  retry: [];
  "return-to-text": [];
  "switch-turn": [turn: AgentTask];
  locate: [id: string];
  navigate: [id: string];
}>();
</script>

<style scoped>
.docked-evidence {
  width: clamp(360px, 28vw, 440px);
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
  animation: dock-slide 200ms var(--ease-out);
}
.docked-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  white-space: nowrap;
  height: 52px;
  padding: 0 12px 0 14px;
  border-bottom: 1px solid var(--border);
  flex: none;
}
.drawer-header-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  white-space: nowrap;
}
.return-to-text {
  display: inline-flex; align-items: center; gap: 4px; margin-left: auto; padding: 5px 8px;
  background: transparent; border: 0; border-radius: 7px; color: var(--accent); font-size: 12.5px; font-weight: 560; cursor: pointer;
}
.return-to-text:hover { background: var(--accent-soft); }
.round-nav, .round-nav label, .round-nav button { display: inline-flex; align-items: center; }
.round-nav { gap: 1px; color: var(--muted); font-size: 12.5px; flex: none; }
.round-nav button, .round-nav label { background: transparent; border: 0; color: inherit; cursor: pointer; height: 26px; border-radius: 6px; padding: 0 4px; }
.round-nav label { position: relative; gap: 4px; font-variant-numeric: tabular-nums; }
.round-nav select { position: absolute; inset: 0; width: 100%; cursor: pointer; opacity: 0; }
.round-nav label:focus-within { outline: 2px solid var(--accent); }
.round-nav button:disabled { opacity: .32; cursor: default; }
.round-nav button:enabled:hover, .round-nav label:hover { color: var(--accent); background: var(--accent-soft); }
.round-nav + .close-docked { margin-left: auto; }
.close-docked {
  flex: none;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.close-docked:hover { color: var(--ink); background: var(--inset); }
.docked-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 16px 20px; scrollbar-width: thin; }

.evidence-heading h2 { color: var(--ink); font-size: 14.5px; margin: 0; font-weight: 650; }

@keyframes dock-slide {
  from { opacity: 0; transform: translateX(14px); }
  to { opacity: 1; transform: translateX(0); }
}
@media (prefers-reduced-motion: reduce) {
  .docked-evidence { animation: none; }
}
</style>
