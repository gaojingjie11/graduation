<template>
  <section class="sampling-control" :class="{ compact }" aria-label="设备采样">
    <div class="sampling-description">
      <strong v-if="!compact">设备采样</strong>
      <span class="sampling-status" aria-live="polite">
        <i :class="{ running: status?.enabled }" aria-hidden="true" />
        {{ status?.enabled ? "采样中" : status ? "已暂停" : "采样状态" }}
      </span>
      <small v-if="!compact && status?.lastAt">末次写入 {{ formatDate(status.lastAt) }}</small>
      <small v-else-if="!compact">开启后每 10 分钟写入一批设备数据</small>
    </div>
    <el-button size="default" :loading="busy" :type="status?.enabled ? 'default' : 'primary'" @click="toggle">
      {{ !status ? "刷新状态" : status.enabled ? "暂停采样" : "开始采样" }}
    </el-button>
    <small v-if="error || status?.error" class="sampling-error" role="alert">{{ error || status?.error }}</small>
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { errorMessage, getLiveSampling, setLiveSampling, type LiveSamplingStatus } from "../../api/thesis";
import { formatDate } from "./format";

defineProps<{ compact?: boolean }>();
const status = ref<LiveSamplingStatus>();
const busy = ref(false);
const error = ref("");
let timer: ReturnType<typeof setInterval> | undefined;
let updating = false;

async function refresh() {
  if (busy.value || updating || document.hidden) return;
  updating = true;
  try {
    status.value = await getLiveSampling();
    error.value = "";
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    updating = false;
  }
}

async function toggle() {
  if (busy.value || updating) return;
  if (!status.value) {
    await refresh();
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    status.value = await setLiveSampling(!status.value.enabled);
    window.dispatchEvent(new Event("thesis-sampling-updated"));
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  void refresh();
  timer = setInterval(refresh, 20_000);
});
onUnmounted(() => clearInterval(timer));
</script>

<style scoped>
.sampling-control, .sampling-description, .sampling-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.sampling-control {
  justify-content: space-between;
  gap: 8px 14px;
  padding: 9px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--surface);
  font-size: 14px;
}
.sampling-control.compact {
  padding: 0;
  border: 0;
  background: transparent;
}
.sampling-status { gap: 6px; color: var(--muted); }
.sampling-status i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--border-strong);
}
.sampling-status i.running { background: var(--status-normal); }
small { color: var(--muted); font-size: 13px; }
.sampling-error { width: 100%; color: var(--status-critical); }
</style>
