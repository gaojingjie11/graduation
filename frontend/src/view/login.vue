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
          <p>沿产线查看设备和历史读数，带着告警时段进入 AI 分析。</p>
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
  { key: 'devices', name: '设备连接', icon: Connection, detail: '从加热炉到层流冷却，查看授权设备与末次采样状态。' },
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
.login::before {content:"";position:absolute;inset:0;z-index:-2;background:radial-gradient(ellipse at 30% 48%,#fbfaf3,transparent 70%),linear-gradient(110deg,#ebece4,#dce4e2)}
.login::after {content:"";pointer-events:none;position:absolute;inset:0;z-index:-1;background-image:linear-gradient(#687d8510 1px,transparent 1px),linear-gradient(90deg,#687d8510 1px,transparent 1px);background-size:48px 48px;mask-image:linear-gradient(90deg,black,transparent 82%)}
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
.story-copy h1 { font-size: clamp(40px, 3.8vw, 64px); line-height: 1.24; font-weight: 600; letter-spacing: -.035em; color: #243b40; }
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
.login-panel {position:relative;padding:38px 32px 27px;background:linear-gradient(145deg,#2e444c,#192c34 75%);color:#edf4f2;border:1px solid #47616a;border-radius:6px 22px 6px 6px;box-shadow:0 18px 40px #24383c24;animation:panel-reveal 480ms var(--ease-out) both}
.login-panel::before {content:"";position:absolute;left:32px;top:-1px;width:54px;height:3px;background:#e2a16c}
.login-heading { margin-bottom: 27px; }
.login-heading h2 { font-size: 26px; font-weight: 600; letter-spacing: -.025em; line-height: 1.25; }
.login-heading p { margin-top: 9px; color: #c0d0d0; font-size: 13px; }
.login-message { margin-bottom: 15px; border-radius: 9px; }
.login-panel :deep(.el-form-item) { margin-bottom: 20px; }
.login-panel :deep(.el-form-item__label) { font-weight: 550; font-size: 13px; color: #d9e4e2; margin-bottom: 7px; line-height: 20px; }
.login-panel :deep(.el-input__wrapper) { padding-inline: 14px; min-height: 49px; background: #f0f5f3; border-radius: 10px; box-shadow: 0 0 0 1px #d5ddeb inset, 0 1px 1px #fff; }
.login-panel :deep(.el-input__wrapper:hover) { box-shadow: 0 0 0 1px #a5b4d3 inset; }
.login-panel :deep(.el-input__wrapper.is-focus) { background: #fff; }
.login-panel :deep(.el-input__prefix) { color: #7788a6; margin-right: 4px; }
.login-panel :deep(.el-input__inner) { font-size: 14px; }
.login-submit { width: 100%; height: 49px; padding-inline: 18px; border-radius: 10px; margin-top: 5px; font-size: 14px; }
.login-submit :deep(>span) { width: 100%; display: flex; justify-content: space-between; }
.login-submit .el-icon { transition: transform 180ms ease; }
.login-submit:hover .el-icon { transform: translateX(3px); }
.login-access { display: flex; align-items: center; justify-content: center; gap: 7px; font-size: 11px; color: #bfd0d0; margin-top: 23px; padding-top: 18px; border-top: 1px solid #4b6269; }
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
@media (min-width:960px){
  .flow-frame{margin:0 0 -4px -10px}
  .flow-frame :deep(svg){height:clamp(190px,39dvh,370px);overflow:hidden}
}
@media (prefers-reduced-motion: reduce) { .login-panel { animation: none; } .capability-switch button::after, .login-submit .el-icon { transition: none; } }
</style>
