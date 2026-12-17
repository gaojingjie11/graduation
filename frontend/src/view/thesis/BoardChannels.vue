<template>
  <section class="board-data board-channels" aria-labelledby="channels-title">
    <header class="data-heading">
      <div>
        <h2 id="channels-title">设备通道</h2>
        <span><AnimatedNumber :value="cards.length" :duration="300" /> 台设备</span>
        <span v-if="abnormalCount" class="signal warning">
          <AnimatedNumber :value="abnormalCount" :duration="300" /> 台越限
        </span>
      </div>

      <div class="history-filters">
        <div class="table-filters" role="group" aria-label="工段筛选">
          <button type="button" :aria-pressed="area === ''" @click="area = ''">全部</button>
          <button
            v-for="name in areas"
            :key="name"
            type="button"
            :aria-pressed="area === name"
            @click="area = name"
          >
            {{ name }}
          </button>
        </div>

        <button
          type="button"
          class="board-button filter-toggle"
          :aria-pressed="onlyBreached"
          @click="onlyBreached = !onlyBreached"
        >
          仅看越限
        </button>
      </div>
    </header>

    <p v-if="!cards.length" class="board-empty">{{ onlyBreached ? "当前工段没有设备越限。" : "当前工段没有设备。" }}</p>
    <div v-else :key="`${area}-${onlyBreached}`" class="board-channel-grid">
      <article
        v-for="({ device, metrics, breached, missing }, idx) in cards"
        :key="device.code"
        class="board-asset-card channel-card"
        :class="{ 'channel-breached': breached, 'channel-current': code === device.code }"
        :data-severity="breached ? device.status : undefined"
        :style="{ '--card-idx': Math.min(idx, 9) }"
        :aria-label="device.name"
      >
        <header class="asset-card-head">
          <div>
            <h3>{{ device.name }}</h3>
            <p><code>{{ device.code }}</code><span>{{ device.area }}</span></p>
          </div>
          <span v-if="missing" class="channel-missing">无采样</span>
          <span
            v-else
            class="signal"
            :class="breached ? (device.status === 'critical' ? 'critical' : 'warning') : 'normal'"
          >
            {{ breached ? (device.status === "critical" ? "严重" : "预警") : "正常" }}
          </span>
        </header>

        <dl class="channel-readings" aria-label="末次读数">
          <div
            v-for="{ metric, value, deviation } in metrics"
            :key="metric.key"
            class="channel-reading"
            :class="{
              'is-over': deviation !== undefined,
              'is-crit': deviation !== undefined && device.status === 'critical',
            }"
          >
            <dt>{{ metric.name }}</dt>
            <dd class="channel-val-row">
              <strong class="mono">
                <AnimatedNumber
                  v-if="value !== undefined"
                  :value="value"
                  :duration="300"
                  :delay="75 + Math.min(idx, 9) * 48"
                  :decimals="2"
                />
                <template v-else>—</template>
              </strong>
              <span v-if="value !== undefined" class="channel-unit">{{ metric.unit }}</span>
            </dd>
            <dd v-if="deviation !== undefined" class="channel-deviation mono">
              {{ metric.direction === "above" ? "超上限" : "低下限" }}
              <AnimatedNumber
                :value="deviation"
                :duration="300"
                :delay="75 + Math.min(idx, 9) * 48"
                :decimals="2"
              />
              {{ metric.unit }}
            </dd>
            <dd v-else-if="metric.threshold !== undefined" class="channel-limit mono">
              {{ thresholdLabel(metric.direction) }} {{ formatValue(metric.threshold) }} {{ metric.unit }}
            </dd>
          </div>
        </dl>

        <footer class="channel-card-actions">
          <button type="button" @click="emit('select', device.code)">
            <el-icon><Location /></el-icon>产线定位
          </button>
          <template v-if="device.metrics.length && deviceAllows(device, permission.telemetry)">
            <RouterLink :to="{ path: '/visualization', query: { view: 'history', device: device.code } }">
              时序明细
            </RouterLink>
            <RouterLink :to="{ path: '/dataCenter', query: { code: device.code, metric: metrics[0]?.metric.key } }">
              详细趋势<el-icon><ArrowRight /></el-icon>
            </RouterLink>
          </template>
        </footer>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight, Location } from "@element-plus/icons-vue";
import { computed, ref } from "vue";
import { deviceAllows, permission, type Device } from "../../api/thesis";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import { formatValue } from "./format";
import { isMetricBreached, thresholdLabel } from "./metrics";

const props = defineProps<{ devices: Device[]; code: string }>();
const emit = defineEmits<{ select: [code: string] }>();
const area = ref("");
const onlyBreached = ref(false);
const areas = computed(() => [...new Set(props.devices.map((device) => device.area))]);

const scoped = computed(() =>
  props.devices
    .filter((device) => !area.value || device.area === area.value)
    .map((device) => {
      const metrics = device.metrics
        .map((metric) => {
          const sample = device.latest[metric.key];
          const value = device.updatedAt && Number.isFinite(sample) ? sample : undefined;
          const deviation =
            value !== undefined && metric.threshold !== undefined && isMetricBreached(metric, value)
              ? Math.abs(value - metric.threshold)
              : undefined;
          return { metric, value, deviation };
        })
        .sort((first, second) => Number(second.deviation !== undefined) - Number(first.deviation !== undefined));
      return { device, metrics, missing: !metrics.some(item => item.value !== undefined), breached: metrics.some((item) => item.deviation !== undefined) };
    }),
);

const abnormalCount = computed(() => scoped.value.filter((card) => card.breached).length);
const priority = (card: (typeof scoped.value)[number]) =>
  card.breached ? (card.device.status === "critical" ? 2 : 1) : 0;

const cards = computed(() =>
  scoped.value
    .filter((card) => !onlyBreached.value || card.breached)
    .sort((first, second) => priority(second) - priority(first)
      || Number(second.device.code === props.code) - Number(first.device.code === props.code)),
);
</script>
