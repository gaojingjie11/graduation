<template>
  <main class="pass-stage" @pointermove="onPointerMove" @pointerleave="onPointerLeave">
    <!-- Sculpted Silk Light Waves (Twin of Login Stage) -->
    <div class="silk-backdrop" aria-hidden="true">
      <svg class="silk-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none">
        <defs>
          <linearGradient id="pwd-silk-warm" x1="0%" y1="95%" x2="100%" y2="8%">
            <stop class="silk-warm-a" offset="0%" />
            <stop class="silk-warm-b" offset="48%" />
            <stop class="silk-warm-c" offset="100%" />
          </linearGradient>
          <linearGradient id="pwd-silk-cool" x1="12%" y1="0%" x2="88%" y2="100%">
            <stop class="silk-cool-a" offset="0%" />
            <stop class="silk-cool-b" offset="54%" />
            <stop class="silk-cool-c" offset="100%" />
          </linearGradient>
          <filter id="pwd-cloud-blur" x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="46" />
          </filter>
        </defs>
        <ellipse class="ambient-warm" cx="360" cy="680" rx="420" ry="240" filter="url(#pwd-cloud-blur)" />
        <ellipse class="ambient-cool" cx="1080" cy="240" rx="450" ry="260" filter="url(#pwd-cloud-blur)" />
        <path d="M-120,740 C230,785 410,275 810,330 C1130,374 1270,115 1560,155 L1560,980 L-120,980 Z" fill="url(#pwd-silk-warm)" />
        <path d="M-90,205 C280,105 510,530 925,472 C1195,434 1340,615 1560,575 L1560,-80 L-90,-80 Z" fill="url(#pwd-silk-cool)" />
        <circle class="aperture-ring" cx="720" cy="450" r="310" stroke-width="1" />
      </svg>
    </div>

    <header class="stage-topbar">
      <div class="stage-brand">
        <ProductMark class="brand-glyph" />
        <span>热轧智维</span>
      </div>
      <ThemeSwitch />
    </header>

    <!-- Apple-Style Liquid Glass / Titanium Credential Pass -->
    <section
      ref="cardEl"
      class="titanium-pass"
      :class="{ 'is-shaking': shaking }"
      :style="{ '--mx': `${glareX}%`, '--my': `${glareY}%` }"
      aria-labelledby="pwd-title"
    >
      <div class="pass-rim" aria-hidden="true" />
      <div class="pass-glare" aria-hidden="true" />

      <!-- Die-Cut Lanyard Slot -->
      <div class="lanyard-slot" aria-hidden="true" />

      <header class="pass-head">
        <span class="pass-kicker mono">CREDENTIAL UPDATE · 安全凭据激活</span>
        <h1 id="pwd-title">设置个人密码</h1>
        <p>当前会话由临时密码登录，请更换为个人专属密码后重新进入工作台。</p>
      </header>

      <form class="pass-form" @submit.prevent="submit">
        <div class="input-tray">
          <div class="tray-row">
            <label for="personal-password">新密码</label>
            <div class="tray-input-wrap">
              <input
                id="personal-password"
                v-model="password"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="new-password"
                placeholder="输入 8–72 位新密码"
                autofocus
              />
              <button
                type="button"
                class="reveal-btn"
                :aria-label="showPassword ? '隐藏新密码' : '显示新密码'"
                @click="showPassword = !showPassword"
              >
                {{ showPassword ? "隐藏" : "显示" }}
              </button>
            </div>
          </div>

          <div class="tray-divider" />

          <div class="tray-row">
            <label for="confirm-password">确认密码</label>
            <div class="tray-input-wrap">
              <input
                id="confirm-password"
                v-model="confirmation"
                :type="showConfirmation ? 'text' : 'password'"
                autocomplete="new-password"
                placeholder="再次输入以确认"
              />
              <button
                type="button"
                class="reveal-btn"
                :aria-label="showConfirmation ? '隐藏确认密码' : '显示确认密码'"
                @click="showConfirmation = !showConfirmation"
              >
                {{ showConfirmation ? "隐藏" : "显示" }}
              </button>
            </div>
          </div>
        </div>

        <div class="pass-meta">
          <span :class="{ 'is-invalid': bytes > 72 }">8–72 字节（已输 {{ bytes }} 字节）</span>
          <span v-if="strength" class="strength-meter">
            <i v-for="n in 3" :key="n" :class="[{ active: n <= strength }, `lv-${strength}`]" />
            <em>{{ strengthLabel }}</em>
          </span>
        </div>

        <p v-if="error" class="pass-error" role="alert">{{ error }}</p>

        <div class="pass-actions">
          <button type="submit" class="pass-submit" :disabled="saving">
            {{ saving ? "正在更新凭据…" : "保存并重新登录" }}
          </button>
          <button type="button" class="pass-cancel" :disabled="saving" @click="logout">
            退出并返回登录页
          </button>
        </div>
      </form>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage } from "element-plus";
import { useRouter } from "vue-router";
import { changeTemporaryPassword, clearToken, errorMessage } from "../../api/thesis";
import ProductMark from "../../compoents/identity/ProductMark.vue";
import ThemeSwitch from "../../compoents/identity/ThemeSwitch.vue";

const router = useRouter();
const cardEl = ref<HTMLElement>();
const password = ref("");
const confirmation = ref("");
const showPassword = ref(false);
const showConfirmation = ref(false);
const error = ref("");
const saving = ref(false);
const shaking = ref(false);
const glareX = ref(50);
const glareY = ref(20);

const bytes = computed(() => new TextEncoder().encode(password.value).byteLength);
const strength = computed(() => {
  const length = Array.from(password.value).length;
  if (!length) return 0;
  const variety = [/\p{L}/u, /\p{N}/u, /[^\p{L}\p{N}\s]/u].filter((pattern) => pattern.test(password.value)).length;
  if (length >= 14 && variety >= 3) return 3;
  return length >= 10 && variety >= 2 ? 2 : 1;
});
const strengthLabel = computed(() => ["", "基础", "良好", "高强"][strength.value]);

function onPointerMove(event: PointerEvent) {
  const el = cardEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  glareX.value = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
  glareY.value = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
}

function onPointerLeave() {
  glareX.value = 50;
  glareY.value = 20;
}

function triggerShake(msg: string) {
  error.value = msg;
  shaking.value = false;
  requestAnimationFrame(() => {
    shaking.value = true;
    window.setTimeout(() => {
      shaking.value = false;
    }, 420);
  });
}

async function logout() {
  clearToken();
  await router.replace("/login");
}

async function submit() {
  if (saving.value) return;
  if (bytes.value < 8 || bytes.value > 72) {
    triggerShake("新密码长度须在 8–72 字节之间");
    return;
  }
  if (password.value !== confirmation.value) {
    triggerShake("两次输入的密码不一致");
    return;
  }
  error.value = "";
  saving.value = true;
  try {
    await changeTemporaryPassword(password.value);
    await logout();
    ElMessage.success("密码已更新，请使用新密码登录");
  } catch (cause) {
    triggerShake(errorMessage(cause));
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.pass-stage {
  --stage-bg: #ebeef3;
  --pass-surface: linear-gradient(165deg, rgba(255, 255, 255, 0.84) 0%, rgba(244, 248, 252, 0.72) 100%);
  --pass-border: rgba(255, 255, 255, 0.82);
  --pass-shadow:
    0 28px 68px rgba(18, 30, 46, 0.12),
    0 4px 16px rgba(18, 30, 46, 0.05),
    inset 0 1px 0 rgba(255, 255, 255, 0.94);
  --slot-bg: rgba(206, 216, 228, 0.72);
  --slot-shadow: inset 0 1.5px 3px rgba(18, 30, 46, 0.18), 0 1px 0 rgba(255, 255, 255, 0.85);
  --tray-bg: rgba(255, 255, 255, 0.72);
  --tray-border: rgba(190, 204, 220, 0.78);
  --btn-bg: linear-gradient(180deg, #273749 0%, #1b2836 100%);
  --btn-hover: linear-gradient(180deg, #314459 0%, #223244 100%);
  --btn-ink: #f6f9fc;

  position: relative;
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 76px 20px 32px;
  overflow: hidden;
  background: var(--stage-bg);
  color: var(--ink);
}

:global(html.dark) .pass-stage {
  --stage-bg: #0d141d;
  --pass-surface: linear-gradient(165deg, rgba(31, 44, 60, 0.84) 0%, rgba(20, 30, 43, 0.78) 100%);
  --pass-border: rgba(132, 164, 198, 0.24);
  --pass-shadow:
    0 32px 80px rgba(0, 0, 0, 0.48),
    0 6px 20px rgba(0, 0, 0, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.12);
  --slot-bg: rgba(10, 16, 24, 0.78);
  --slot-shadow: inset 0 1.5px 3px rgba(0, 0, 0, 0.58), 0 1px 0 rgba(255, 255, 255, 0.08);
  --tray-bg: rgba(15, 23, 34, 0.62);
  --tray-border: rgba(74, 98, 124, 0.56);
  --btn-bg: linear-gradient(180deg, #dceaf8 0%, #c3d8ee 100%);
  --btn-hover: linear-gradient(180deg, #eaf3fc 0%, #cfe1f4 100%);
  --btn-ink: #12202f;
}

.silk-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.silk-svg {
  width: 100%;
  height: 100%;
}
.silk-warm-a { stop-color: #f5e6d8; stop-opacity: 0.72; }
.silk-warm-b { stop-color: #e6ecf4; stop-opacity: 0.44; }
.silk-warm-c { stop-color: #dce6f2; stop-opacity: 0.16; }
.silk-cool-a { stop-color: #dde7f2; stop-opacity: 0.66; }
.silk-cool-b { stop-color: #eef2f7; stop-opacity: 0.35; }
.silk-cool-c { stop-color: #f5ebe1; stop-opacity: 0.15; }
.ambient-warm { fill: rgba(232, 164, 112, 0.16); }
.ambient-cool { fill: rgba(116, 158, 202, 0.18); }
.aperture-ring { stroke: rgba(140, 164, 190, 0.22); }

:global(html.dark) .silk-warm-a { stop-color: #2c221f; stop-opacity: 0.52; }
:global(html.dark) .silk-warm-b { stop-color: #162231; stop-opacity: 0.42; }
:global(html.dark) .silk-warm-c { stop-color: #101925; stop-opacity: 0.15; }
:global(html.dark) .silk-cool-a { stop-color: #18283a; stop-opacity: 0.58; }
:global(html.dark) .silk-cool-b { stop-color: #111b27; stop-opacity: 0.36; }
:global(html.dark) .silk-cool-c { stop-color: #241d1c; stop-opacity: 0.14; }
:global(html.dark) .ambient-warm { fill: rgba(214, 126, 68, 0.11); }
:global(html.dark) .ambient-cool { fill: rgba(82, 134, 190, 0.14); }
:global(html.dark) .aperture-ring { stroke: rgba(118, 152, 188, 0.14); }

.stage-topbar {
  position: fixed;
  top: 0;
  inset-inline: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px clamp(20px, 4vw, 44px);
}
.stage-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 14.5px;
  font-weight: 680;
  letter-spacing: -0.02em;
}
.brand-glyph {
  width: 28px;
  height: 28px;
  border-radius: 8px;
}

.titanium-pass {
  position: relative;
  z-index: 2;
  width: min(100%, 408px);
  padding: 20px 30px 28px;
  border: 1px solid var(--pass-border);
  border-radius: 30px;
  background: var(--pass-surface);
  backdrop-filter: blur(30px) saturate(1.35);
  -webkit-backdrop-filter: blur(30px) saturate(1.35);
  box-shadow: var(--pass-shadow);
  overflow: hidden;
  animation: pass-rise 460ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@keyframes pass-rise {
  from { opacity: 0; transform: translate3d(0, 16px, 0) scale(0.985); }
  to { opacity: 1; transform: none; }
}

.titanium-pass.is-shaking {
  animation: pass-shake 400ms cubic-bezier(0.36, 0.07, 0.19, 0.97);
}
@keyframes pass-shake {
  10%, 90% { transform: translateX(-3px); }
  20%, 80% { transform: translateX(5px); }
  30%, 50%, 70% { transform: translateX(-6px); }
  40%, 60% { transform: translateX(6px); }
}

.pass-rim {
  position: absolute;
  inset: 0;
  padding: 1.5px;
  border-radius: inherit;
  background: radial-gradient(240px circle at var(--mx) var(--my), rgba(255, 255, 255, 0.92), transparent 68%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
}
:global(html.dark) .pass-rim {
  background: radial-gradient(240px circle at var(--mx) var(--my), rgba(168, 206, 244, 0.52), transparent 68%);
}

.pass-glare {
  position: absolute;
  inset: 0;
  background: radial-gradient(320px circle at var(--mx) var(--my), rgba(255, 255, 255, 0.22), transparent 65%);
  pointer-events: none;
}
:global(html.dark) .pass-glare {
  background: radial-gradient(320px circle at var(--mx) var(--my), rgba(140, 184, 232, 0.08), transparent 65%);
}

.lanyard-slot {
  width: 54px;
  height: 7px;
  margin: 0 auto 20px;
  border-radius: 999px;
  background: var(--slot-bg);
  box-shadow: var(--slot-shadow);
}

.pass-head {
  position: relative;
  margin-bottom: 20px;
}
.pass-kicker {
  display: block;
  font-size: 10.5px;
  font-weight: 640;
  letter-spacing: 0.08em;
  color: var(--muted);
  margin-bottom: 6px;
}
.pass-head h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 690;
  letter-spacing: -0.03em;
}
.pass-head p {
  margin: 6px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--muted);
}

.pass-form {
  position: relative;
  display: grid;
  gap: 14px;
}

.input-tray {
  border: 1px solid var(--tray-border);
  border-radius: 16px;
  background: var(--tray-bg);
  overflow: hidden;
  transition: border-color 160ms ease;
}
.input-tray:focus-within {
  border-color: var(--accent);
}

.tray-row {
  padding: 10px 14px 11px;
}
.tray-row label {
  display: block;
  font-size: 11px;
  font-weight: 620;
  color: var(--muted);
  margin-bottom: 3px;
}
.tray-input-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tray-input-wrap input {
  flex: 1;
  min-width: 0;
  border: 0;
  padding: 2px 0;
  background: transparent;
  color: var(--ink);
  font-size: 14.5px;
  outline: none;
}
.tray-input-wrap input::placeholder {
  color: color-mix(in srgb, var(--muted) 65%, transparent);
}
.reveal-btn {
  flex: none;
  border: 0;
  padding: 2px 5px;
  border-radius: 5px;
  background: transparent;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 560;
  cursor: pointer;
}
.reveal-btn:hover {
  color: var(--ink);
}
.tray-divider {
  height: 1px;
  margin-inline: 14px;
  background: var(--tray-border);
  opacity: 0.65;
}

.pass-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-inline: 2px;
  font-size: 11.5px;
  color: var(--muted);
}
.pass-meta .is-invalid {
  color: var(--status-critical);
  font-weight: 600;
}
.strength-meter {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.strength-meter i {
  width: 14px;
  height: 3px;
  border-radius: 3px;
  background: var(--border-strong);
  transition: background-color 180ms ease;
}
.strength-meter i.active.lv-1 { background: var(--status-warning); }
.strength-meter i.active.lv-2 { background: var(--accent); }
.strength-meter i.active.lv-3 { background: var(--status-normal); }
.strength-meter em {
  margin-left: 3px;
  font-style: normal;
}

.pass-error {
  margin: 0;
  padding: 8px 11px;
  border-radius: 10px;
  background: var(--danger-soft);
  color: var(--status-critical);
  font-size: 12.5px;
  font-weight: 560;
}

.pass-actions {
  display: grid;
  gap: 8px;
  margin-top: 4px;
}
.pass-submit {
  height: 44px;
  border: 0;
  border-radius: 13px;
  background: var(--btn-bg);
  color: var(--btn-ink);
  font-size: 14px;
  font-weight: 640;
  letter-spacing: -0.01em;
  cursor: pointer;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 6px 16px rgba(18, 30, 46, 0.16);
  transition: transform 150ms ease, filter 150ms ease;
}
.pass-submit:hover:not(:disabled) {
  background: var(--btn-hover);
  transform: translateY(-1px);
}
.pass-submit:disabled {
  opacity: 0.55;
  cursor: default;
}

.pass-cancel {
  height: 34px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  font-size: 12.5px;
  cursor: pointer;
  transition: color 150ms ease;
}
.pass-cancel:hover:not(:disabled) {
  color: var(--ink);
}
</style>
