<template>
  <aside class="side" :class="{ 'side-compact': collapsed }" aria-label="平台导航">
    <RouterLink class="side-brand" to="/homePage" aria-label="工业智能平台首页">
      <ProductMark class="brand-mark" />
      <span v-if="!collapsed" class="brand-copy">
        <strong>工业智能平台</strong>
        <small>数据管理与 AI 分析</small>
      </span>
    </RouterLink>

    <div class="side-navigation">
      <p v-if="!collapsed" class="navigation-caption">工作空间</p>
      <el-menu class="side-menu" router :collapse="collapsed" :default-active="activeMenu" :collapse-transition="false">
        <el-menu-item index="/homePage">
          <el-icon><House /></el-icon><template #title>运行总览</template>
        </el-menu-item>
        <el-menu-item index="/device">
          <el-icon><Tickets /></el-icon><template #title>设备管理</template>
        </el-menu-item>
        <el-menu-item index="/dataCenter">
          <el-icon><DataLine /></el-icon><template #title>数据中心</template>
        </el-menu-item>
        <el-menu-item index="/alerts">
          <el-icon><Bell /></el-icon><template #title>告警中心</template>
        </el-menu-item>
      </el-menu>

      <div class="analysis-navigation">
        <p v-if="!collapsed" class="navigation-caption">智能协作</p>
        <el-menu class="side-menu analysis-menu" router :collapse="collapsed" :default-active="activeMenu" :collapse-transition="false">
          <el-menu-item index="/agent">
            <el-icon><Cpu /></el-icon>
            <template #title><span>AI 分析</span><el-icon class="analysis-arrow"><TopRight /></el-icon></template>
          </el-menu-item>
        </el-menu>
      </div>
    </div>

    <div class="side-footer" :title="collapsed ? '热轧一线 · UTC+8' : undefined">
      <span class="workspace-mark" aria-hidden="true"><el-icon><OfficeBuilding /></el-icon></span>
      <div v-if="!collapsed" class="workspace-copy"><strong>热轧一线</strong><span>工业数据空间 <small>UTC+8</small></span></div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { Bell, Cpu, DataLine, House, OfficeBuilding, Tickets, TopRight } from "@element-plus/icons-vue";
import { computed } from "vue";
import { useRoute } from "vue-router";
import type { Device } from "../../../api/thesis";
import ProductMark from "../../../compoents/identity/ProductMark.vue";

defineProps<{ devices: Device[]; collapsed: boolean }>();
const route = useRoute();
const activeMenu = computed(() => route.path.startsWith("/alerts") ? "/alerts" : route.path);
</script>

<style scoped>
.side { display: flex; flex-direction: column; height: 100%; min-height: 420px; }
.side-brand { display: flex; align-items: center; flex: none; gap: 11px; min-height: 88px; padding: 20px 21px; color: var(--ink); white-space: nowrap; }
.brand-mark { flex: none; width: 34px; height: 34px; }
.brand-copy { min-width: 0; }
.brand-copy strong { display: block; font-size: 16px; font-weight: 700; letter-spacing: -.02em; }
.brand-copy small { display: block; margin-top: 5px; font-size: 10px; color: var(--muted); font-weight: 500; }
.side-navigation { padding: 15px 12px; }
.navigation-caption { margin: 0 12px 11px; color: var(--muted); font-size: 11px; font-weight: 500; }
.side-menu { --el-menu-bg-color: transparent; --el-menu-text-color: #536176; --el-menu-hover-bg-color: #e9edf4; --el-menu-active-color: var(--accent); --el-menu-item-height: 44px; border-right: 0; width: 100%; }
.side-menu :deep(.el-menu-item) { padding: 0 12px !important; margin-bottom: 4px; border: 1px solid transparent; border-radius: 9px; font-size: 13px; font-weight: 500; transition: background-color .18s ease, color .18s ease, border-color .18s ease; }
.side-menu :deep(.el-menu-item .el-icon) { width: 20px; margin-right: 11px; font-size: 18px; }
.side-menu :deep(.el-menu-item.is-active) { color: var(--accent); background: var(--accent-soft); border-color: #dce2f7; font-weight: 650; }
.side-menu :deep(.el-menu-item:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.analysis-navigation { margin-top: 22px; padding-top: 22px; border-top: 1px solid var(--border); }
.analysis-menu :deep(.el-menu-item) { border-color: #d9e0f2; background: #f0f3fc; color: var(--accent); }
.analysis-menu :deep(.el-menu-item:hover) { background: #e5eafa; border-color: #c3cef2; }
.analysis-menu :deep(.el-menu-item.is-active) { background: var(--accent); border-color: var(--accent); color: #fff; box-shadow: 0 3px 8px #3e53bd1a; }
.analysis-menu :deep(.el-menu-item .analysis-arrow) { margin: 0 0 0 auto; font-size: 14px; }
.side-footer { display: flex; align-items: center; gap: 10px; margin: auto 16px 16px; padding: 15px 4px 0; border-top: 1px solid var(--border); }
.workspace-mark { display: grid; place-items: center; flex: none; width: 30px; height: 30px; background: #e8ecf2; border: 1px solid #dbe2ec; border-radius: 8px; color: #627088; }
.workspace-copy { min-width: 0; }
.workspace-copy strong { display: block; font-size: 11px; font-weight: 650; }
.workspace-copy > span { display: flex; gap: 9px; margin-top: 4px; font-size: 10px; color: var(--muted); white-space: nowrap; }
.workspace-copy small { font-size: 9px; font-variant-numeric: tabular-nums; }
.side-compact .side-brand { padding: 24px 19px; }
.side-compact .side-navigation { padding: 15px 10px; }
.side-compact .side-menu :deep(.el-menu-item) { padding: 0 14px !important; }
.side-compact .side-menu :deep(.el-menu-item .el-icon) { margin: 0; }
.side-compact .side-footer { justify-content: center; margin-inline: 14px; padding-inline: 0; }
@media (prefers-reduced-motion: reduce) { .side-menu :deep(.el-menu-item) { transition: none; } }
</style>
