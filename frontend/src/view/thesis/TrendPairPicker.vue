<template>
  <form class="pair-picker" aria-label="设备趋势对比" @submit.prevent="confirm">
    <label v-for="(_, i) in choices" :key="i">
      {{ i ? '对照指标' : '主指标' }}
      <select v-model="choices[i]" :aria-label="i ? '对照指标' : '主指标'">
        <option value="">选择设备和指标</option>
        <optgroup v-for="d in options[i]" :key="d.code" :label="d.name"
          :disabled="selected[1 - i]?.device.code === d.code">
          <option v-for="m in d.metrics" :key="m.key" :value="d.code + ':' + m.key">
            {{ d.code }} · {{ m.name }}（{{ m.unit }}）
          </option>
        </optgroup>
      </select>
    </label>
    <button type="submit" :disabled="!ready">填入问题</button>
    <button type="button" @click="emit('cancel')">取消</button>
  </form>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Device } from '../../api/thesis';
const props = defineProps<{ devices: Device[]; focus: string }>();
const options = computed(() => props.focus
  ? [props.devices.filter(d => d.code === props.focus), props.devices.filter(d => d.code !== props.focus)]
  : [props.devices, props.devices]);
const emit = defineEmits<{ select: [prompt: string]; cancel: [] }>();
const choices = ref(['', '']);
const selected = computed(() => choices.value.map((id, i) => {
  const [code, key] = id.split(':');
  const device = options.value[i].find(d => d.code === code);
  const metric = device?.metrics.find(m => m.key === key);
  return device && metric ? { device, metric } : undefined;
}));
const ready = computed(() => {
  const [a, b] = selected.value;
  return a && b && a.device.code !== b.device.code;
});
function confirm() {
  if (!ready.value) return;
  const [a, b] = selected.value.map(c => c && c.device.code + ' ' + c.metric.name);
  emit('select', `对比 ${a}和 ${b}的近期趋势，说明哪台先越限，并给出趋势入口。`);
}
</script>

<style scoped>
.pair-picker { display: flex; gap: 10px; align-items: end; flex-wrap: wrap; width: min(100%, 690px); }
label { flex: 1 1 200px; min-width: 0; display: grid; gap: 6px; font-size: 13px; color: var(--muted); }
select, button { height: 36px; min-width: 0; padding: 0 10px; border: 1px solid var(--border-strong);
  color: var(--ink); background: var(--surface); border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer; }
button[type=submit] { background: var(--action); border-color: var(--action); color: white; }
button:disabled { opacity: .55; cursor: default; }
</style>
