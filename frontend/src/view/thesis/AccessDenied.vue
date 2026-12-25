<template>
  <section class="denied-stage" aria-labelledby="denied-title">
    <div class="denied-sheet">
      <p class="denied-kicker mono">{{ unavailable ? "SESSION CHECK · 会话校验异常" : "ACCESS SCOPE · 权限受限" }}</p>
      <h1 id="denied-title">{{ unavailable ? "暂时无法完成权限校验" : "当前账号无权访问此页面" }}</h1>
      <p class="denied-desc">
        {{
          unavailable
            ? "请检查数据服务连接后重新校验会话状态。"
            : "该功能不在当前账号已绑定的角色或设备组范围内，可返回已授权工作区或联系系统管理员调整。"
        }}
      </p>

      <div class="denied-actions">
        <button v-if="unavailable" class="denied-btn primary" type="button" @click="retry">
          <el-icon><Refresh /></el-icon>重新校验
        </button>
        <RouterLink v-else-if="hasPermission(permission.assets)" class="denied-btn primary" to="/homePage">
          <el-icon><ArrowLeft /></el-icon>返回总览
        </RouterLink>
        <RouterLink v-else-if="hasPermission(permission.manage)" class="denied-btn primary" to="/system">
          进入系统管理<el-icon><ArrowRight /></el-icon>
        </RouterLink>
        <RouterLink v-else class="denied-btn primary" to="/profile">进入个人中心<el-icon><ArrowRight /></el-icon></RouterLink>
        <RouterLink v-if="!unavailable && hasPermission(permission.accessRequest)" class="denied-btn" to="/operations?tab=requests">
          发起协查申请<el-icon><ArrowRight /></el-icon>
        </RouterLink>
        <button class="denied-btn" type="button" @click="logout">切换账号</button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ArrowLeft, ArrowRight, Refresh } from "@element-plus/icons-vue";
import { useRoute, useRouter } from "vue-router";
import { logoutSession, hasPermission, permission } from "../../api/thesis";

const route = useRoute();
const router = useRouter();
const unavailable = computed(() => route.query.unavailable === "1");

function retry() {
  const next = route.query.next;
  void router.replace(typeof next === "string" && /^\/(?!\/)/.test(next) ? next : "/homePage");
}

function logout() {
  void logoutSession().catch(() => {}).finally(() => router.replace("/login"));
}
</script>

<style scoped>
.denied-stage {
  flex: 1;
  min-height: 0;
  display: grid;
  place-items: center;
  padding: clamp(24px, 5vw, 64px);
  background: var(--surface);
  color: var(--ink);
}

.denied-sheet {
  width: min(100%, 460px);
  padding-top: 18px;
  border-top: 1px solid var(--border-strong);
}

.denied-kicker {
  margin: 0 0 8px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--muted);
}

h1 {
  margin: 0;
  font-size: clamp(21px, 2.4vw, 26px);
  font-weight: 670;
  letter-spacing: -0.025em;
  line-height: 1.25;
}

.denied-desc {
  margin: 10px 0 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--muted);
}

.denied-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 22px;
}

.denied-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 35px;
  padding: 0 13px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--ink);
  font: inherit;
  font-size: 12.5px;
  font-weight: 560;
  cursor: pointer;
  text-decoration: none;
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}
.denied-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.denied-btn.primary {
  border-color: var(--action);
  background: var(--action);
  color: #ffffff;
  box-shadow: var(--specular-button);
}
.denied-btn.primary:hover {
  border-color: var(--action-hover);
  background: var(--action-hover);
  color: #ffffff;
}
</style>
