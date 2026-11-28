<template>
  <main class="login">
    <header class="login-masthead">
      <div class="login-brand">
        <ProductMark />
        <strong>热轧智维</strong>
      </div>
      <div class="masthead-actions"><span>热轧一线</span><ThemeSwitch /></div>
    </header>

    <div class="login-main">
      <section class="login-story" aria-label="产线概览" @pointermove="moveFlow" @pointerleave="parallax.x = 0; parallax.y = 0">
        <div class="story-copy">
          <h1>热轧产线<br />智能运维空间</h1>
          <p>三维产线、历史回放与可追溯分析。</p>
        </div>
        <div class="flow-preview">
          <div class="flow-frame">
            <IndustrialFlow
              :active="activeStage"
              :parallax-x="parallax.x"
              :parallax-y="parallax.y"
              @select="activeStage = $event"
            />
          </div>
          <div class="capability-switch" role="group" aria-label="切换产线视图">
            <button
              v-for="stage in stages"
              :key="stage.key"
              type="button"
              :aria-pressed="activeStage === stage.key"
              aria-controls="capability-detail"
              @click="activeStage = stage.key"
            >
              <el-icon><component :is="stage.icon" /></el-icon>
              {{ stage.name }}
            </button>
          </div>
          <div id="capability-detail" class="capability-detail" aria-live="polite">
            <div :key="activeStage">
              <strong>{{ activeCapability.title }}</strong>
              <p>{{ activeCapability.description }}</p>
            </div>
          </div>
        </div>
      </section>

      <section class="login-panel" aria-labelledby="login-heading">
        <h2 id="login-heading">登录</h2>
        <el-form :model="loginFrom" label-position="top" @submit.prevent="loginHome">
          <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" class="login-message" role="alert" />
          <el-alert v-else-if="route.query.expired" title="会话已过期，请重新登录。" type="warning" show-icon :closable="false" class="login-message" />
          <el-form-item label="账号" for="login-account">
            <el-input
              id="login-account"
              ref="accountField"
              v-model="loginFrom.account"
              aria-label="账号"
              autocomplete="username"
              placeholder="输入账号"
              size="large"
              clearable
            >
              <template #prefix><el-icon><User /></el-icon></template>
            </el-input>
          </el-form-item>
          <el-form-item label="密码" for="login-password">
            <el-input
              id="login-password"
              ref="passwordField"
              v-model="loginFrom.password"
              aria-label="密码"
              autocomplete="current-password"
              placeholder="输入密码"
              type="password"
              size="large"
              show-password
              :aria-describedby="capsLock ? 'login-caps-lock' : undefined"
              @keydown="readCapsLock"
              @keyup="readCapsLock"
              @blur="capsLock = false"
            >
              <template #prefix><el-icon><Lock /></el-icon></template>
            </el-input>
            <span v-if="capsLock" id="login-caps-lock" class="caps-lock" role="status">
              <el-icon aria-hidden="true"><Warning /></el-icon>大小写锁定已开启
            </span>
          </el-form-item>
          <el-button class="login-submit" native-type="submit" type="primary" size="large" :loading="loginLoading">
            <span>{{ loginLoading ? '登录中' : '登录' }}</span>
            <el-icon v-if="!loginLoading"><ArrowRight /></el-icon>
          </el-button>
        </el-form>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { ArrowRight, Connection, DataLine, Lock, MagicStick, User, Warning } from "@element-plus/icons-vue";
import type { InputInstance } from "element-plus";
import { useRoute, useRouter } from "vue-router";
import { errorMessage, login } from "../api/thesis";
import IndustrialFlow from "../compoents/identity/IndustrialFlow.vue";
import ProductMark from "../compoents/identity/ProductMark.vue";
import ThemeSwitch from "../compoents/identity/ThemeSwitch.vue";

const parallax = reactive({ x: 0, y: 0 });
const capabilities = {
  devices: { key: "devices", name: "设备", icon: Connection, title: "三维设备定位", description: "沿热轧工序查看设备位置、运行状态和关键读数。" },
  data: { key: "data", name: "采样", icon: DataLine, title: "历史采样回放", description: "定位告警发生时刻，对照越限前后的设备曲线。" },
  ai: { key: "ai", name: "分析", icon: MagicStick, title: "AI 分析与证据", description: "结合设备采样、告警和运维知识，查看分析依据。" },
} as const;
const stages = Object.values(capabilities);
const activeStage = ref<keyof typeof capabilities>("data");
const activeCapability = computed(() => capabilities[activeStage.value]);

function moveFlow(event: PointerEvent) {
  if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  parallax.x = Math.round(((event.clientX - bounds.left) / bounds.width - 0.5) * -10);
  parallax.y = Math.round(((event.clientY - bounds.top) / bounds.height - 0.5) * -6);
}

const route = useRoute();
const router = useRouter();
const loginFrom = reactive({ account: "", password: "" });
const loginLoading = ref(false);
const error = ref("");
const accountField = ref<InputInstance>();
const passwordField = ref<InputInstance>();
const capsLock = ref(false);

function readCapsLock(event: KeyboardEvent) {
  capsLock.value = event.getModifierState("CapsLock");
}

async function loginHome() {
  if (loginLoading.value) return;
  error.value = "";
  const account = loginFrom.account.trim();
  if (!account || !loginFrom.password) {
    error.value = "请输入账号和密码。";
    (account ? passwordField.value : accountField.value)?.focus();
    return;
  }

  loginLoading.value = true;
  try {
    await login(account, loginFrom.password);
    const next = route.query.next;
    const safeNext =
      typeof next === "string" &&
      next.startsWith("/") &&
      !next.startsWith("//") &&
      router.resolve(next).path !== "/login";
    await router.replace(safeNext ? next : "/homePage");
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loginLoading.value = false;
  }
}
</script>

<style scoped>
.login {
  --login-edge: clamp(25px, 5.8vw, 92px);
  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
  overflow-x: clip;
  background:
    radial-gradient(ellipse at 26% 42%, #fbfdff, transparent 63%),
    radial-gradient(ellipse at 83% 68%, #dbe6ef 1%, transparent 45%),
    #ecf1f5;
  color: var(--ink);
}
.login-masthead, .login-main {
  width: 100%;
  max-width: 1490px;
  margin-inline: auto;
  padding-inline: var(--login-edge);
}
.login-masthead {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding-block: clamp(20px, 3.4dvh, 37px) 0;
}
.login-brand { display: flex; align-items: center; gap: 11px; }
.login-brand :deep(.product-mark) {
  width: 35px;
  height: 35px;
  border-radius: 9px;
  box-shadow: 0 4px 12px #29476124;
}
.login-brand strong { font-size: 16px; font-weight: 660; letter-spacing: -.01em; }
.masthead-actions { display: flex; align-items: center; gap: 12px; color: var(--muted); font-size: 12px; }

.login-main {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(320px, 370px);
  align-items: center;
  gap: clamp(40px, 7vw, 102px);
  padding-block: 24px 42px;
}
.login-story { min-width: 0; }
.story-copy { position: relative; z-index: 1; }
.story-copy h1 {
  color: #203549;
  font-size: clamp(38px, 3.75vw, 60px);
  font-weight: 740;
  line-height: 1.13;
  letter-spacing: -.052em;
}
.story-copy p { margin-top: 15px; color: #5d7388; font-size: 14px; line-height: 1.6; }
.flow-frame {
  position: relative;
  isolation: isolate;
  width: min(100%, 650px);
  height: clamp(182px, 36dvh, 310px);
  margin: 3px 0 0 -9px;
}
.flow-frame::before {
  content: "";
  position: absolute;
  z-index: -1;
  inset: 18px -8px -4px -8px;
  pointer-events: none;
  background:
    radial-gradient(circle, #7290ae50 0.65px, transparent 0.9px) 0 0 / 17px 17px,
    radial-gradient(ellipse, #cadae86b 0%, transparent 66%);
  mask-image: radial-gradient(ellipse at center, #000 14%, transparent 74%);
}
.flow-frame :deep(.industrial-flow), .flow-frame :deep(svg) { height: 100%; }
.flow-frame :deep(svg) { filter: saturate(.84); }
.flow-frame :deep(.flow-trace) { stroke: #446d95; animation-duration: 900ms; }
.flow-frame :deep(.ground) { animation-duration: 700ms; }

.capability-switch {
  position: relative;
  display: inline-flex;
  gap: 3px;
  padding: 4px;
  border: 1px solid #d3dfe9;
  border-radius: 9px;
  background: #e7eef5a6;
}
.capability-switch button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 13px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #4f657a;
  font-size: 12.5px;
  cursor: pointer;
  transition: background-color var(--motion-fast), color var(--motion-fast), border-color var(--motion-fast);
}
.capability-switch button[aria-pressed="true"] {
  background: #fdfefe;
  border-color: #d4e0eb;
  color: var(--accent-hover);
  font-weight: 650;
  box-shadow: 0 1px 4px #304e6818;
}
.capability-switch button:hover { color: var(--accent-hover); }
.capability-detail {
  width: min(100%, 450px);
  min-height: 61px;
  margin-top: 10px;
  padding: 8px 12px 9px;
  border: 1px solid #d4e0eb;
  border-inline-start: 2px solid #6d8aa4;
  border-radius: 0 8px 8px 0;
  background: #fbfdffb0;
  color: #304e67;
  text-align: start;
}
.capability-detail > div { animation: detail-reveal 210ms var(--ease-out) both; }
.capability-detail strong { display: block; font-size: 13px; font-weight: 680; }
.capability-detail p { margin-top: 4px; color: #546d82; font-size: 12px; line-height: 1.55; }

.login-panel {
  position: relative;
  padding: 32px 29px 29px;
  border: 1px solid #fdfefe;
  border-radius: 15px;
  background: linear-gradient(155deg, #ffffffed, #f7fafde6);
  box-shadow: 0 0 0 1px #c9d7e3ab, 0 18px 42px #3650661c, 0 3px 8px #3650660b;
  animation: panel-reveal 350ms var(--ease-out) both;
}
.login-panel::before {
  content: "";
  position: absolute;
  top: 0;
  left: 29px;
  width: 34px;
  height: 2px;
  border-radius: 0 0 2px 2px;
  background: #ba7849;
}
.login-panel h2 {
  margin-bottom: 24px;
  color: #203549;
  font-size: 28px;
  line-height: 1.2;
  font-weight: 730;
  letter-spacing: -.04em;
}
.login-message { margin-bottom: 15px; border-radius: 7px; }
.login-panel :deep(.el-form-item) { margin-bottom: 17px; }
.login-panel :deep(.el-form-item__label) {
  margin-bottom: 6px;
  color: #334b60;
  font-size: 13px;
  line-height: 1.4;
  font-weight: 620;
}
.login-panel :deep(.el-input__wrapper) {
  min-height: 45px;
  padding-inline: 13px;
  border-radius: 8px;
  background: #f2f6fa;
  box-shadow: 0 0 0 1px #d8e2ec inset;
}
.login-panel :deep(.el-input__wrapper:hover) { box-shadow: 0 0 0 1px #b4c8d9 inset; }
.login-panel :deep(.el-input__wrapper.is-focus) { background: #fff; }
.login-panel :deep(.el-input__prefix) { color: #607d97; margin-inline-end: 3px; }
.login-panel :deep(.el-input__inner) { font-size: 14px; }
.caps-lock { display: inline-flex; align-items: center; gap: 5px; margin-top: 5px; color: #8f5428; font-size: 12px; line-height: 1.5; }
.login-submit {
  --el-button-bg-color: #355a79;
  --el-button-border-color: #355a79;
  --el-button-hover-bg-color: #2d516e;
  --el-button-hover-border-color: #2d516e;
  width: 100%;
  height: 45px;
  margin-top: 4px;
  padding-inline: 15px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 650;
}
.login-submit :deep(> span) { width: 100%; display: flex; justify-content: space-between; align-items: center; }
.login-submit .el-icon { transition: transform var(--motion-fast) var(--ease-out); }
.login-submit:hover .el-icon { transform: translateX(3px); }

html.dark .login {
  background: radial-gradient(ellipse at 24% 39%, #293c50, transparent 62%),
    radial-gradient(ellipse at 84% 62%, #22384b, transparent 48%), var(--page);
}
html.dark .story-copy h1,
html.dark .login-panel h2 { color: var(--ink); }
html.dark .story-copy p,
html.dark .capability-detail p { color: var(--muted); }
html.dark .flow-frame::before {
  background: radial-gradient(circle, #a4bdd94f .65px, transparent .9px) 0 0 / 17px 17px,
    radial-gradient(ellipse, #5290c33b, transparent 66%);
}
html.dark .flow-frame :deep(svg) { filter: saturate(.8) brightness(.91); }
html.dark .flow-frame :deep(.flow-trace) { stroke: #86b5ea; }
html.dark .capability-switch { border-color: var(--border); background: var(--inset); }
html.dark .capability-switch button { color: var(--muted); }
html.dark .capability-switch button[aria-pressed="true"] {
  border-color: var(--border-strong); background: var(--accent-soft); color: var(--ink);
}
html.dark .capability-detail { background: var(--surface); color: var(--ink); border-color: var(--border-strong); }
html.dark .login-panel {
  border-color: var(--border-strong);
  background: linear-gradient(155deg, var(--surface-raised), var(--surface));
  box-shadow: var(--floating-shadow);
}
html.dark .login-panel :deep(.el-form-item__label) { color: var(--el-text-color-regular); }
html.dark .login-panel :deep(.el-input__wrapper) {
  background: var(--inset); box-shadow: 0 0 0 1px var(--border-strong) inset;
}
html.dark .login-panel :deep(.el-input__wrapper:hover) { box-shadow: 0 0 0 1px var(--accent) inset; }
html.dark .login-panel :deep(.el-input__wrapper.is-focus) {
  background: var(--page); box-shadow: 0 0 0 1px var(--accent) inset;
}
html.dark .login-panel :deep(.el-input__prefix) { color: var(--muted); }
html.dark .caps-lock { color: var(--heat); }

@keyframes panel-reveal { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: none; } }
@keyframes detail-reveal { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: none; } }

@media (max-width: 870px) {
  .login-main {
    grid-template-columns: 1fr;
    align-content: center;
    justify-items: center;
    gap: 23px;
    padding-block: 26px 32px;
  }
  .login-story { display: contents; }
  .story-copy { grid-row: 1; text-align: center; }
  .story-copy h1 { font-size: clamp(25px, 5vw, 35px); }
  .story-copy p { margin-top: 9px; font-size: 13px; }
  .flow-frame { display: none; }
  .flow-preview { grid-row: 3; width: min(100%, 370px); }
  .login-panel { grid-row: 2; width: min(100%, 370px); padding: 24px 22px; }
  .login-panel::before { left: 22px; }
  .login-panel h2 { margin-bottom: 20px; font-size: 24px; }
}
@media (prefers-reduced-motion: reduce) {
  .login-panel, .capability-detail > div { animation: none; }
  .flow-frame :deep(.flow-trace), .flow-frame :deep(.ground) { animation: none; }
  .login-submit .el-icon { transition: none; }
}
</style>
