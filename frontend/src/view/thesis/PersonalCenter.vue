<template>
  <section class="profile-page" aria-label="个人中心" v-loading="loading">
    <div v-if="loadError" class="profile-card profile-error" role="alert">
      <span>{{ loadError }}</span>
      <button type="button" class="prof-btn" @click="load">重试</button>
    </div>

    <div v-else-if="profile" class="profile-grid">
      <section class="profile-card scope-card" aria-labelledby="profile-name">
        <header class="identity-head">
          <div class="identity-left">
            <ProfileAvatar :name="profile.name" />
            <div>
              <div v-if="!editingName" class="identity-title">
                <h1 id="profile-name">{{ profile.name }}</h1>
                <button
                  type="button"
                  class="edit-name-btn"
                  title="修改显示姓名"
                  @click="startEditName"
                >
                  <el-icon><EditPen /></el-icon>
                  <span>改名</span>
                </button>
              </div>
              <form v-else class="name-edit-form" @submit.prevent="saveName">
                <el-input
                  ref="nameInputRef"
                  v-model.trim="nameDraft"
                  size="small"
                  maxlength="50"
                  class="name-edit-input"
                  placeholder="输入新的显示姓名"
                  aria-label="新的显示姓名"
                  @keydown.esc.prevent="cancelEditName"
                />
                <button type="submit" class="prof-btn primary compact" :disabled="nameSaving">
                  {{ nameSaving ? "保存中…" : "保存" }}
                </button>
                <button type="button" class="prof-btn compact" :disabled="nameSaving" @click="cancelEditName">
                  取消
                </button>
              </form>
              <p class="identity-account mono">登录账号：{{ profile.username }}</p>
              <p v-if="profile.mobileMasked" class="identity-account">
                手机号 <span class="mono">{{ profile.mobileMasked }}</span>
                <span> · {{ profile.mobileVerified ? "已验证" : "未验证" }}</span>
              </p>
            </div>
          </div>

        </header>

        <div class="roles-section">
          <div class="section-head">
            <h2>角色与授权范围</h2>
            <RouterLink v-if="canManageSystem" to="/system" class="manage-link">
              管理授权<el-icon><ArrowRight /></el-icon>
            </RouterLink>
          </div>
          <div v-if="roles.length" class="roles-list">
            <div v-for="role in roles" :key="role.id" class="role-row">
              <strong>{{ role.name }}</strong>
              <span>{{ role.scopes.join("、") }}</span>
            </div>
          </div>
          <div v-if="!profile.devices?.length" class="empty-grants">
            <p v-if="hasPermission(permission.linePreview)">当前账号尚未获得设备数据权限，可浏览产线模型及使用普通 AI 对话。</p>
            <p v-else>当前账号尚未获得设备授权，可验证手机号、管理个人资料及申请设备权限。</p>
            <RouterLink v-if="hasPermission(permission.accessRequest)" to="/operations?tab=requests" class="manage-link">申请设备权限<el-icon><ArrowRight /></el-icon></RouterLink>
          </div>
        </div>

        <details v-if="profile.devices?.length" class="devices-section">
          <summary>
            <span>可访问设备 <strong>{{ profile.devices.length }} 台</strong></span>
            <el-icon><ArrowRight /></el-icon>
          </summary>
          <div class="scope-groups-grid">
            <div v-for="group in deviceGroups" :key="group.name" class="scope-group-card">
              <div class="scope-group-head"><strong>{{ group.name }}</strong><span>{{ group.devices.length }} 台</span></div>
              <div class="scope-device-tags">
                <template v-for="device in group.devices" :key="device.code">
                  <RouterLink
                    v-if="deviceAllows(device, permission.devices)"
                    :to="`/device/${encodeURIComponent(device.code)}`"
                    class="device-tag"
                  >{{ device.name }}</RouterLink>
                  <span v-else class="device-tag">{{ device.name }}</span>
                </template>
              </div>
            </div>
          </div>
        </details>
      </section>

      <aside class="profile-settings">
        <ProfileMobile :masked="profile.mobileMasked" :verified="profile.mobileVerified" @updated="load" />
        <ProfileAlertEmail />
        <details class="profile-card pwd-card" open>
          <summary>
            <span>
              <strong>登录与密码</strong>
              <span class="pwd-summary">最多同时登录 3 个会话</span>
            </span>
            <el-icon><ArrowRight /></el-icon>
          </summary>
          <p class="pwd-summary">修改密码后，其他已登录会话需要重新登录。</p>

        <form class="pwd-form" @submit.prevent="submitPassword">
          <el-alert v-if="pwdError" :title="pwdError" type="error" :closable="false" show-icon />
          <el-alert v-if="pwdSuccess" :title="pwdSuccess" type="success" :closable="false" show-icon />

          <div class="pwd-field">
            <label for="curr-pwd">当前密码</label>
            <el-input
              id="curr-pwd"
              v-model="currentPassword"
              class="tall-input"
              :type="showCurr ? 'text' : 'password'"
              autocomplete="current-password"
              placeholder="输入当前密码"
            >
              <template #suffix>
                <button type="button" class="vis-btn" @click="showCurr = !showCurr">
                  {{ showCurr ? "隐藏" : "显示" }}
                </button>
              </template>
            </el-input>
          </div>

          <div class="pwd-field">
            <label for="next-pwd">新密码</label>
            <el-input
              id="next-pwd"
              v-model="newPassword"
              class="tall-input"
              :type="showNext ? 'text' : 'password'"
              autocomplete="new-password"
              placeholder="设置新密码（至少 6 位）"
            >
              <template #suffix>
                <button type="button" class="vis-btn" @click="showNext = !showNext">
                  {{ showNext ? "隐藏" : "显示" }}
                </button>
              </template>
            </el-input>
            <div v-if="newPassword.length > 0" class="pwd-meta">
              <span :class="{ 'bad-ink': newBytes < 8 || newBytes > 72 }">
                {{ newBytes < 8 ? `还差 ${8 - newBytes} 位` : newBytes > 72 ? "超出 72 字节上限" : "长度符合要求" }}
              </span>
              <span v-if="pwdStrength" class="str-bars">
                <i v-for="n in 3" :key="n" :class="[{ on: n <= pwdStrength }, `s-${pwdStrength}`]" />
                <em>强度{{ strengthText }}</em>
              </span>
            </div>
          </div>

          <div class="pwd-field">
            <label for="conf-pwd">确认新密码</label>
            <el-input
              id="conf-pwd"
              v-model="confirmPassword"
              class="tall-input"
              :type="showConf ? 'text' : 'password'"
              autocomplete="new-password"
              placeholder="再次输入新密码"
            >
              <template #suffix>
                <button type="button" class="vis-btn" @click="showConf = !showConf">
                  {{ showConf ? "隐藏" : "显示" }}
                </button>
              </template>
            </el-input>
          </div>

          <button type="submit" class="prof-btn primary full-w" :disabled="pwdSaving">
            {{ pwdSaving ? "正在更新…" : "更新密码" }}
          </button>
        </form>
        </details>
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight, EditPen } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { computed, nextTick, onMounted, ref } from "vue";
import {
  deviceAllows,
  errorMessage,
  getProfile,
  hasPermission,
  permission,
  updatePersonalName,
  updatePersonalPassword,
  type Device,
  type UserProfile,
} from "../../api/thesis";
import ProfileAlertEmail from "./ProfileAlertEmail.vue";
import ProfileMobile from "./ProfileMobile.vue";
import ProfileAvatar from "./ProfileAvatar.vue";

const profile = ref<UserProfile>();
const loading = ref(false);
const loadError = ref("");

const editingName = ref(false);
const nameDraft = ref("");
const nameSaving = ref(false);
const nameInputRef = ref<{ focus: () => void }>();

function startEditName() {
  if (!profile.value) return;
  nameDraft.value = profile.value.name;
  editingName.value = true;
  void nextTick(() => nameInputRef.value?.focus());
}

function cancelEditName() {
  editingName.value = false;
  nameDraft.value = "";
}

async function saveName() {
  if (!profile.value || nameSaving.value) return;
  const trimmed = nameDraft.value.trim();
  if (!trimmed) {
    ElMessage.warning("显示姓名不能为空");
    return;
  }
  if (trimmed === profile.value.name) {
    editingName.value = false;
    return;
  }
  nameSaving.value = true;
  try {
    const updated = await updatePersonalName(trimmed);
    profile.value = { ...profile.value, name: updated };
    editingName.value = false;
    ElMessage.success("显示姓名已更新");
  } catch (cause) {
    ElMessage.error(errorMessage(cause));
  } finally {
    nameSaving.value = false;
  }
}

const currentPassword = ref("");
const newPassword = ref("");
const confirmPassword = ref("");
const showCurr = ref(false);
const showNext = ref(false);
const showConf = ref(false);
const pwdSaving = ref(false);
const pwdError = ref("");
const pwdSuccess = ref("");

const canManageSystem = computed(() => profile.value?.permissions.includes(permission.manage) ?? false);

const newBytes = computed(() => new TextEncoder().encode(newPassword.value).byteLength);
const pwdStrength = computed(() => {
  const len = Array.from(newPassword.value).length;
  if (!len) return 0;
  const variety = [/\p{L}/u, /\p{N}/u, /[^\p{L}\p{N}\s]/u].filter((p) => p.test(newPassword.value)).length;
  if (len >= 14 && variety >= 3) return 3;
  return len >= 10 && variety >= 2 ? 2 : 1;
});
const strengthText = computed(() => ["", "基础", "良好", "较高"][pwdStrength.value]);

const roles = computed(() => {
  const grouped = new Map<string, { id: string; name: string; scopes: string[] }>();
  for (const grant of profile.value?.grants ?? []) {
    const entry = grouped.get(grant.roleId) ?? { id: grant.roleId, name: grant.roleName, scopes: [] };
    const scope = grant.groupId ? (grant.groupName || "已授权分组")
      : grant.deviceCode ? (grant.deviceName || "已授权单机") : "平台级";
    if (!entry.scopes.includes(scope)) entry.scopes.push(scope);
    grouped.set(grant.roleId, entry);
  }
  return [...grouped.values()];
});

const deviceGroups = computed(() => {
  const grouped = new Map<string, Device[]>();
  for (const device of profile.value?.devices ?? []) {
    const name = device.group?.name || "未分组";
    const devices = grouped.get(name) ?? [];
    devices.push(device);
    grouped.set(name, devices);
  }
  return [...grouped].map(([name, devices]) => ({ name, devices }));
});

async function load() {
  loading.value = true;
  loadError.value = "";
  try {
    profile.value = await getProfile();
  } catch (cause) {
    loadError.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

async function submitPassword() {
  if (pwdSaving.value) return;
  pwdError.value = "";
  pwdSuccess.value = "";

  if (!currentPassword.value) {
    pwdError.value = "请输入当前密码";
    return;
  }
  if (newBytes.value < 6 || newBytes.value > 72) {
    pwdError.value = "新密码长度须为 6–72 位";
    return;
  }
  if (newPassword.value !== confirmPassword.value) {
    pwdError.value = "两次输入的新密码不一致";
    return;
  }
  if (newPassword.value === currentPassword.value) {
    pwdError.value = "新密码不能与当前密码相同";
    return;
  }

  pwdSaving.value = true;
  try {
    await updatePersonalPassword(currentPassword.value, newPassword.value);
    currentPassword.value = "";
    newPassword.value = "";
    confirmPassword.value = "";
    pwdSuccess.value = "密码已更新，当前会话继续有效";
    ElMessage.success("密码修改成功");
  } catch (cause) {
    pwdError.value = errorMessage(cause);
  } finally {
    pwdSaving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.profile-page {
  width: 100%;
  min-height: 240px;
  color: var(--ink);
}

.profile-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(330px, 1fr);
  gap: 18px;
  align-items: start;
  width: 100%;
}

.profile-card {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
  box-shadow: var(--specular-card), var(--elevation);
  padding: clamp(20px, 2.2vw, 26px);
}

.profile-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--status-critical);
  font-size: 14px;
}

.identity-head, .identity-title, .name-edit-form, .section-head, .role-row, .scope-group-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.identity-left { display: flex; align-items: center; gap: 18px; min-width: 0; }
.identity-head { padding-bottom: 18px; }
.identity-title h1 { margin: 0; color: var(--ink); font-size: clamp(20px, 2vw, 26px); overflow-wrap: anywhere; }
.edit-name-btn, .device-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--inset);
  color: var(--muted);
  padding: 5px 9px;
  font: inherit;
  font-size: 13px;
}
.edit-name-btn { cursor: pointer; }
.edit-name-btn:hover, a.device-tag:hover { color: var(--accent); }
.name-edit-input { max-width: 180px; }
.identity-account, .empty-grants { margin: 5px 0 0; color: var(--muted); font-size: 14px; }
.empty-grants p { margin-block: 0 8px; line-height: 1.65; }
.roles-section, .devices-section { border-top: 1px solid var(--border); padding-top: 16px; }
.section-head, .role-row, .scope-group-head { justify-content: space-between; }
.section-head h2 { margin: 0; font-size: 17px; }
.manage-link { color: var(--accent); font-size: 14px; display: inline-flex; align-items: center; gap: 3px; }
.roles-list { display: grid; gap: 8px; margin-top: 12px; }
.role-row { border-top: 1px solid var(--border); padding: 10px 0; font-size: 14px; }
.role-row > span { color: var(--muted); }
.devices-section { margin-top: 16px; }
.devices-section summary, .pwd-card summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  list-style: none;
  font-size: 15px;
}
summary::-webkit-details-marker { display: none; }
summary .el-icon { color: var(--muted); transition: transform 180ms ease; }
details[open] > summary .el-icon { transform: rotate(90deg); }
.devices-section summary strong { margin-left: 5px; color: var(--accent); }
.scope-groups-grid { display: grid; gap: 10px; margin-top: 12px; }
.scope-group-card { padding: 10px 0; border-top: 1px solid var(--border); }
.scope-group-head { font-size: 14px; }
.scope-group-head span { color: var(--muted); }
.scope-device-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
.device-tag { background: var(--surface); color: var(--ink); }
.profile-settings { min-width: 0; display: grid; gap: 14px; }
.pwd-card { padding: 17px 24px; }
.pwd-card summary strong { display: block; font-size: 17px; }
.pwd-summary { display: block; color: var(--muted); font-size: 14px; margin: 5px 0 0; }
.pwd-card[open] > p { margin-top: 14px; }
@media (prefers-reduced-motion: reduce) { summary .el-icon { transition: none; } }

.pwd-form {
  display: grid;
  gap: 16px;
  margin-top: 18px;
}

.pwd-field {
  display: grid;
  gap: 7px;
}

.pwd-field label {
  font-size: 13.5px;
  font-weight: 620;
  color: var(--ink);
}

.tall-input {
  --el-input-height: 38px;
}
.tall-input :deep(.el-input__wrapper) {
  min-height: 38px;
  border-radius: 9px;
}

.vis-btn {
  border: 0;
  padding: 2px 5px;
  background: none;
  color: var(--accent);
  font-size: 12.5px;
  font-weight: 560;
  cursor: pointer;
}

.pwd-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--muted);
}
.bad-ink {
  color: var(--status-warning);
  font-weight: 600;
}

.str-bars {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.str-bars i {
  width: 15px;
  height: 3.5px;
  border-radius: 3px;
  background: var(--border-strong);
}
.str-bars i.on.s-1 { background: var(--status-warning); }
.str-bars i.on.s-2 { background: var(--accent); }
.str-bars i.on.s-3 { background: var(--status-normal); }
.str-bars em {
  margin-left: 4px;
  font-style: normal;
}

.prof-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 40px;
  padding: 0 16px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  font-weight: 620;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}
.prof-btn.primary {
  border-color: var(--action);
  background: var(--action);
  color: #ffffff;
  box-shadow: var(--specular-button);
}
.prof-btn.primary:hover:not(:disabled) {
  border-color: var(--action-hover);
  background: var(--action-hover);
}
.prof-btn.full-w {
  width: 100%;
  margin-top: 4px;
}
.prof-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

@media (max-width: 1020px) {
  .profile-grid {
    grid-template-columns: 1fr;
  }
}
</style>
