<template>
  <section id="alert-email" class="mail-card" aria-labelledby="alert-mail-title">
    <header class="mail-head">
      <el-icon><Message /></el-icon>
      <div>
        <h2 id="alert-mail-title">告警邮件</h2>
        <p>接收有权查看的设备预警和严重告警。</p>
      </div>
      <span v-if="settings" class="mail-status" :class="{ active: settings.available && settings.enabled }">
        {{ !settings.available ? "服务未启用" : settings.enabled ? "接收中" : settings.email ? "已暂停" : "未绑定" }}
      </span>
    </header>

    <p v-if="error" class="mail-error" role="alert">{{ error }}</p>
    <p v-if="status" class="mail-hint" role="status">{{ status }}</p>

    <button v-if="!settings && error" type="button" class="mail-button" @click="load">重试</button>
    <p v-if="settings?.email" class="bound-mail">{{ settings.email }}</p>
    <p v-if="settings && !settings.available" class="mail-hint">发件服务启用后可发送验证码和告警邮件。</p>

    <div v-if="settings && (settings.email || settings.available)" class="mail-actions">
      <button v-if="settings.email" type="button" class="mail-button" :disabled="busy" @click="toggle">
        {{ settings.enabled ? "暂停接收" : "开启接收" }}
      </button>
      <button v-if="settings.available && !editing" type="button" class="mail-button" :disabled="busy" @click="editing = true">
        {{ settings.email ? "更换邮箱" : "绑定邮箱" }}
      </button>
      <button v-if="settings.email" type="button" class="mail-button" :disabled="busy" @click="remove">解除绑定</button>
      <RouterLink v-if="hasPermission(permission.alarms)" to="/alerts" class="mail-link">查看告警通知</RouterLink>
    </div>

    <div v-if="settings?.available && editing" class="mail-fields">
      <form class="mail-form" @submit.prevent="sendCode">
        <label for="profile-email">邮箱地址</label>
        <div>
          <input id="profile-email" v-model.trim="email" type="email" autocomplete="email" required maxlength="254" />
          <button class="mail-button" type="submit" :disabled="busy">{{ settings.pendingEmail ? "重发验证码" : "发验证码" }}</button>
        </div>
      </form>
      <form v-if="settings.pendingEmail" class="mail-form" @submit.prevent="confirm">
        <label for="profile-email-code">发往 {{ settings.pendingEmail }} 的验证码</label>
        <div>
          <input id="profile-email-code" ref="codeInput" v-model.trim="code" class="mail-code" inputmode="numeric"
            autocomplete="one-time-code" placeholder="输入 6 位数字" pattern="[0-9]{6}" required maxlength="6" />
          <button class="mail-button primary" type="submit" :disabled="busy || !/^[0-9]{6}$/.test(code)">确认绑定</button>
        </div>
      </form>
      <button class="mail-button" type="button" :disabled="busy" @click="editing = false">收起</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Message } from "@element-plus/icons-vue";
import { nextTick, onMounted, ref } from "vue";
import {
  errorMessage, getAlertEmailSettings, hasPermission, permission, requestAlertEmailCode, setAlertEmailEnabled,
  unbindAlertEmail, verifyAlertEmail, type AlertEmailSettings,
} from "../../api/thesis";

const settings = ref<AlertEmailSettings>();
const editing = ref(false);
const busy = ref(false);
const email = ref("");
const code = ref("");
const codeInput = ref<HTMLInputElement>();
const status = ref("");
const error = ref("");

async function load() {
  error.value = "";
  try {
    settings.value = await getAlertEmailSettings();
    if (settings.value.pendingEmail) {
      editing.value = true;
      email.value = settings.value.pendingEmail;
    }
  } catch (cause) {
    error.value = errorMessage(cause);
  }
}

async function save(action: () => Promise<unknown>, feedback = "", close = false) {
  if (busy.value) return;
  busy.value = true;
  status.value = error.value = "";
  try {
    await action();
    settings.value = await getAlertEmailSettings();
    if (close) {
      editing.value = false;
      email.value = code.value = "";
    }
    status.value = feedback;
  } catch (cause) {
    error.value = errorMessage(cause);
    settings.value = await getAlertEmailSettings().catch(() => settings.value);
  } finally {
    busy.value = false;
  }
}

async function sendCode() {
  await save(() => requestAlertEmailCode(email.value), "6 位验证码已发送，有效期 10 分钟。");
  if (!error.value) {
    code.value = "";
    await nextTick();
    codeInput.value?.focus();
  }
}

function confirm() {
  return save(() => verifyAlertEmail(code.value), "", true);
}

function toggle() {
  const enabled = !settings.value?.enabled;
  return save(() => setAlertEmailEnabled(enabled), "");
}

function remove() {
  return save(unbindAlertEmail, "", true);
}

onMounted(load);
</script>

<style scoped>
.mail-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  padding: 20px 24px;
  min-width: 0;
}
.mail-head, .mail-actions, .mail-form > div {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.mail-head { align-items: flex-start; }
.mail-head > .el-icon { color: var(--accent); font-size: 21px; margin-top: 2px; }
.mail-head > div { flex: 1 1 170px; }
.mail-head h2 { color: var(--ink); font-size: 17px; margin: 0; }
.mail-head p, .mail-hint, .mail-error, .bound-mail { color: var(--muted); font-size: 14px; margin: 6px 0 0; line-height: 1.55; }
.mail-status { color: var(--muted); background: var(--inset); border-radius: 20px; padding: 4px 9px; font-size: 13px; }
.mail-status.active { color: var(--accent); background: var(--accent-soft); }
.mail-error { color: var(--status-critical); margin-top: 12px; }
.bound-mail { color: var(--ink); margin-top: 12px; overflow-wrap: anywhere; }
.mail-actions, .mail-fields { margin-top: 13px; }
.mail-fields { display: grid; justify-items: start; gap: 10px; border-top: 1px solid var(--border); padding-top: 14px; }
.mail-form { width: 100%; min-width: 0; }
.mail-form label { display: block; font-size: 13.5px; margin-bottom: 6px; overflow-wrap: anywhere; }
.mail-form input, .mail-button { color: var(--ink); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-control); min-height: 36px; font: inherit; font-size: 14px; }
.mail-form input { flex: 1 1 155px; width: 100%; min-width: 0; padding: 6px 10px; }
.mail-button { padding: 5px 11px; cursor: pointer; }
.mail-button:hover { color: var(--accent); }
.mail-button:disabled { opacity: .55; cursor: wait; }
.mail-button.primary { background: var(--accent-soft); color: var(--accent); }
.mail-form input.mail-code {
  font-variant-numeric: tabular-nums;
  letter-spacing: .18em;
  font-size: 17px;
}
.mail-code::placeholder { letter-spacing: 0; font-size: 14px; }
.mail-link { color: var(--accent); font-size: 14px; font-weight: 550; }
.mail-link:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
