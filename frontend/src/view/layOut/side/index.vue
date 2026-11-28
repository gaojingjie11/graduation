<template>
  <aside class="side" :class="{ 'side-compact': collapsed }" aria-label="平台导航">
    <RouterLink class="side-brand" to="/homePage" aria-label="热轧智维首页">
      <ProductMark class="brand-mark" />
      <strong v-if="!collapsed" class="brand-name">热轧智维</strong>
    </RouterLink>

    <div class="side-navigation">
      <el-menu class="side-menu" router :collapse="collapsed" :default-active="activeMenu" :collapse-transition="false">
        <el-menu-item index="/homePage">
          <el-icon><House /></el-icon><template #title>总览</template>
        </el-menu-item>
        <el-menu-item index="/replay">
          <el-icon><VideoPlay /></el-icon><template #title>回放</template>
        </el-menu-item>
        <el-menu-item index="/device">
          <el-icon><Tickets /></el-icon><template #title>设备</template>
        </el-menu-item>
        <el-menu-item index="/dataCenter">
          <el-icon><DataLine /></el-icon><template #title>数据</template>
        </el-menu-item>
        <el-menu-item index="/alerts">
          <el-icon><Bell /></el-icon><template #title>告警</template>
        </el-menu-item>
      </el-menu>

      <div class="analysis-navigation">
        <el-menu class="side-menu analysis-menu" router :collapse="collapsed" :default-active="activeMenu" :collapse-transition="false">
          <el-menu-item index="/agent">
            <el-icon><Cpu /></el-icon>
            <template #title>AI 分析</template>
          </el-menu-item>
        </el-menu>
      </div>
    </div>

    <div v-if="!collapsed" class="side-footer">
      <span class="status-dot" aria-hidden="true" />
      <span>热轧一线</span>
      <span class="footer-count mono">{{ devices.length }}</span>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { Bell, Cpu, DataLine, House, Tickets, VideoPlay } from "@element-plus/icons-vue";
import { computed } from "vue";
import { useRoute } from "vue-router";
import type { Device } from "../../../api/thesis";
import ProductMark from "../../../compoents/identity/ProductMark.vue";

defineProps<{ devices: Device[]; collapsed: boolean }>();
const route = useRoute();
const activeMenu = computed(() => {
  if (route.path.startsWith("/alerts")) return "/alerts";
  if (route.path.startsWith("/device")) return "/device";
  return route.path;
});
</script>

<style scoped>
.side { display: flex; flex-direction: column; height: 100%; min-height: 440px; }
.side-brand {
  display: flex;
  align-items: center;
  flex: none;
  gap: 10px;
  height: 60px;
  padding: 0 18px;
  color: var(--ink);
  white-space: nowrap;
}
.brand-mark { flex: none; width: 28px; height: 28px; transition: transform 180ms var(--ease-out); }
.side-brand:hover .brand-mark { transform: scale(1.04); }
.brand-name { font-size: 15px; font-weight: 650; letter-spacing: -0.02em; }

.side-navigation { padding: 14px 10px; }
.side-menu {
  --el-menu-bg-color: transparent;
  --el-menu-text-color: var(--el-text-color-regular);
  --el-menu-hover-bg-color: var(--rail-raised);
  --el-menu-active-color: var(--accent);
  --el-menu-item-height: 40px;
  border-right: 0;
  width: 100%;
}
.side-menu :deep(.el-menu-item) {
  padding: 0 12px !important;
  margin-bottom: 4px;
  border-radius: 9px;
  font-size: 13.5px;
  font-weight: 500;
  transition: background-color .16s ease, color .16s ease;
}
.side-menu :deep(.el-menu-item .el-icon) { width: 18px; margin-right: 11px; font-size: 16px; }
.side-menu :deep(.el-menu-item.is-active) {
  color: var(--accent);
  background: var(--surface);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(27, 37, 48, 0.06);
}
.side-menu :deep(.el-menu-item:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }

.analysis-navigation { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border); }
.analysis-menu :deep(.el-menu-item) { color: var(--accent); font-weight: 550; }
.analysis-menu :deep(.el-menu-item.is-active) {
  background: var(--action);
  color: #ffffff;
  box-shadow: 0 3px 10px rgba(59, 98, 132, 0.22);
}

.side-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: auto 16px 18px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
  color: var(--muted);
  font-size: 12px;
}
.status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--status-normal); flex: none; }
.footer-count { margin-left: auto; font-size: 11.5px; color: var(--muted); }

.side-compact .side-brand { justify-content: center; padding: 0; }
.side-compact .side-navigation { padding: 14px 8px; }
.side-compact .side-menu :deep(.el-menu-item) { justify-content: center; padding: 0 !important; }
.side-compact .side-menu :deep(.el-menu-item .el-icon) { margin: 0; }
@media (prefers-reduced-motion: reduce) { .side-menu :deep(.el-menu-item), .brand-mark { transition: none; } }
</style>
