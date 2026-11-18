<template>
  <main class="login" @mousemove="onParallaxMove" @mouseleave="parallax.x = 0; parallax.y = 0">
    <div class="login-light" aria-hidden="true" />
    <header class="login-masthead">
      <div class="login-brand">
        <ProductMark />
        <div><strong>工业智能平台</strong><span>数据管理与 AI 分析</span></div>
      </div>
      <span class="login-context">钢铁制造 <i aria-hidden="true" /> 热轧一线</span>
    </header>

    <div class="login-main">
      <section class="login-story" aria-label="平台能力">
        <div class="story-copy">
          <h1>热轧产线<br />数据工作空间</h1>
          <p>查看设备状态、回放时空演进，或让 AI 追踪异常根因。</p>
        </div>
        <div class="flow-frame"><IndustrialFlow :active="activeStage" :parallax-x="parallax.x" :parallax-y="parallax.y" /></div>
        <div class="capability-switch" role="group" aria-label="了解平台能力">
          <button v-for="stage in stages" :key="stage.key" type="button" :aria-pressed="activeStage === stage.key"
            aria-controls="capability-detail" @click="activeStage = stage.key">
            <el-icon><component :is="stage.icon" /></el-icon>
            <span>{{ stage.name }}</span>
            <span class="stage-dot" aria-hidden="true" />
          </button>
        </div>
        <p id="capability-detail" class="capability-detail" aria-live="polite">{{ stages.find(stage => stage.key === activeStage)?.detail }}</p>
      </section>

      <section class="login-panel" aria-labelledby="login-heading">
        <header class="login-heading">
          <h2 id="login-heading">进入工作空间</h2>
          <p>使用已分配的平台账号登录。</p>
        </header>
        <el-form :model="loginFrom" label-position="top" @submit.prevent="loginHome">
          <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" class="login-message" role="alert" />
          <el-alert v-else-if="route.query.expired" title="会话已过期，请重新登录。" type="warning" show-icon :closable="false" class="login-message" />
          <el-form-item label="账号" for="login-account">
            <el-input id="login-account" v-model="loginFrom.account" autocomplete="username" placeholder="请输入账号" size="large" clearable>
              <template #prefix><el-icon><User /></el-icon></template>
            </el-input>
          </el-form-item>
          <el-form-item label="密码" for="login-password">
            <el-input id="login-password" v-model="loginFrom.password" autocomplete="current-password" placeholder="请输入密码" type="password" size="large" show-password>
              <template #prefix><el-icon><Lock /></el-icon></template>
            </el-input>
          </el-form-item>
          <el-button class="login-submit" native-type="submit" type="primary" size="large" :loading="loginLoading">
            <span>{{ loginLoading ? '正在登录' : '登录平台' }}</span><el-icon v-if="!loginLoading"><ArrowRight /></el-icon>
          </el-button>
        </el-form>
        <div class="login-access"><el-icon><Lock /></el-icon><span>设备与会话按账号权限访问</span></div>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { reactive, ref } from "vue";
import { ArrowRight, Connection, DataLine, Lock, MagicStick, User } from "@element-plus/icons-vue";
import { useRoute, useRouter } from "vue-router";
import { errorMessage, login } from "../api/thesis";

import IndustrialFlow from "../compoents/identity/IndustrialFlow.vue";
import ProductMark from "../compoents/identity/ProductMark.vue";

const activeStage = ref<'devices' | 'data' | 'ai'>('data');
const parallax = reactive({ x: 0, y: 0 });
const stages = [
  { key: 'devices', name: '设备连接', icon: Connection, detail: '从加热炉到层流冷却，完整呈现在线状态与热工负荷。' },
  { key: 'data', name: '数据洞察', icon: DataLine, detail: '沿着 7 天时间线回放演化过程，量化指标越限与相关性。' },
  { key: 'ai', name: '智能分析', icon: MagicStick, detail: '联动设备采样与排查规程，由多智能体输出可核验依据。' },
] as const;

function onParallaxMove(event: MouseEvent) {
  if (window.matchMedia("(max-width: 959px)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const rx = (event.clientX - rect.left) / rect.width - 0.5;
  const ry = (event.clientY - rect.top) / rect.height - 0.5;
  parallax.x = Math.round(rx * -12);
  parallax.y = Math.round(ry * -8);
}

const route = useRoute();
const router = useRouter();
const loginFrom = reactive({ account: "", password: "" });
const loginLoading = ref(false);
const error = ref("");

async function loginHome() {
  if (loginLoading.value) return;
  error.value = "";
  const account = loginFrom.account.trim();
  if (!account || !loginFrom.password) {
    error.value = "请输入账号和密码。";
    return;
  }

  loginLoading.value = true;
  try {
    await login(account, loginFrom.password);
    const next = route.query.next;
    const safeNext = typeof next === "string" && next.startsWith("/") && !next.startsWith("//") &&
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
.login { min-height: 100dvh; position: relative; isolation: isolate; display: flex; flex-direction: column; overflow-x: hidden; overflow-y: auto; background: #edf2f8; color: var(--ink); }
.login::before { content: ""; position: absolute; inset: 0; z-index: -2; background: radial-gradient(ellipse at 74% 38%, #fdfefe 0%, #f1f5fb80 35%, transparent 62%), linear-gradient(135deg, #f5f8fc 0%, #e7eef7 62%, #dde6f3 100%); }
.login::after { content: ""; pointer-events: none; z-index: -1; position: absolute; width: 68vw; height: 68vw; border: 1px solid #b4c1d622; border-radius: 50%; left: -24vw; bottom: -50vw; box-shadow: 0 0 0 95px #c4cede0a, 0 0 0 96px #b4c1d615, 0 0 0 190px #c4cede08, 0 0 0 191px #b4c1d610; }
.login-light { pointer-events: none; position: absolute; z-index: -1; width: 520px; height: 340px; left: -160px; bottom: -50px; background: #e28654; opacity: .16; filter: blur(95px); }
.login-masthead { display: flex; align-items: center; justify-content: space-between; gap: 20px; flex: none; padding: 30px clamp(28px, 5.5vw, 100px) 10px; }
.login-brand { display: flex; align-items: center; gap: 12px; }
.login-brand :deep(.product-mark) { width: 42px; height: 42px; box-shadow: 0 5px 14px #2254b822; border-radius: 12px; }
.login-brand strong { display: block; font-size: 18px; font-weight: 650; letter-spacing: .02em; }
.login-brand span { display: block; font-size: 11px; color: var(--muted); margin-top: 4px; }
.login-context { display: flex; align-items: center; gap: 12px; color: #617089; font-size: 12px; }
.login-context i { width: 3px; height: 3px; border-radius: 50%; background: #b2bdd0; }
.login-main { width: 100%; max-width: 1620px; margin: auto; flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(340px, 390px); align-items: center; gap: clamp(40px, 7vw, 112px); padding: 28px clamp(28px, 7.5vw, 130px) 16px clamp(28px, 5.5vw, 100px); }
.login-story { min-width: 0; align-self: center; }
.story-copy { position: relative; z-index: 2; padding-left: 4px; }
.story-copy h1 { font-size: clamp(40px, 3.8vw, 64px); line-height: 1.24; font-weight: 600; letter-spacing: -.035em; color: #28364d; }
.story-copy p { color: var(--muted); margin-top: 18px; font-size: 14px; line-height: 1.7; }
.flow-frame { margin: -22px -64px -28px -24px; }
.capability-switch { position: relative; display: grid; grid-template-columns: repeat(3, 1fr); max-width: 560px; gap: 4px; border-bottom: 1px solid #c8d3e4; }
.capability-switch button { position: relative; min-height: 46px; padding: 10px 8px; display: flex; align-items: center; gap: 9px; border: 0; background: transparent; color: #687892; cursor: pointer; font-size: 13px; border-radius: 7px 7px 0 0; transition: background 180ms ease, color 180ms ease; }
.capability-switch button .el-icon { font-size: 17px; }
.capability-switch button::after { content: ""; position: absolute; height: 2px; left: 0; bottom: -1px; width: 100%; background: var(--accent); transform: scaleX(0); transform-origin: left; transition: transform 240ms var(--ease-out); }
.capability-switch button[aria-pressed="true"] { color: var(--accent); font-weight: 650; }
.capability-switch button[aria-pressed="true"]::after { transform: scaleX(1); }
.capability-switch button:hover { background: #ffffff66; color: var(--accent); }
.stage-dot { height: 5px; width: 5px; margin-left: auto; border-radius: 50%; background: transparent; }
[aria-pressed="true"] .stage-dot { background: var(--accent); }
.capability-detail { color: #62718a; font-size: 12px; margin: 13px 0 0 8px; line-height: 1.7; min-height: 21px; }
.login-panel { position: relative; padding: 38px 32px 27px; background: #ffffffb8; border: 1px solid #ffffff; border-radius: 24px; box-shadow: 0 30px 70px #4b638b16, 0 4px 12px #4b638b07, inset 0 0 0 1px #f9fbff; backdrop-filter: blur(22px); -webkit-backdrop-filter: blur(22px); animation: panel-reveal 650ms var(--ease-out) both; }
.login-panel::before { content: ""; position: absolute; inset: -9px; z-index: -1; border: 1px solid #ffffff88; border-radius: 32px; pointer-events: none; }
.login-heading { margin-bottom: 27px; }
.login-heading h2 { font-size: 26px; font-weight: 600; letter-spacing: -.025em; line-height: 1.25; }
.login-heading p { margin-top: 9px; color: var(--muted); font-size: 13px; }
.login-message { margin-bottom: 15px; border-radius: 9px; }
.login-panel :deep(.el-form-item) { margin-bottom: 20px; }
.login-panel :deep(.el-form-item__label) { font-weight: 550; font-size: 13px; color: #3f4d64; margin-bottom: 7px; line-height: 20px; }
.login-panel :deep(.el-input__wrapper) { padding-inline: 14px; min-height: 49px; background: #f9fbfdd9; border-radius: 10px; box-shadow: 0 0 0 1px #d5ddeb inset, 0 1px 1px #fff; }
.login-panel :deep(.el-input__wrapper:hover) { box-shadow: 0 0 0 1px #a5b4d3 inset; }
.login-panel :deep(.el-input__wrapper.is-focus) { background: #fff; }
.login-panel :deep(.el-input__prefix) { color: #7788a6; margin-right: 4px; }
.login-panel :deep(.el-input__inner) { font-size: 14px; }
.login-submit { width: 100%; height: 49px; padding-inline: 18px; border-radius: 10px; margin-top: 5px; font-size: 14px; }
.login-submit :deep(>span) { width: 100%; display: flex; justify-content: space-between; }
.login-submit .el-icon { transition: transform 180ms ease; }
.login-submit:hover .el-icon { transform: translateX(3px); }
.login-access { display: flex; align-items: center; justify-content: center; gap: 7px; font-size: 11px; color: #73819a; margin-top: 23px; padding-top: 18px; border-top: 1px solid #dce3ef; }
@keyframes panel-reveal { from { opacity: 0; transform: translateX(14px); } to { opacity: 1; transform: none; } }
@media (min-width: 960px) and (max-height: 740px) { .login { min-height: 600px; } .login-masthead { padding-top: 20px; } .login-main { padding-block: 10px; } .story-copy h1 { font-size: 42px; } .flow-frame { margin-top: -26px; margin-bottom: -38px; } .login-panel { padding-top: 24px; } }
@media (max-width: 1050px) and (min-width: 960px) { .login-main { gap: 35px; padding-right: 40px; } .story-copy h1 { font-size: 38px; } .flow-frame { margin-inline: -50px; } .story-copy p { font-size: 12px; } }
@media (max-width: 959px) { .login { min-height: 700px; } .login-masthead { padding: 24px 28px 10px; } .login-main { grid-template-columns: 1fr; padding: 22px 28px; gap: 24px; flex: none; margin-block: auto; } .login-story { text-align: center; } .story-copy h1 { font-size: 29px; line-height: 1.35; } .story-copy h1 br { display: none; } .story-copy p { margin-top: 10px; font-size: 12px; } .flow-frame, .capability-switch, .capability-detail { display: none; } .login-panel { width: 100%; max-width: 390px; margin-inline: auto; padding: 26px 28px 21px; } .login-heading { margin-bottom: 23px; } .login-heading h2 { font-size: 23px; } }
@media (max-width: 480px) { .login { min-height: 680px; } .login-context { display: none; } .login-masthead { padding-inline: 24px; } .login-main { padding: 24px; gap: 28px; } .story-copy h1 { font-size: 26px; } .story-copy p { font-size: 12px; } .login-panel { padding: 26px 22px 20px; border-radius: 20px; } .login-brand strong { font-size: 17px; } }
@media (max-width: 959px) and (min-height: 740px) {
  .login-main { gap: 18px; }
  .flow-frame { display: block; width: min(295px, 88%); margin: 2px auto -18px; }
}
@media (max-width: 959px) and (max-height: 700px) {
  .login { height: auto; min-height: 100dvh; overflow: visible; }
  .login-main { flex: 1; gap: 16px; }
  .story-copy p { display: none; }
}
@media (prefers-reduced-motion: reduce) { .login-panel { animation: none; } .capability-switch button::after, .login-submit .el-icon { transition: none; } }
</style>
