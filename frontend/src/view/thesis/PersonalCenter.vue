<template>
  <section class="profile-page" aria-label="个人中心" v-loading="loading">
    <div v-if="loadError" class="profile-card profile-error" role="alert">
      <span>{{ loadError }}</span>
      <button type="button" class="prof-btn" @click="load">重试</button>
    </div>

    <div v-else-if="profile" class="profile-grid">
      <!-- Left Card (Primary Focus): Identity + Role & Grouped Equipment Scope -->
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
                <span class="cred-state"><i aria-hidden="true" />正常</span>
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
            </div>
          </div>

          <div class="coverage-stat">
            <span>可访问设备</span>
            <strong class="mono">
              <AnimatedNumber :value="profile.devices.length" :duration="300" />
              <small>/ {{ profile.totalPlatformDevices }} 台</small>
            </strong>
          </div>
        </header>

        <div class="roles-section">
          <div class="section-head">
            <h2>我的角色与管辖范围</h2>
            <RouterLink v-if="canManageSystem" to="/system" class="manage-link">
              前往系统管理<el-icon><ArrowRight /></el-icon>
            </RouterLink>
            <RouterLink v-else-if="profile.devices.length" to="/device" class="manage-link">
              打开设备总表<el-icon><ArrowRight /></el-icon>
            </RouterLink>
          </div>

          <div v-if="roleBlocks.length" class="role-blocks">
            <article
              v-for="block in roleBlocks"
              :key="block.roleId"
              class="role-block"
              :class="{ 'is-platform': block.isPlatform }"
            >
              <div class="role-block-head">
                <div>
                  <h3>{{ block.roleName }}</h3>
                  <p>{{ block.capSummary }}</p>
                </div>
                <span class="scope-badge">{{ block.summaryBadge }}</span>
              </div>

              <div v-if="block.scopeGroups.length" class="scope-groups-grid">
                <div v-for="grp in block.scopeGroups" :key="grp.key" class="scope-group-card">
                  <div class="scope-group-head">
                    <strong>{{ grp.title }}</strong>
                    <span class="mono">{{ grp.devices.length }} 台</span>
                  </div>
                  <div v-if="grp.devices.length" class="scope-device-tags">
                    <RouterLink
                      v-for="dev in grp.devices"
                      :key="dev.code"
                      :to="`/device/${encodeURIComponent(dev.code)}`"
                      class="device-tag"
                    >
                      {{ dev.name }}
                    </RouterLink>
                  </div>
                  <p v-else class="empty-group-note">该分组当前暂无设备</p>
                </div>
              </div>
            </article>
          </div>

          <p v-else class="empty-grants">当前账号暂未分配角色与设备权限。</p>
        </div>
      </section>

      <!-- Right Card (Secondary Focus): Clean Self-Service Password Update -->
      <aside class="profile-card pwd-card" aria-labelledby="pwd-title">
        <header class="pwd-head">
          <h2 id="pwd-title">修改登录密码</h2>
          <p>更新后其他已登录终端将自动下线</p>
        </header>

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
              placeholder="设置新密码（至少 8 位）"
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
      </aside>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight, EditPen } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { computed, nextTick, onMounted, ref } from "vue";
import {
  errorMessage,
  getProfile,
  permission,
  updatePersonalName,
  updatePersonalPassword,
  type Device,
  type ProfileGrant,
  type UserProfile,
} from "../../api/thesis";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import ProfileAvatar from "./ProfileAvatar.vue";

interface ScopeGroupItem {
  key: string;
  title: string;
  devices: Device[];
}

interface RoleBlock {
  roleId: string;
  roleName: string;
  isPlatform: boolean;
  capSummary: string;
  summaryBadge: string;
  scopeGroups: ScopeGroupItem[];
}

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

function cleanCapLabel(name: string): string {
  return name.replace("与工况", "").replace("运维手册检索", "手册检索");
}

const roleBlocks = computed<RoleBlock[]>(() => {
  const data = profile.value;
  if (!data) return [];

  const permNameMap = new Map(data.permissionCatalog.map((p) => [p.id, cleanCapLabel(p.name)]));
  const deviceByCode = new Map(data.devices.map((d) => [d.code, d]));
  const grouped = new Map<string, ProfileGrant[]>();

  for (const g of data.grants) {
    const list = grouped.get(g.roleId);
    if (list) list.push(g);
    else grouped.set(g.roleId, [g]);
  }

  const blocks: RoleBlock[] = [];

  for (const [roleId, grants] of grouped.entries()) {
    const first = grants[0];
    if (roleId === "administrator") {
      blocks.push({
        roleId,
        roleName: first.roleName,
        isPlatform: true,
        capSummary: "负责全平台账号、设备分组与角色权限配置",
        summaryBadge: "全平台",
        scopeGroups: [],
      });
      continue;
    }

    const capNames = first.permissions
      .filter((id) => id !== permission.manage)
      .map((id) => permNameMap.get(id) ?? id);
    const capSummary = capNames.length ? `可用能力：${capNames.join(" · ")}` : "基础访问权限";

    const scopeGroups: ScopeGroupItem[] = [];
    const seenGroups = new Set<string>();
    const directDevices: Device[] = [];
    const coveredCodes = new Set<string>();

    for (const g of grants) {
      if (g.groupId && !seenGroups.has(g.groupId)) {
        seenGroups.add(g.groupId);
        const members = data.devices.filter((d) => d.group?.id === g.groupId);
        members.forEach((d) => coveredCodes.add(d.code));
        scopeGroups.push({
          key: `g:${g.groupId}`,
          title: g.groupName || g.groupId,
          devices: members,
        });
      } else if (!g.groupId && g.deviceCode) {
        const found = deviceByCode.get(g.deviceCode) ?? {
          code: g.deviceCode,
          name: g.deviceName || g.deviceCode,
          area: "",
          type: "",
          status: "normal",
          metrics: [],
          latest: {},
          updatedAt: "",
        };
        if (!directDevices.some((d) => d.code === found.code)) {
          directDevices.push(found);
          coveredCodes.add(found.code);
        }
      }
    }

    if (directDevices.length) {
      scopeGroups.push({
        key: "direct",
        title: scopeGroups.length ? "单机补充授权" : "指定授权设备",
        devices: directDevices,
      });
    }

    const groupCount = seenGroups.size;
    const summaryBadge =
      groupCount > 0
        ? `覆盖 ${groupCount} 组 · ${coveredCodes.size} 台`
        : `${coveredCodes.size} 台设备`;

    blocks.push({
      roleId,
      roleName: first.roleName,
      isPlatform: false,
      capSummary,
      summaryBadge,
      scopeGroups,
    });
  }

  blocks.sort((a, b) => Number(b.isPlatform) - Number(a.isPlatform));
  return blocks;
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
  if (newBytes.value < 8 || newBytes.value > 72) {
    pwdError.value = "新密码长度须为 8–72 位";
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
    pwdSuccess.value = "密码已更新，当前窗口已自动续期";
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
  grid-template-columns: minmax(0, 1.45fr) minmax(340px, 1fr);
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

/* ==================== Left Card: Identity + Role Scope ==================== */
.identity-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px 24px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--border);
}

.identity-left {
  display: flex;
  align-items: center;
  gap: 15px;
}

.identity-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.identity-title h1 {
  margin: 0;
  font-size: 23px;
  font-weight: 700;
  letter-spacing: -0.025em;
}

.edit-name-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  color: var(--muted);
  font-size: 12.5px;
  font-weight: 560;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.edit-name-btn:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.name-edit-form {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.name-edit-input {
  width: min(210px, 55vw);
}
.prof-btn.compact {
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  border-radius: var(--radius-sm);
}

.cred-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--status-normal);
}
.cred-state i {
  width: 7.5px;
  height: 7.5px;
  border-radius: 50%;
  background: var(--status-normal);
}

.identity-account {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--muted);
}

.coverage-stat {
  text-align: right;
}
.coverage-stat span {
  display: block;
  font-size: 12.5px;
  color: var(--muted);
}
.coverage-stat strong {
  display: block;
  margin-top: 3px;
  font-size: 25px;
  font-weight: 720;
  line-height: 1.1;
  color: var(--ink);
}
.coverage-stat strong small {
  margin-left: 3px;
  font-size: 13.5px;
  font-weight: 520;
  color: var(--muted);
}

/* ==================== Role & Grouped Equipment Blocks ==================== */
.roles-section {
  margin-top: 20px;
  display: grid;
  gap: 14px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.section-head h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 680;
}

.manage-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--accent);
}
.manage-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.role-blocks {
  display: grid;
  gap: 14px;
}

.role-block {
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-raised);
  padding: 16px 18px;
  display: grid;
  gap: 14px;
}

.role-block.is-platform {
  border-color: color-mix(in srgb, var(--accent) 24%, var(--border));
  background: color-mix(in srgb, var(--accent-soft) 45%, var(--surface));
}

.role-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
}

.role-block-head h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 680;
  color: var(--ink);
}
.role-block.is-platform .role-block-head h3 {
  color: var(--accent);
}

.role-block-head p {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--muted);
  line-height: 1.45;
}

.scope-badge {
  flex: none;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  font-size: 13px;
  font-weight: 620;
  color: var(--ink);
}

.scope-groups-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
  gap: 12px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}

.scope-group-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  padding: 12px 14px;
  display: grid;
  align-content: start;
  gap: 10px;
}

.scope-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.scope-group-head strong {
  font-size: 14.5px;
  font-weight: 660;
}
.scope-group-head span {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
}

.scope-device-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.device-tag {
  display: inline-flex;
  align-items: center;
  padding: 4px 9px;
  border-radius: 6px;
  background: var(--surface-raised);
  border: 1px solid color-mix(in srgb, var(--border) 85%, transparent);
  color: var(--ink);
  font-size: 13px;
  font-weight: 540;
  transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
}
.device-tag:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.empty-group-note,
.empty-grants {
  margin: 0;
  font-size: 13.5px;
  color: var(--muted);
}

/* ==================== Right Card: Clean Password Form ==================== */
.pwd-head {
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border);
}
.pwd-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 680;
}
.pwd-head p {
  margin: 5px 0 0;
  font-size: 13.5px;
  color: var(--muted);
}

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
