<template>
  <!-- Wide desktop split-pane mode -->
  <aside v-if="docked && modelValue" class="docked-evidence" aria-label="同屏分析依据面板">
    <header class="docked-header">
      <div class="evidence-heading">
        <span>分析依据</span>
        <h2>数据有出处，过程可回看</h2>
      </div>
      <button type="button" class="close-docked" aria-label="关闭分析依据面板" @click="emit('update:modelValue', false)">
        <el-icon><Close /></el-icon>
      </button>
    </header>
    <div class="docked-scroll">
      <EvidenceInspectorContent
        v-model:tab="tab"
        :task="task"
        :loading="loading"
        :error="error"
        :focus-id="focusId"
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
      <div class="evidence-heading">
        <span>分析依据</span>
        <h2>数据有出处，过程可回看</h2>
      </div>
    </template>

    <EvidenceInspectorContent
      v-model:tab="tab"
      :task="task"
      :loading="loading"
      :error="error"
      :focus-id="focusId"
      @retry="emit('retry')"
      @navigate="emit('update:modelValue', false)"
    />
  </el-drawer>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { Close } from "@element-plus/icons-vue";
import type { AgentTask } from "../../api/thesis/agent";
import EvidenceInspectorContent from "./EvidenceInspectorContent.vue";

const props = defineProps<{
  modelValue: boolean;
  docked?: boolean;
  task?: AgentTask;
  loading: boolean;
  error: string;
  focusId?: string;
  initialTab: "sources" | "process";
}>();
const emit = defineEmits<{ "update:modelValue": [value: boolean]; retry: [] }>();
const tab = ref(props.initialTab);

watch(
  () => [props.modelValue, props.initialTab, props.focusId],
  () => {
    if (props.modelValue) tab.value = props.initialTab;
  },
);
</script>

<style scoped>
.docked-evidence {
  width: 430px;
  flex: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--border);
  background: #ffffff;
  animation: dock-slide 200ms var(--ease-out);
}
.docked-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 66px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--border);
  flex: none;
}
.close-docked {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface-raised);
  color: var(--muted);
  cursor: pointer;
}
.close-docked:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.docked-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 18px 20px; scrollbar-width: thin; }

.evidence-heading > span { font-size: 11px; color: var(--muted); letter-spacing: 0.08em; font-weight: 600; }
.evidence-heading h2 { color: var(--ink); font-size: 16px; margin-top: 3px; font-weight: 700; }

@keyframes dock-slide {
  from { opacity: 0; transform: translateX(14px); }
  to { opacity: 1; transform: translateX(0); }
}
@media (prefers-reduced-motion: reduce) {
  .docked-evidence { animation: none; }
}
</style>
