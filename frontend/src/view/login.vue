<template>
  <main
    class="login-stage"
    @pointermove="onStageMove"
    @pointerleave="onStageLeave"
  >
    <!-- Layer 0: Apple-Style Sculpted Silk Light Waves & Optical Aperture Arcs -->
    <div ref="waveLayer" class="silk-backdrop" aria-hidden="true">
      <svg class="silk-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none">
        <defs>
          <linearGradient id="login-silk-warm" x1="0%" y1="95%" x2="100%" y2="8%">
            <stop class="silk-warm-a" offset="0%" />
            <stop class="silk-warm-b" offset="48%" />
            <stop class="silk-warm-c" offset="100%" />
          </linearGradient>
          <linearGradient id="login-silk-cool" x1="12%" y1="0%" x2="88%" y2="100%">
            <stop class="silk-cool-a" offset="0%" />
            <stop class="silk-cool-b" offset="54%" />
            <stop class="silk-cool-c" offset="100%" />
          </linearGradient>
          <linearGradient id="login-crest-line" x1="4%" y1="82%" x2="96%" y2="18%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
            <stop class="crest-mid" offset="40%" />
            <stop class="crest-warm" offset="70%" />
            <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
          </linearGradient>
          <filter id="login-cloud-blur" x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="46" />
          </filter>
        </defs>

        <!-- Soft Studio Ambient Light Pools -->
        <ellipse class="ambient-cloud-warm" cx="350" cy="680" rx="430" ry="250" filter="url(#login-cloud-blur)" />
        <ellipse class="ambient-cloud-cool" cx="1090" cy="240" rx="460" ry="270" filter="url(#login-cloud-blur)" />

        <!-- Sculpted Silk Fold 1 -->
        <path
          d="M-120,740 C230,785 410,275 810,330 C1130,374 1270,115 1560,155 L1560,980 L-120,980 Z"
          fill="url(#login-silk-warm)"
        />
        <path
          d="M-120,740 C230,785 410,275 810,330 C1130,374 1270,115 1560,155"
          stroke="url(#login-crest-line)"
          stroke-width="1.8"
        />

        <!-- Sculpted Silk Fold 2 -->
        <path
          d="M-90,205 C280,105 510,530 925,472 C1195,434 1340,615 1560,575 L1560,-80 L-90,-80 Z"
          fill="url(#login-silk-cool)"
        />
        <path
          d="M-90,205 C280,105 510,530 925,472 C1195,434 1340,615 1560,575"
          stroke="url(#login-crest-line)"
          stroke-width="1.35"
          opacity="0.78"
        />

        <!-- Clean Solid Optical Aperture Rings -->
        <circle class="aperture-ring-inner" cx="720" cy="450" r="295" stroke-width="1" />
        <circle class="aperture-ring-outer" cx="720" cy="450" r="435" stroke-width="0.9" />
      </svg>
    </div>

    <!-- Layer 1: Calm Depth-of-Field Peripheral Telemetry Micro-Crystals (Background A) -->
    <div class="peripheral-crystals" aria-hidden="true">
      <div ref="pillFurnace" class="crystal-pill crystal-furnace">
        <span class="ember-dot" />
        <div class="crystal-copy">
          <strong>步进加热炉 #1</strong>
          <span class="mono">1,215 °C · 板坯在炉均热</span>
        </div>
      </div>

      <div ref="pillMill" class="crystal-pill crystal-mill">
        <svg class="crystal-wave" width="42" height="20" viewBox="0 0 42 20" fill="none">
          <path
            d="M1 13.5h8l4.2-8.5 5.3 11.5 5.4-9.5 4.1 6.5h13"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <div class="crystal-copy">
          <strong>精轧机组 F1–F7</strong>
          <span class="mono">轧制力时序平稳</span>
        </div>
      </div>

      <div ref="pillSecurity" class="crystal-pill crystal-security">
        <span class="shield-badge">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="11" width="16" height="9" rx="2.5" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
        </span>
        <div class="crystal-copy">
          <strong>格密码受控域</strong>
          <span class="mono">CP-ABE 策略在线</span>
        </div>
      </div>
    </div>

    <!-- Top Studio Masthead -->
    <header class="stage-masthead">
      <div class="masthead-brand">
        <ProductMark class="masthead-mark" />
        <strong>热轧智维</strong>
        <span class="masthead-sep" aria-hidden="true" />
        <span class="masthead-tag mono">HSM-01 · 热轧一线</span>
      </div>
      <ThemeSwitch />
    </header>

    <!-- Layer 2: Apple-Style Liquid Glass / Titanium Access Pass -->
    <section
      class="pass-perspective"
      aria-labelledby="login-heading"
    >
      <div
        ref="cardWrap"
        class="apple-pass-wrap"
        :class="{ 'is-shaking': shaking, 'is-launching': loginLoading }"
        @pointerenter="onCardEnter"
        @pointermove="onCardMove"
        @pointerleave="onCardLeave"
      >
        <div ref="cardBody" class="apple-pass">
          <!-- Cursor-Tracking Surface Specular Glare & Titanium Foil Band -->
          <div ref="glareLayer" class="pass-glare" aria-hidden="true" />
          <div ref="foilLayer" class="pass-foil" aria-hidden="true" />
          <!-- Cursor-Tracking 1.5px Specular Rim Highlight -->
          <div ref="rimLayer" class="pass-rim" aria-hidden="true" />

          <!-- Machined Lanyard Aperture Slot -->
          <div class="lanyard-aperture" aria-hidden="true" />

          <!-- Apple-Style Glossy App Squircle & Clean Display Header -->
          <div class="pass-header">
            <div class="app-squircle" aria-hidden="true">
              <span class="squircle-gloss" />
              <ProductMark class="squircle-icon" />
            </div>
            <h1 id="login-heading">通行验证</h1>
            <p class="pass-subtitle">使用平台账号解锁一线智能运维工作台</p>
          </div>

          <!-- Feedback Banner (Error or Expired Session) -->
          <div
            v-if="error"
            class="pass-notice is-error"
            role="alert"
          >
            <el-icon aria-hidden="true"><Warning /></el-icon>
            <span>{{ error }}</span>
          </div>
          <div
            v-else-if="route.query.expired"
            class="pass-notice is-warn"
            role="status"
          >
            <el-icon aria-hidden="true"><Warning /></el-icon>
            <span>会话已过期，请重新登录。</span>
          </div>

          <!-- Apple iCloud-Style Unified Two-Row Frosted Input Stack -->
          <form class="pass-form" novalidate @submit.prevent="loginHome">
            <div
              class="apple-input-stack"
              :class="{
                'focus-account': focusedField === 'account',
                'focus-password': focusedField === 'password',
              }"
            >
              <label class="stack-row" for="login-account">
                <span class="sr-only">账号</span>
                <el-icon class="row-icon" aria-hidden="true"><User /></el-icon>
                <input
                  id="login-account"
                  ref="accountInput"
                  v-model="loginFrom.account"
                  type="text"
                  name="username"
                  autocomplete="username"
                   spellcheck="false"
                  placeholder="账号"
                  aria-label="账号"
                  @focus="setFocus('account')"
                  @blur="clearFocus('account')"
                />
                <button
                  v-if="loginFrom.account"
                  type="button"
                  class="icon-action"
                  aria-label="清空账号"
                  tabindex="-1"
                  @click="clearAccount"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm3.7 12.3a1 1 0 0 1-1.4 1.4L12 13.4l-2.3 2.3a1 1 0 0 1-1.4-1.4L10.6 12 8.3 9.7a1 1 0 0 1 1.4-1.4L12 10.6l2.3-2.3a1 1 0 0 1 1.4 1.4L13.4 12Z" />
                  </svg>
                </button>
              </label>

              <div class="stack-divider" aria-hidden="true" />

              <label class="stack-row" for="login-password">
                <span class="sr-only">密码</span>
                <el-icon class="row-icon" aria-hidden="true"><Lock /></el-icon>
                <input
                  id="login-password"
                  ref="passwordInput"
                  v-model="loginFrom.password"
                  :type="showPassword ? 'text' : 'password'"
                  name="current-password"
                  autocomplete="current-password"
                  placeholder="密码"
                  aria-label="密码"
                  :aria-describedby="capsLock ? 'login-caps-lock' : undefined"
                  @focus="setFocus('password')"
                  @blur="onPasswordBlur"
                  @keydown="readCapsLock"
                  @keyup="readCapsLock"
                />
                <button
                  v-if="loginFrom.password"
                  type="button"
                  class="icon-action"
                  :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                  tabindex="-1"
                  @click="showPassword = !showPassword"
                >
                  <el-icon><component :is="showPassword ? Hide : View" /></el-icon>
                </button>
              </label>
            </div>

            <div v-if="capsLock" id="login-caps-lock" class="caps-hint" role="status">
              <el-icon aria-hidden="true"><Warning /></el-icon>
              <span>大小写锁定已开启</span>
            </div>

            <button
              class="apple-submit"
              type="submit"
              :disabled="loginLoading"
            >
              <span>{{ loginLoading ? "正在核验通行凭证…" : "进入工作台" }}</span>
              <el-icon v-if="!loginLoading" class="submit-arrow" aria-hidden="true"><ArrowRight /></el-icon>
            </button>
          </form>

          <!-- Subtle Pass Footer -->
          <footer class="pass-footer">
            <span class="status-dot" :class="{ ready: isReady }" aria-hidden="true" />
            <span>{{ statusCaption }}</span>
          </footer>
        </div>
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ArrowRight, Hide, Lock, User, View, Warning } from "@element-plus/icons-vue";
import { useRoute, useRouter } from "vue-router";
import { errorMessage, login } from "../api/thesis";
import ProductMark from "../compoents/identity/ProductMark.vue";
import ThemeSwitch from "../compoents/identity/ThemeSwitch.vue";
import { workbenchTheme } from "../utils/workbenchTheme";

const route = useRoute();
const router = useRouter();

const loginFrom = reactive({ account: "", password: "" });
const loginLoading = ref(false);
const error = ref("");
const showPassword = ref(false);
const capsLock = ref(false);
const shaking = ref(false);
const focusedField = ref<"none" | "account" | "password">("none");

const accountInput = ref<HTMLInputElement>();
const passwordInput = ref<HTMLInputElement>();

const waveLayer = ref<HTMLDivElement>();
const pillFurnace = ref<HTMLDivElement>();
const pillMill = ref<HTMLDivElement>();
const pillSecurity = ref<HTMLDivElement>();
const cardWrap = ref<HTMLDivElement>();
const cardBody = ref<HTMLDivElement>();
const glareLayer = ref<HTMLDivElement>();
const foilLayer = ref<HTMLDivElement>();
const rimLayer = ref<HTMLDivElement>();

const isNight = computed(() => workbenchTheme.value === "dark");
const isReady = computed(() => loginFrom.account.trim().length > 0 && loginFrom.password.length > 0);
const statusCaption = computed(() => {
  if (loginLoading.value) return "凭证核验通过 · 正在切入三维车间";
  if (isReady.value) return "通行凭证就绪 · 按回车进入";
  return "三维产线 · 时序回放 · 受控智能分析";
});

// Damped spring state — low-jitter peripheral parallax + pronounced, silky card tilt & glare
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let stageTargetX = 0;
let stageTargetY = 0;
let stageX = 0;
let stageY = 0;

let cardHovering = false;
let tiltTargetX = 0; // -1 .. 1 across card width
let tiltTargetY = 0; // -1 .. 1 across card height
let tiltX = 0;
let tiltY = 0;

let glareTargetX = 50;
let glareTargetY = 14;
let glareX = 50;
let glareY = 14;

let rafId = 0;
let lastMs = 0;
let shakeTimer: number | undefined;

function setFocus(field: "account" | "password") {
  focusedField.value = field;
  wakeSpring();
}

function clearFocus(field: "account" | "password") {
  if (focusedField.value === field) {
    focusedField.value = "none";
    wakeSpring();
  }
}

function onPasswordBlur() {
  capsLock.value = false;
  clearFocus("password");
}

function clearAccount() {
  loginFrom.account = "";
  accountInput.value?.focus();
}

function readCapsLock(event: KeyboardEvent) {
  capsLock.value = event.getModifierState("CapsLock");
}

function triggerShake() {
  shaking.value = false;
  window.clearTimeout(shakeTimer);
  requestAnimationFrame(() => {
    shaking.value = true;
    shakeTimer = window.setTimeout(() => {
      shaking.value = false;
    }, 380);
  });
}

function onStageMove(event: PointerEvent) {
  if (event.pointerType !== "mouse" || reducedMotion.matches) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  stageTargetX = ((event.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
  stageTargetY = ((event.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
  wakeSpring();
}

function onStageLeave() {
  stageTargetX = 0;
  stageTargetY = 0;
  onCardLeave();
  wakeSpring();
}

function onCardEnter(event: PointerEvent) {
  if (event.pointerType !== "mouse" || reducedMotion.matches) return;
  cardHovering = true;
  onCardMove(event);
}

function onCardMove(event: PointerEvent) {
  if (event.pointerType !== "mouse" || reducedMotion.matches || !cardWrap.value) return;
  cardHovering = true;
  const r = cardWrap.value.getBoundingClientRect();
  const nx = ((event.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2;
  const ny = ((event.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2;
  tiltTargetX = Math.max(-1, Math.min(1, nx));
  tiltTargetY = Math.max(-1, Math.min(1, ny));
  glareTargetX = Math.max(-15, Math.min(115, ((event.clientX - r.left) / Math.max(1, r.width)) * 100));
  glareTargetY = Math.max(-15, Math.min(115, ((event.clientY - r.top) / Math.max(1, r.height)) * 100));
  wakeSpring();
}

function onCardLeave() {
  cardHovering = false;
  tiltTargetX = 0;
  tiltTargetY = 0;
  glareTargetX = 50;
  glareTargetY = 14;
  wakeSpring();
}

function paintVisuals() {
  const dark = isNight.value;
  const typing = focusedField.value !== "none";
  // Calm down physical tilt while typing so inputs feel rock-solid, full expressive tilt on hover
  const maxDegY = typing ? 2.6 : 10.5;
  const maxDegX = typing ? 2.2 : 9.5;
  const rotY = tiltX * maxDegY;
  const rotX = -tiltY * maxDegX;
  const lift = cardHovering && !typing ? 1.015 : 1;

  if (cardWrap.value) {
    cardWrap.value.style.transform =
      Math.abs(rotX) < 0.02 && Math.abs(rotY) < 0.02 && lift === 1
        ? "none"
        : `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale3d(${lift}, ${lift}, 1)`;
  }

  if (cardBody.value) {
    const sx = -tiltX * 20;
    const sy = 28 - tiltY * 14;
    cardBody.value.style.boxShadow = dark
      ? `${sx.toFixed(1)}px ${sy.toFixed(1)}px 62px rgba(0, 0, 0, 0.62), 0 4px 14px rgba(0, 0, 0, 0.36)`
      : `${sx.toFixed(1)}px ${sy.toFixed(1)}px 56px rgba(22, 44, 70, 0.15), 0 4px 14px rgba(22, 44, 70, 0.05)`;
  }

  if (glareLayer.value) {
    glareLayer.value.style.opacity = cardHovering ? "1" : "0.28";
    glareLayer.value.style.background = dark
      ? `radial-gradient(280px circle at ${glareX.toFixed(1)}% ${glareY.toFixed(1)}%, rgba(210, 236, 255, 0.28) 0%, rgba(125, 182, 240, 0.09) 44%, transparent 72%)`
      : `radial-gradient(280px circle at ${glareX.toFixed(1)}% ${glareY.toFixed(1)}%, rgba(255, 255, 255, 0.96) 0%, rgba(255, 255, 255, 0.38) 40%, transparent 72%)`;
  }

  if (foilLayer.value) {
    const band = 50 + (tiltX + tiltY) * 30;
    foilLayer.value.style.opacity = cardHovering ? "1" : "0";
    foilLayer.value.style.background = dark
      ? `linear-gradient(118deg, transparent ${band - 25}%, rgba(255, 255, 255, 0.09) ${band - 5}%, rgba(255, 198, 155, 0.07) ${band + 6}%, transparent ${band + 25}%)`
      : `linear-gradient(118deg, transparent ${band - 25}%, rgba(255, 255, 255, 0.68) ${band - 5}%, rgba(210, 234, 255, 0.34) ${band + 6}%, transparent ${band + 25}%)`;
  }

  if (rimLayer.value) {
    rimLayer.value.style.background = dark
      ? `radial-gradient(240px circle at ${glareX.toFixed(1)}% ${glareY.toFixed(1)}%, rgba(238, 248, 255, 0.92) 0%, rgba(155, 204, 250, 0.26) 50%, rgba(255, 255, 255, 0.09) 100%)`
      : `radial-gradient(240px circle at ${glareX.toFixed(1)}% ${glareY.toFixed(1)}%, rgba(255, 255, 255, 1) 0%, rgba(115, 172, 224, 0.5) 46%, rgba(255, 255, 255, 0.72) 100%)`;
  }

  // Subtle, steady multi-plane parallax (low amplitude = zero floaty jitter)
  if (waveLayer.value) {
    waveLayer.value.style.transform = `translate3d(${(-stageX * 5.5).toFixed(2)}px, ${(-stageY * 4).toFixed(2)}px, 0)`;
  }
  if (pillFurnace.value) {
    pillFurnace.value.style.transform = `translate3d(${(-stageX * 8).toFixed(2)}px, ${(-stageY * 6).toFixed(2)}px, 0)`;
  }
  if (pillMill.value) {
    pillMill.value.style.transform = `translate3d(${(-stageX * 10).toFixed(2)}px, ${(-stageY * 7.5).toFixed(2)}px, 0)`;
  }
  if (pillSecurity.value) {
    pillSecurity.value.style.transform = `translate3d(${(-stageX * 7).toFixed(2)}px, ${(-stageY * 5.5).toFixed(2)}px, 0)`;
  }
}

function stepSpring(now: number) {
  rafId = 0;
  const dt = Math.min(0.05, Math.max(0.004, (now - lastMs) / 1000));
  lastMs = now;

  const kStage = 1 - Math.exp(-dt * 5.5);
  const kCard = 1 - Math.exp(-dt * 8.0);
  const kGlare = 1 - Math.exp(-dt * 11.5);

  stageX += (stageTargetX - stageX) * kStage;
  stageY += (stageTargetY - stageY) * kStage;
  tiltX += (tiltTargetX - tiltX) * kCard;
  tiltY += (tiltTargetY - tiltY) * kCard;
  glareX += (glareTargetX - glareX) * kGlare;
  glareY += (glareTargetY - glareY) * kGlare;

  paintVisuals();

  const settled =
    Math.abs(stageTargetX - stageX) < 0.0015 &&
    Math.abs(stageTargetY - stageY) < 0.0015 &&
    Math.abs(tiltTargetX - tiltX) < 0.0015 &&
    Math.abs(tiltTargetY - tiltY) < 0.0015 &&
    Math.abs(glareTargetX - glareX) < 0.05 &&
    Math.abs(glareTargetY - glareY) < 0.05;

  if (!settled) {
    rafId = requestAnimationFrame(stepSpring);
  }
}

function wakeSpring() {
  if (reducedMotion.matches) {
    paintVisuals();
    return;
  }
  if (!rafId) {
    lastMs = performance.now();
    rafId = requestAnimationFrame(stepSpring);
  }
}

watch(isNight, () => paintVisuals(), { flush: "sync" });

onMounted(() => {
  paintVisuals();
});

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId);
  window.clearTimeout(shakeTimer);
});

async function loginHome() {
  if (loginLoading.value) return;
  error.value = "";
  const account = loginFrom.account.trim();
  if (!account || !loginFrom.password) {
    error.value = "请输入账号和密码。";
    triggerShake();
    (account ? passwordInput.value : accountInput.value)?.focus();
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
    triggerShake();
  } finally {
    loginLoading.value = false;
  }
}
</script>

<style scoped>
.login-stage {
  position: relative;
  box-sizing: border-box;
  display: grid;
  place-items: center;
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  padding: 72px 20px 28px;
  background: radial-gradient(ellipse 90% 80% at 50% 0%, #f9fcff 0%, #e4edf6 84%);
  color: var(--ink);
  isolation: isolate;
}
html.dark .login-stage {
  background: radial-gradient(ellipse 90% 80% at 50% 0%, #19283c 0%, #0b121c 82%);
}

/* ================= Layer 0: Sculpted Silk Light Backdrop ================= */
.silk-backdrop {
  position: absolute;
  inset: -24px;
  z-index: 0;
  pointer-events: none;
  will-change: transform;
}
.silk-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.silk-warm-a { stop-color: #f49c60; stop-opacity: 0.36; }
.silk-warm-b { stop-color: #6396ca; stop-opacity: 0.3; }
.silk-warm-c { stop-color: #bfd8f0; stop-opacity: 0.1; }

.silk-cool-a { stop-color: #487bb0; stop-opacity: 0.26; }
.silk-cool-b { stop-color: #8eb7de; stop-opacity: 0.2; }
.silk-cool-c { stop-color: #f1a470; stop-opacity: 0.22; }

.crest-mid { stop-color: #ffffff; stop-opacity: 0.72; }
.crest-warm { stop-color: #ffd7ba; stop-opacity: 0.48; }

.ambient-cloud-warm { fill: #eb9458; fill-opacity: 0.2; }
.ambient-cloud-cool { fill: #4c82b8; fill-opacity: 0.2; }

.aperture-ring-inner { stroke: #ffffff; stroke-opacity: 0.46; }
.aperture-ring-outer { stroke: #ffffff; stroke-opacity: 0.26; }

html.dark .silk-warm-a { stop-color: #df7938; stop-opacity: 0.3; }
html.dark .silk-warm-b { stop-color: #3a6fa4; stop-opacity: 0.3; }
html.dark .silk-warm-c { stop-color: #6ea2d4; stop-opacity: 0.08; }
html.dark .silk-cool-a { stop-color: #295682; stop-opacity: 0.32; }
html.dark .silk-cool-b { stop-color: #5483b2; stop-opacity: 0.18; }
html.dark .silk-cool-c { stop-color: #d87a3d; stop-opacity: 0.22; }
html.dark .crest-mid { stop-color: #cde4fb; stop-opacity: 0.36; }
html.dark .crest-warm { stop-color: #ffbe92; stop-opacity: 0.28; }
html.dark .ambient-cloud-warm { fill: #d87432; fill-opacity: 0.18; }
html.dark .ambient-cloud-cool { fill: #35689c; fill-opacity: 0.22; }
html.dark .aperture-ring-inner { stroke: #9ac7f5; stroke-opacity: 0.12; }
html.dark .aperture-ring-outer { stroke: #9ac7f5; stroke-opacity: 0.07; }

/* ========= Layer 1: Peripheral Frosted Telemetry Micro-Crystals ========= */
.peripheral-crystals {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}

.crystal-pill {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: 11px;
  padding: 10px 15px;
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.58);
  border: 1px solid rgba(255, 255, 255, 0.88);
  box-shadow: 0 14px 34px rgba(24, 46, 72, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(20px) saturate(1.25);
  -webkit-backdrop-filter: blur(20px) saturate(1.25);
  will-change: transform;
}
html.dark .crystal-pill {
  background: rgba(21, 34, 50, 0.54);
  border-color: rgba(180, 215, 250, 0.14);
  box-shadow: 0 16px 36px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

.crystal-furnace { left: clamp(5%, 10vw, 15%); top: 23%; }
.crystal-mill { left: clamp(7%, 12vw, 17%); bottom: 18%; }
.crystal-security { right: clamp(6%, 11vw, 16%); top: 54%; }

.crystal-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.crystal-copy strong {
  font-size: 12.5px;
  font-weight: 640;
  letter-spacing: -0.01em;
  color: var(--ink);
}
.crystal-copy span {
  font-size: 11px;
  color: var(--muted);
}

.ember-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #e67e35;
  box-shadow: 0 0 10px rgba(230, 126, 53, 0.72);
  flex: none;
}
.crystal-wave {
  color: var(--accent);
  flex: none;
}
.shield-badge {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--accent);
  flex: none;
}

/* ========================= Top Studio Masthead ========================= */
.stage-masthead {
  position: absolute;
  top: 0;
  inset-inline: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px clamp(20px, 3vw, 40px);
}
.masthead-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.masthead-mark {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  box-shadow: 0 4px 12px rgba(25, 48, 74, 0.14);
}
.masthead-brand strong {
  font-size: 14.5px;
  font-weight: 680;
  letter-spacing: -0.02em;
}
.masthead-sep {
  width: 1px;
  height: 13px;
  background: var(--border-strong);
}
.masthead-tag {
  font-size: 11.5px;
  color: var(--muted);
}

/* ============== Layer 2: Apple-Style Liquid Glass Pass ============== */
.pass-perspective {
  position: relative;
  z-index: 5;
  perspective: 1050px;
  width: min(100%, 384px);
}

.apple-pass-wrap {
  transform-style: preserve-3d;
  will-change: transform;
  animation: pass-enter 440ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@keyframes pass-enter {
  from {
    opacity: 0;
    transform: translate3d(0, 14px, 0) scale(0.985);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.apple-pass-wrap.is-launching {
  transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms ease;
  transform: scale3d(1.03, 1.03, 1) !important;
}

.apple-pass-wrap.is-shaking .apple-pass {
  animation: macos-shake 360ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
}
@keyframes macos-shake {
  15%, 85% { transform: translate3d(-4px, 0, 0); }
  30%, 70% { transform: translate3d(5px, 0, 0); }
  50% { transform: translate3d(-6px, 0, 0); }
}

.apple-pass {
  position: relative;
  padding: 18px 30px 24px;
  border-radius: 30px;
  background: linear-gradient(165deg, rgba(255, 255, 255, 0.86) 0%, rgba(244, 248, 253, 0.78) 100%);
  backdrop-filter: blur(32px) saturate(1.4);
  -webkit-backdrop-filter: blur(32px) saturate(1.4);
  overflow: hidden;
  isolation: isolate;
}
html.dark .apple-pass {
  background: linear-gradient(165deg, rgba(30, 45, 65, 0.8) 0%, rgba(16, 25, 38, 0.86) 100%);
}

/* Specular Glare, Iridescent Foil, and Masked 1.5px Rim */
.pass-glare,
.pass-foil {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  transition: opacity 220ms ease;
}
.pass-rim {
  position: absolute;
  inset: 0;
  z-index: 2;
  border-radius: inherit;
  padding: 1.5px;
  pointer-events: none;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
}

/* Machined Lanyard Aperture Slot */
.lanyard-aperture {
  position: relative;
  z-index: 1;
  width: 52px;
  height: 9px;
  margin: 0 auto 20px;
  border-radius: 999px;
  background: rgba(210, 222, 236, 0.72);
  box-shadow:
    inset 0 2px 4px rgba(24, 45, 68, 0.18),
    0 1px 0 rgba(255, 255, 255, 0.95);
}
html.dark .lanyard-aperture {
  background: rgba(9, 15, 24, 0.82);
  box-shadow:
    inset 0 2px 4px rgba(0, 0, 0, 0.68),
    0 1px 0 rgba(255, 255, 255, 0.12);
}

/* Header & Glossy App Squircle */
.pass-header {
  position: relative;
  z-index: 1;
  text-align: center;
  margin-bottom: 22px;
}
.app-squircle {
  position: relative;
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  margin: 0 auto 14px;
  border-radius: 15px;
  background: linear-gradient(180deg, #5282b0 0%, #2b4f73 100%);
  box-shadow:
    0 12px 24px rgba(40, 74, 108, 0.26),
    inset 0 1px 0.5px rgba(255, 255, 255, 0.55);
  overflow: hidden;
}
html.dark .app-squircle {
  box-shadow:
    0 12px 26px rgba(0, 0, 0, 0.44),
    inset 0 1px 0.5px rgba(255, 255, 255, 0.45);
}
.squircle-gloss {
  position: absolute;
  inset: 0 0 50% 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.32), rgba(255, 255, 255, 0));
  pointer-events: none;
}
.squircle-icon {
  width: 34px;
  height: 34px;
  border-radius: 9px;
}

.pass-header h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 720;
  line-height: 1.2;
  letter-spacing: -0.035em;
  color: var(--ink);
}
.pass-subtitle {
  margin: 5px 0 0;
  font-size: 13px;
  color: var(--muted);
}

/* Inline Alert Pill */
.pass-notice {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  margin-bottom: 14px;
  border-radius: 12px;
  font-size: 12.5px;
  line-height: 1.4;
}
.pass-notice.is-error {
  background: rgba(214, 69, 69, 0.1);
  border: 1px solid rgba(214, 69, 69, 0.24);
  color: #c93b3b;
}
html.dark .pass-notice.is-error {
  background: rgba(235, 92, 92, 0.14);
  border-color: rgba(235, 92, 92, 0.28);
  color: #ff9c9c;
}
.pass-notice.is-warn {
  background: rgba(217, 130, 43, 0.11);
  border: 1px solid rgba(217, 130, 43, 0.25);
  color: #b46418;
}
html.dark .pass-notice.is-warn {
  background: rgba(235, 152, 68, 0.14);
  color: #ffc58b;
}

/* Apple iCloud-Style Unified Input Stack */
.pass-form {
  position: relative;
  z-index: 1;
}

.apple-input-stack {
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.76);
  border: 1px solid rgba(36, 64, 94, 0.11);
  box-shadow:
    0 2px 10px rgba(24, 45, 68, 0.03),
    inset 0 1px 0 rgba(255, 255, 255, 0.95);
  overflow: hidden;
  transition: border-color 180ms ease, box-shadow 180ms ease, background-color 180ms ease;
}
html.dark .apple-input-stack {
  background: rgba(10, 17, 27, 0.64);
  border-color: rgba(185, 218, 250, 0.14);
  box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.36);
}

.apple-input-stack.focus-account,
.apple-input-stack.focus-password {
  border-color: var(--accent);
  box-shadow:
    0 0 0 3.5px color-mix(in srgb, var(--accent) 18%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.5);
}

.stack-row {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 48px;
  padding: 0 14px;
  cursor: text;
}
.stack-divider {
  height: 1px;
  margin-inline: 14px;
  background: rgba(36, 64, 94, 0.085);
}
html.dark .stack-divider {
  background: rgba(185, 218, 250, 0.1);
}

.row-icon {
  font-size: 16px;
  color: var(--muted);
  opacity: 0.78;
  flex: none;
  transition: color 160ms ease, opacity 160ms ease;
}
.focus-account .stack-row:first-child .row-icon,
.focus-password .stack-row:last-child .row-icon {
  color: var(--accent);
  opacity: 1;
}

.stack-row input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: none;
  padding: 0;
  background: transparent;
  color: var(--ink);
  font-size: 14.5px;
  font-family: inherit;
}
.stack-row input::placeholder {
  color: var(--muted);
  opacity: 0.68;
}
.stack-row input:-webkit-autofill,
.stack-row input:-webkit-autofill:hover,
.stack-row input:-webkit-autofill:focus {
  -webkit-text-fill-color: var(--ink);
  transition: background-color 99999s ease-in-out 0s;
}

.icon-action {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  opacity: 0.72;
  transition: opacity 150ms ease, background-color 150ms ease;
}
.icon-action:hover {
  opacity: 1;
  background: color-mix(in srgb, var(--ink) 7%, transparent);
}

.caps-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 8px;
  color: var(--heat);
  font-size: 12px;
}

/* Apple Glossy Pill Action Button */
.apple-submit {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  height: 46px;
  margin-top: 16px;
  padding: 0 20px;
  border: 0;
  border-radius: 15px;
  background: linear-gradient(180deg, #4372a0 0%, #2b4e70 100%);
  box-shadow:
    0 10px 22px rgba(40, 74, 108, 0.26),
    inset 0 1px 0 rgba(255, 255, 255, 0.34);
  color: #ffffff;
  font-size: 14.5px;
  font-weight: 640;
  letter-spacing: -0.01em;
  cursor: pointer;
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), filter 160ms ease, box-shadow 160ms ease;
}
html.dark .apple-submit {
  background: linear-gradient(180deg, #4e82b6 0%, #345e88 100%);
  box-shadow:
    0 10px 24px rgba(0, 0, 0, 0.38),
    inset 0 1px 0 rgba(255, 255, 255, 0.34);
}
.apple-submit:hover:not(:disabled) {
  filter: brightness(1.05);
}
.apple-submit:active:not(:disabled) {
  transform: scale(0.986);
}
.apple-submit:disabled {
  opacity: 0.75;
  cursor: progress;
}
.submit-arrow {
  font-size: 15px;
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.apple-submit:hover:not(:disabled) .submit-arrow {
  transform: translateX(3px);
}

/* Footer Whisper */
.pass-footer {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid rgba(36, 64, 94, 0.075);
  font-size: 11.5px;
  color: var(--muted);
}
html.dark .pass-footer {
  border-top-color: rgba(185, 218, 250, 0.09);
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0.65;
  transition: background-color 200ms ease, box-shadow 200ms ease, opacity 200ms ease;
}
.status-dot.ready {
  background: #e67e35;
  opacity: 1;
  box-shadow: 0 0 8px rgba(230, 126, 53, 0.65);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 960px) {
  .peripheral-crystals {
    display: none;
  }
  .masthead-sep,
  .masthead-tag {
    display: none;
  }
  .apple-pass {
    padding: 18px 24px 22px;
    border-radius: 26px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .apple-pass-wrap,
  .apple-submit,
  .submit-arrow {
    animation: none;
    transition: none;
  }
}
</style>
