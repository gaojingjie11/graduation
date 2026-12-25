<template>
  <form class="registration-form" @submit.prevent="register">
    <label for="register-username">登录账号</label>
    <input id="register-username" v-model.trim="form.username" type="text" autocomplete="username"
      autocapitalize="none" spellcheck="false" pattern="[a-z][a-z0-9_\x2d]{1,39}"
      placeholder="小写字母开头，可含数字、下划线或连字符" maxlength="40" required :disabled="registering">
    <label for="register-name">显示名称</label>
    <input id="register-name" v-model.trim="form.name" type="text" autocomplete="name"
      placeholder="工作台显示的名称" maxlength="50" required :disabled="registering">
    <label for="register-password">登录密码</label>
    <input id="register-password" v-model="form.password" type="password" autocomplete="new-password"
      minlength="8" maxlength="72" placeholder="至少 8 个字符" required :disabled="registering">
    <label for="register-mobile">手机号 <small>（选填）</small></label>
    <input id="register-mobile" v-model.trim="form.mobile" type="tel" inputmode="numeric"
      autocomplete="tel-national" placeholder="登录后可验证或绑定" maxlength="11" pattern="1[3-9][0-9]{9}" :disabled="registering">
    <p v-if="error" class="registration-error" role="alert">{{ error }}</p>

    <button type="submit" class="create-account" :disabled="registering">
      {{ registering ? "正在创建账号…" : "创建账号" }}
    </button>
  </form>
</template>

<script setup lang="ts">
import { reactive, ref } from "vue";
import { errorMessage, registerAccount } from "../../api/thesis";

const emit = defineEmits<{ registered: [username: string] }>();
const form = reactive({ mobile: "", username: "", name: "", password: "" });
const registering = ref(false);
const error = ref("");

async function register() {
  if (registering.value) return;
  error.value = "";
  const passwordBytes = new TextEncoder().encode(form.password).length;
  if (passwordBytes > 72) {
    error.value = "密码过长，请减少字符后重试。";
    return;
  }
  registering.value = true;
  try {
    const { username } = await registerAccount(form);
    emit("registered", username);
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    registering.value = false;
  }
}
</script>

<style scoped>
.registration-form { position: relative; z-index: 1; display: grid; gap: 5px; }
.registration-form label { font-size: 13px; font-weight: 600; color: var(--ink); }
.registration-form label:not(:first-child) { margin-top: 4px; }
.registration-form input {
  width: 100%;
  min-width: 0;
  min-height: 40px;
  padding: 0 11px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink);
  font-size: 14px;
}
.registration-form input::placeholder { color: var(--muted); font-size: 12px; }
.registration-form input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.create-account {
  min-height: 40px;
  padding-inline: 12px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  color: var(--accent);
  background: var(--surface-raised);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.create-account { margin-top: 8px; border-color: var(--action); color: white; background: var(--action); }
.registration-form button:disabled { opacity: .6; cursor: default; }
.registration-error { margin: 4px 0 0; font-size: 13px; line-height: 1.45; }
.registration-error { color: var(--status-critical); }

@media (max-width: 600px) {
  .registration-form input { font-size: 16px; }
}
</style>
