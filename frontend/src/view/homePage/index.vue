<template>
  <div v-loading="busy" class="overview">
    <div v-if="error" class="load-error">
      <el-alert :title="error" type="error" :closable="false" show-icon />
      <el-button @click="load(true)">重试</el-button>
    </div>

    <div v-else-if="overview" class="spatial-stage">
      <LineAtlas :overview="overview" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import LineAtlas from "./LineAtlas.vue";
import { errorMessage, getOverview } from "../../api/thesis";
import type { Overview } from "../../api/thesis";

const overview = ref<Overview>();
const busy = ref(false);
const error = ref("");

let poll: ReturnType<typeof setInterval> | undefined;
let refreshing = false;
async function refreshOverview() {
  if (document.hidden || refreshing || busy.value) return;
  refreshing = true;
  try {
    const next = await getOverview(true);
    if (next.end !== overview.value?.end || next.alertCount !== overview.value?.alertCount) overview.value = next;
  } catch {
    // Keep the last confirmed snapshot until the next refresh.
  } finally {
    refreshing = false;
  }
}

async function load(force = false) {
  busy.value = true;
  error.value = "";
  try {
    overview.value = await getOverview(force);
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  void load();
  poll = setInterval(refreshOverview, 30_000);
  window.addEventListener("thesis-sampling-updated", refreshOverview);
});
onUnmounted(() => {
  clearInterval(poll);
  window.removeEventListener("thesis-sampling-updated", refreshOverview);
});
</script>

<style scoped>
.overview {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.load-error {
  margin: 24px;
  display: grid;
  gap: 10px;
  justify-items: start;
}

.spatial-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
}
</style>
