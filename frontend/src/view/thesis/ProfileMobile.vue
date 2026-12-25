<template>
  <section class="mobile-card" aria-labelledby="mobile-card-heading">
    <header>
      <div>
        <h2 id="mobile-card-heading">绑定手机号</h2>
        <p>{{ masked ? masked + (verified ? " · 已验证" : " · 待验证") : "尚未绑定手机号" }}</p>
      </div>
      <button v-if="!editing" type="button" @click="editing = true">
        {{ verified ? "更换手机号" : masked ? "验证手机号" : "绑定手机号" }}
      </button>
    </header>
    <form v-if="editing" class="mobile-form" @submit.prevent="confirm">
      <label for="profile-mobile">手机号</label>
      <div class="mobile-row">
        <input id="profile-mobile" v-model.trim="mobile" type="tel" inputmode="numeric" autocomplete="tel-national"
          required maxlength="11" pattern="1[3-9][0-9]{9}" placeholder="输入需要验证的手机号" :disabled="busy">
        <button type="button" :disabled="busy || !validMobile || remaining > 0" @click="send">
          {{ remaining ? remaining + ' 秒后重发' : sending ? "发送中…" : "获取验证码" }}
        </button>
      </div>
      <label for="profile-mobile-code">短信验证码</label>
      <input id="profile-mobile-code" v-model.trim="code" type="text" inputmode="numeric" autocomplete="one-time-code"
        required maxlength="6" pattern="[0-9]{6}" placeholder="6 位验证码" :disabled="busy">
      <p v-if="notice" role="status" class="mobile-caption">{{ notice }}</p>
      <p v-if="error" role="alert" class="mobile-error">{{ error }}</p>
      <div class="mobile-actions">
        <button type="button" :disabled="busy" @click="cancel">取消</button>
        <button type="submit" class="primary" :disabled="busy">{{ saving ? "验证中…" : "确认绑定" }}</button>
      </div>
    </form>
    <p v-else-if="notice" role="status" class="mobile-caption">{{ notice }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { bindMobile, errorMessage, sendMobileBindingCode } from "../../api/thesis";

defineProps<{ masked?: string; verified?: boolean }>();
const emit = defineEmits<{ updated: [] }>();
const editing = ref(false);
const mobile = ref("");
const code = ref("");
const sentMobile = ref("");
const error = ref("");
const notice = ref("");
const sending = ref(false);
const saving = ref(false);
const busy = computed(() => sending.value || saving.value);
const validMobile = computed(() => /^1[3-9][0-9]{9}$/.test(mobile.value));
const remaining = ref(0);
let timer: ReturnType<typeof setInterval> | undefined;
watch(mobile, () => { code.value = ""; error.value = notice.value = ""; });

async function send() {
  if (busy.value || !validMobile.value || remaining.value) return;
  sending.value = true;
  error.value = notice.value = "";
  try {
    const result = await sendMobileBindingCode(mobile.value);
    sentMobile.value = mobile.value;
    notice.value = "验证码已发送，5 分钟内有效。";
    remaining.value = result.retryAfterSeconds;
    clearInterval(timer);
    const deadline = Date.now() + remaining.value * 1000;
    timer = setInterval(() => {
      remaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (!remaining.value) clearInterval(timer);
    }, 250);
  } catch (cause) { error.value = errorMessage(cause); }
  finally { sending.value = false; }
}

async function confirm() {
  if (busy.value) return;
  if (sentMobile.value !== mobile.value) {
    error.value = "请先用当前手机号获取验证码。";
    return;
  }
  saving.value = true;
  error.value = "";
  try {
    await bindMobile(mobile.value, code.value);
    editing.value = false;
    code.value = "";
    notice.value = "手机号已验证。";
    emit("updated");
  } catch (cause) { error.value = errorMessage(cause); }
  finally { saving.value = false; }
}

function cancel() {
  editing.value = false;
  code.value = "";
  error.value = notice.value = "";
}
onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped>
.mobile-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); padding: 17px 24px; }
.mobile-card header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
.mobile-card h2 { font-size: 17px; font-weight: 650; margin: 0 0 5px; }
.mobile-card p { color: var(--muted); font-size: 13px; margin: 0; line-height: 1.5; }
.mobile-form { display: grid; gap: 7px; margin-top: 15px; }
.mobile-form label { font-size: 13px; color: var(--ink); }
.mobile-form input { min-height: 36px; width: 100%; min-width: 0; padding: 0 10px; border-radius: 8px; border: 1px solid var(--border-strong); color: var(--ink); background: var(--surface-raised); }
.mobile-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
.mobile-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 5px; }
.mobile-card button { min-height: 34px; padding: 0 12px; color: var(--ink); background: var(--surface-raised); border: 1px solid var(--border-strong); border-radius: 8px; font-size: 13px; cursor: pointer; }
.mobile-card button.primary { color: white; border-color: var(--action); background: var(--action); }
.mobile-card button:disabled { opacity: .6; cursor: default; }
.mobile-card .mobile-error { color: var(--status-critical); }
.mobile-card .mobile-caption { margin-top: 5px; }
</style>
