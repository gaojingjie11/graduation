<template>
  <div class="workspace-state" :class="{ compact }" :role="error ? 'alert' : 'status'">
    <el-icon aria-hidden="true" :class="{ failed: error, spinning: busy }">
      <Loading v-if="busy" />
      <Warning v-else-if="error" />
      <Search v-else-if="filtered" />
      <Document v-else />
    </el-icon>
    <span>{{ title }}</span>
    <button v-if="!busy && (error || filtered)" type="button" @click="emit('action')">
      {{ actionLabel || (error ? '重试' : '清除筛选') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { Document, Loading, Search, Warning } from "@element-plus/icons-vue";

defineProps<{ title: string; filtered?: boolean; busy?: boolean; error?: boolean; compact?: boolean; actionLabel?: string }>();
const emit = defineEmits<{ action: [] }>();
</script>

<style scoped>
.workspace-state {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 10px;
  padding: clamp(24px, 5vh, 52px) 16px;
  line-height: 1.5;
  color: var(--muted);
  font-size: 14px;
  text-align: center;
  overflow-wrap: anywhere;
}
.el-icon { font-size: 25px; }
.compact {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 6px 12px;
  font-size: 13px;
  text-align: left;
}
.compact .el-icon { font-size: 16px; }
.compact span { flex: 1 1 7em; }
.compact button { padding: 6px 8px; }
button:focus-visible { outline-offset: -2px; }
.failed { color: var(--status-critical); }
.spinning { color: var(--accent); animation: spin 1s linear infinite; }
button {
  padding: 5px 12px;
  color: var(--accent);
  font: inherit;
  font-weight: 550;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  cursor: pointer;
}
button:hover { background: var(--accent-soft); }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinning { animation: none; } }
</style>
