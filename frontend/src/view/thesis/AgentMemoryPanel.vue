<template>
  <el-drawer
    :model-value="modelValue"
    title="会话记忆"
    size="min(460px, 100vw)"
    append-to-body
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-loading="loading" class="memory-panel">
      <el-alert v-if="error" :title="error" type="error" :closable="false" class="memory-alert">
        <el-button size="small" @click="emit('retry')">重试</el-button>
      </el-alert>

      <div class="memory-status">
        <el-icon><Collection /></el-icon>
        <div>
          <strong>持续上下文已启用</strong>
          <p>摘要随当前会话按账号隔离保存，支持长对话回溯与证据锚定。</p>
        </div>
        <span>已启用</span>
      </div>

      <div class="memory-flow">
        <span>近期 4 轮原文</span>
        <el-icon><Plus /></el-icon>
        <span>早期轮次滚动摘要</span>
      </div>

      <section v-if="memory?.exists" class="memory-summary">
        <header>
          <h3>滚动记忆摘要</h3>
          <small class="mono">覆盖至第 {{ memory.throughTurn }} 轮</small>
        </header>
        <p>{{ memory.summary }}</p>
        <div v-if="memory.evidence?.length" class="memory-sources">
          <button v-for="item in memory.evidence" :key="item.id" type="button" class="mono" @click="emit('reference', item.id)">
            <el-icon><Document /></el-icon>{{ item.id }} <el-icon><TopRight /></el-icon>
          </button>
        </div>
        <time v-if="memory.updatedAt" class="mono">更新于 {{ formatDate(memory.updatedAt) }}</time>
      </section>

      <section v-else-if="!loading && !error" class="memory-empty">
        <el-icon><ChatLineSquare /></el-icon>
        <h3>当前直接保留近期对话</h3>
        <p>当会话超过 6 轮或接近上下文预算时，系统会自动整理早期轮次的关键设备、发现与证据编号。</p>
      </section>

      <p class="memory-caption">原始问答与采样证据仍完整保存于历史记录中，跨会话不会自动共享记忆。</p>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { ChatLineSquare, Collection, Document, Plus, TopRight } from "@element-plus/icons-vue";
import type { ConversationMemory } from "../../api/thesis/agent";
import { formatDate } from "./format";

defineProps<{ modelValue: boolean; memory?: ConversationMemory; loading: boolean; error: string }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean]; reference: [id: string]; retry: [] }>();
</script>

<style scoped>
.memory-panel { min-height: 220px; color: var(--ink); }
.memory-alert { margin-bottom: 12px; }
.memory-status {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px;
  border: 1px solid #c9d7ef;
  border-radius: 12px;
  background: var(--surface-raised);
}
.memory-status > .el-icon { font-size: 22px; color: var(--accent); margin-top: 2px; }
.memory-status > div { flex: 1; }
.memory-status strong { font-size: 14px; }
.memory-status p { font-size: 12px; line-height: 1.7; color: var(--muted); margin-top: 4px; }
.memory-status > span {
  font-size: 11px;
  font-weight: 600;
  background: #e7f4ee;
  border: 1px solid #bce0ce;
  border-radius: 5px;
  padding: 2px 7px;
  color: var(--status-normal);
  flex: none;
}

.memory-flow {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 18px 0;
  color: var(--muted);
  font-size: 12px;
}
.memory-flow span {
  border: 1px solid var(--border);
  padding: 6px 10px;
  border-radius: 7px;
  background: var(--surface-raised);
  font-weight: 550;
}

.memory-summary {
  border: 1px solid var(--border);
  padding: 16px;
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 2px 6px #15213208;
}
.memory-summary header { display: flex; gap: 8px; align-items: center; justify-content: space-between; }
.memory-summary h3, .memory-empty h3 { font-size: 14px; color: var(--ink); }
.memory-summary small { font-size: 11px; color: var(--muted); }
.memory-summary > p { white-space: pre-wrap; font-size: 13px; line-height: 1.8; margin-top: 12px; color: var(--el-text-color-regular); }
.memory-summary time { display: block; color: var(--muted); font-size: 11px; margin-top: 14px; }

.memory-sources { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.memory-sources button {
  border: 1px solid #bfd1f1;
  border-radius: 6px;
  background: var(--accent-soft);
  padding: 4px 8px;
  font-size: 11.5px;
  font-weight: 600;
  display: inline-flex;
  gap: 5px;
  align-items: center;
  color: var(--accent);
  cursor: pointer;
}
.memory-sources button:hover { background: var(--rail-raised); }

.memory-empty {
  border: 1px dashed #c7d5e8;
  border-radius: 12px;
  padding: 26px 20px;
  text-align: center;
  background: var(--surface-raised);
}
.memory-empty > .el-icon { font-size: 26px; color: var(--accent); margin-bottom: 10px; }
.memory-empty p { font-size: 12.5px; line-height: 1.75; color: var(--muted); margin-top: 8px; }
.memory-caption { font-size: 11.5px; line-height: 1.7; color: var(--muted); margin: 14px 4px 0; }
</style>
