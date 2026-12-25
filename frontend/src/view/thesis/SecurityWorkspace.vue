<template>
  <section ref="ledgerPage" class="sec-page governance-page" :class="{ 'compact-ledger': compact }" aria-label="加密与凭证">
    <header class="workspace-toolbar">
      <div class="workspace-tabs" role="group" aria-label="加密与凭证视图">
        <button
          type="button"
          :aria-pressed="activeTab === 'sandbox'"
          @click="activeTab = 'sandbox'"
        >
          越权拦截验证
        </button>
        <button
          type="button"
          :aria-pressed="activeTab === 'policy'"
          @click="activeTab = 'policy'"
        >
          解密条件试算
        </button>
        <button
          type="button"
          :aria-pressed="activeTab === 'keys'"
          @click="activeTab = 'keys'"
        >
          密钥签发记录
          <em v-if="view" class="mono">{{ filteredKeys.length }}</em>
        </button>
      </div>
      <el-button :loading="loading" @click="load">刷新</el-button>
    </header>

    <WorkspaceState v-if="!view && loading" busy title="正在读取凭证信息" />
    <WorkspaceState v-else-if="!view && error" error :title="error" @action="load" />
    <el-alert v-else-if="error" :title="error" type="error" :closable="false" show-icon />

    <template v-if="view">
      <!-- ==================== TAB 1: ONE-CLICK SECURITY DEMO ==================== -->
      <section v-if="activeTab === 'sandbox'" class="sec-panel" aria-label="越权拦截验证">
        <header class="sec-panel-head">
          <div>
            <h2>解密权限验证</h2>
            <p>使用独立沙箱验证访问权限，结果写入审计。</p>
          </div>
          <div v-if="canRunSandbox" class="sec-head-actions">
            <el-button
              type="primary"
              :loading="runningAll"
              :disabled="!!active && !runningAll"
              @click="runAllScenarios"
            >
              {{ runningAll ? "正在依次验证…" : "运行全部 4 项" }}
            </el-button>
          </div>
        </header>

        <el-alert v-if="sandboxError" :title="sandboxError" type="error" :closable="false" show-icon class="sec-inline-alert" />

        <div class="demo-grid">
          <article
            v-for="item in scenarios"
            :key="item.id"
            class="demo-card"
            :class="{
              'is-passed': results[item.id]?.verified === true,
              'is-failed': results[item.id]?.verified === false,
            }"
          >
            <header class="demo-card-head">
              <div class="demo-title-wrap">
                <span class="demo-letter mono">{{ item.id }}</span>
                <div>
                  <h3>{{ item.title }}</h3>
                  <span class="demo-expect" :class="item.expectTone">{{ item.expectLabel }}</span>
                </div>
              </div>
              <el-button
                v-if="canRunSandbox"
                size="small"
                :type="results[item.id] ? 'default' : 'primary'"
                :plain="!results[item.id]"
                :loading="active === item.id"
                :disabled="!!active"
                @click="run(item.id)"
              >
                {{ results[item.id] ? "重测" : "运行" }}
              </el-button>
            </header>

            <p class="demo-desc">{{ item.detail }}</p>

            <div v-if="results[item.id]" class="demo-result" role="status">
              <div class="demo-verdict" :class="results[item.id]!.verified ? 'ok' : 'bad'">
                <span class="demo-verdict-main">
                  {{ results[item.id]!.verified ? "验证通过" : "验证未通过" }} · {{ decisionLabel(results[item.id]!.decision) }}
                </span>
                <span class="demo-verdict-meta mono">
                  {{ results[item.id]!.elapsedMs.toFixed(1) }} ms · 已写审计
                </span>
              </div>

              <details class="scenario-detail">
                <summary>验证明细</summary>
                <p class="demo-policy">
                  <span>密文条件：</span>{{ policyLabel(results[item.id]!.policy) }}
                </p>

                <div v-if="results[item.id]!.subjects?.length" class="demo-subjects">
                  <div
                    v-for="sub in results[item.id]!.subjects"
                    :key="sub.oHash"
                    class="demo-subject-item"
                    :title="`主体绑定摘要：${sub.oHash}`"
                  >
                    <div class="demo-sub-top">
                      <strong>{{ sub.label }}</strong>
                      <span class="sub-tag" :class="sub.decrypted ? 'allow' : 'deny'">
                        {{ sub.decrypted ? "解密成功" : "已拒绝" }}
                      </span>
                    </div>
                    <p class="demo-sub-attrs">
                      持有属性：{{ sub.attributes.map(attributeLabel).join("、") || "无" }}
                    </p>
                  </div>
                </div>

                <div v-if="results[item.id]!.collusionCheck" class="collusion-chips">
                  <span class="c-chip" :class="{ ok: results[item.id]!.collusionCheck!.distinctVectors }">
                    主体绑定独立：{{ results[item.id]!.collusionCheck!.distinctVectors ? "通过" : "异常" }}
                  </span>
                  <span class="c-chip" :class="{ ok: results[item.id]!.collusionCheck!.unionMatched }">
                    并集覆盖策略：{{ results[item.id]!.collusionCheck!.unionMatched ? "是" : "否" }}
                  </span>
                  <span class="c-chip" :class="{ ok: !results[item.id]!.collusionCheck!.gcmAuthPassed }">
                    强拼解密拦截：{{ results[item.id]!.collusionCheck!.gcmAuthPassed ? "未拦截" : "已拦截" }}
                  </span>
                  <span class="c-chip" :class="{ ok: results[item.id]!.collusionCheck!.leakedBytes === 0 }">
                    未授权泄露：<b class="mono">{{ results[item.id]!.collusionCheck!.leakedBytes }} B</b>
                  </span>
                </div>
              </details>
            </div>
          </article>
        </div>
      </section>

      <!-- ==================== TAB 2: GUIDED POLICY & KEY CHECKER ==================== -->
      <section v-else-if="activeTab === 'policy'" class="sec-panel" aria-label="解密条件试算">
        <header class="sec-panel-head">
          <div>
            <h2>解密条件试算</h2>
            <p>选取一条历史签发记录，核对它是否满足资料的解密条件。</p>
          </div>
        </header>

        <details class="parameter-details">
          <summary>在线加密参数</summary>
          <dl>
            <div><dt>加密方案</dt><dd>{{ schemeLabel(view.scheme) }} + AES-256-GCM</dd></div>
            <div><dt>格维度</dt><dd class="mono">{{ view.parameters.n }}</dd></div>
            <div><dt>模数</dt><dd class="mono">{{ modulusDisplay }}</dd></div>
            <div><dt>属性全集</dt><dd class="mono">{{ view.parameters.universeSize }}</dd></div>
            <div><dt>噪声参数</dt><dd class="mono">σ = {{ view.parameters.noiseSigma }}</dd></div>
            <div><dt>参数标识</dt><dd class="mono">{{ view.paramsId }}</dd></div>
          </dl>
        </details>

        <div class="checker-controls">
          <div class="checker-step">
            <label for="sec-resource-select">
              <span class="step-num mono">1</span> 加密资料
            </label>
            <el-select id="sec-resource-select" filterable v-model="resourceId" class="checker-select" aria-label="选择已加密资料">
              <el-option-group v-for="grp in groupedPolicies" :key="grp.label" :label="grp.label">
                <el-option
                  v-for="entry in grp.items"
                  :key="entry.resourceId"
                  :label="entry.title"
                  :value="entry.resourceId"
                />
              </el-option-group>
            </el-select>
          </div>

          <div class="checker-step">
            <label for="sec-key-select">
              <span class="step-num mono">2</span> 签发记录
            </label>
            <el-select
              id="sec-key-select"
              popper-class="key-record-picker"
              filterable
              v-model="selectedKeyId"
              class="checker-select"
              clearable
              placeholder="选择已签发的属性密钥"
              :disabled="!comparableKeys.length"
              aria-label="选择属性密钥"
            >
              <el-option
                v-for="key in comparableKeys"
                :key="key.keyId"
                :value="key.keyId"
                :label="`${keyScopeLabel(key.attributes)} · ${key.username} · ${key.name} · ${actorLabel(key.actor)} · 版本 ${key.revision} · ${date.format(new Date(key.issuedAt))}`"
                class="key-choice"
              >
                <span class="choice-title">{{ keyScopeLabel(key.attributes) }} · {{ actorLabel(key.actor) }}</span>
                <span class="choice-meta">{{ key.username }} · 版本 {{ key.revision }} · {{ date.format(new Date(key.issuedAt)) }}</span>
              </el-option>
            </el-select>
          </div>
        </div>

        <template v-if="policy">
          <div
            class="verdict-banner"
            :class="comparison ? comparison.kind : 'neutral'"
            role="status"
          >
            <div class="verdict-main">
              <strong>
                <template v-if="!selectedKey">请选择要核对的签发记录</template>
                <template v-else-if="comparison?.kind === 'match'">记录中的属性满足密文策略</template>
                <template v-else-if="comparison?.kind === 'denied'">记录中的属性缺少策略要求</template>
                <template v-else>当前策略暂不支持自动核验</template>
              </strong>
              <p v-if="selectedKey">这是签发时的属性，实际访问仍需通过当前权限校验。</p>
            </div>
            <span v-if="selectedKey" class="verdict-key-badge">
              {{ selectedKey.name }} · {{ actorLabel(selectedKey.actor) }} · {{ keyScopeLabel(selectedKey.attributes) }}
            </span>
          </div>

          <div class="clause-grid" aria-label="解密条件核对清单">
            <section
              v-for="(clause, cIdx) in policyClauses"
              :key="cIdx"
              class="clause-card"
            >
              <header class="clause-head">
                <div class="clause-title">
                  <span class="clause-idx mono">条件 {{ cIdx + 1 }}</span>
                  <strong>{{ clause.attrs.length > 1 ? "任选一项" : "必需项" }}</strong>
                </div>
                <span v-if="!selectedKey" class="cond-pill neutral">待试算</span>
                <span v-else-if="clause.satisfied" class="cond-pill held">已满足</span>
                <span v-else class="cond-pill missing">未满足</span>
              </header>

              <div class="clause-items">
                <div
                  v-for="item in clause.items"
                  :key="item.attr"
                  class="clause-item"
                  :class="item.state"
                >
                  <span class="cond-name">{{ attributeLabel(item.attr) }}</span>
                  <span class="cond-pill" :class="item.state">{{ item.badge }}</span>
                </div>
              </div>
            </section>
          </div>

          <!-- Academic SPM Matrix Collapsed by Default -->
          <details class="spm-details">
            <summary>
              <span>策略表达式、小策略矩阵与重构向量</span>
              <span class="spm-hint">{{ policy.matrix.rows.length }} 行</span>
            </summary>
            <div class="spm-body">
              <p>{{ policyLabel(policy.expression) }}</p>
              <p v-if="comparison?.kind === 'match'" class="spm-vector mono">
                目标重构系数向量：({{ comparison.vector.join(", ") }})
              </p>
              <div class="matrix-wrap">
                <table aria-label="小策略矩阵">
                  <thead>
                    <tr>
                      <th scope="col">对应属性</th>
                      <th v-for="(_, index) in policy.matrix.rows[0]" :key="index" scope="col">列 {{ index + 1 }}</th>
                      <th v-if="selectedKey" scope="col">匹配状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="(row, index) in policy.matrix.rows"
                      :key="index"
                      :class="{
                        'matrix-held': keyAttributes.has(policy.matrix.labels[index]),
                        'matrix-selected': comparison?.selected.includes(index),
                      }"
                    >
                      <th scope="row">{{ attributeLabel(policy.matrix.labels[index]) }}</th>
                      <td v-for="(entry, column) in row" :key="column" :class="{ nonzero: entry !== 0 }">{{ entry }}</td>
                      <td v-if="selectedKey" class="matrix-status">
                        {{ comparison?.selected.includes(index) ? "参与重构" : keyAttributes.has(policy.matrix.labels[index]) ? "已具备" : "缺少" }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </details>
        </template>
      </section>

      <!-- ==================== TAB 3: KEY ISSUANCE LEDGER ==================== -->
      <section v-else class="sec-panel keys-panel" aria-label="密钥签发记录">
        <div class="keys-toolbar">
          <div class="keys-filters">
            <el-input v-model.trim="keyQuery" clearable :prefix-icon="Search" class="key-search"
              placeholder="账号、姓名或凭证编号" aria-label="搜索签发记录" />
            <el-select v-model="actorFilter" class="actor-filter" placeholder="全部主体" aria-label="按访问主体筛选">
              <el-option label="全部主体" value="" />
              <el-option label="人工会话" value="human" />
              <el-option label="数据专家" value="data" />
              <el-option label="运维专家" value="maintenance" />
            </el-select>
            <el-checkbox v-model="includeTestKeys">包含测试记录</el-checkbox>
            <button v-if="hasKeyFilters" class="ledger-reset" type="button"
              @click="resetKeyFilters">重置</button>
          </div>
          <span class="keys-note">仅展示签发信息，私钥内容不可见</span>
        </div>

        <div class="keys-table-wrap">
          <WorkspaceState v-if="!pagedKeys.length" :filtered="hasKeyFilters" @action="resetKeyFilters"
            :title="hasKeyFilters ? '没有匹配的签发记录' : '暂无密钥签发记录'" />
          <el-table v-else :data="pagedKeys" height="clamp(330px, calc(100dvh - 315px), 860px)" row-key="keyId">
            <el-table-column type="expand">
              <template #default="{ row }">
                <div class="key-detail">
                  <div v-if="compact" class="key-meta-line">
                    <span>{{ schemeLabel(row.scheme) }}</span>
                    <span>{{ row.attributes.length }} 项属性</span>
                    <span>原始密钥 {{ (row.keyBytes / 1024).toFixed(1) }} KiB</span>
                    <span>签发 {{ row.extractMs.toFixed(1) }} ms</span>
                  </div>
                  <div class="key-detail-heading">
                    <strong>{{ keyScopeLabel(row.attributes) }}</strong>
                    <button v-if="comparableKeys.some(k => k.keyId === row.keyId)" type="button" class="ledger-reset"
                      @click="selectedKeyId = row.keyId; activeTab = 'policy'">用此凭证试算</button>
                  </div>
                  <div class="key-attr-list">
                    <span v-for="attr in row.attributes" :key="attr" class="key-attr-chip" :title="attr">{{ attributeLabel(attr) }}</span>
                  </div>
                  <p class="key-meta-line mono">
                    <span>凭证编号：{{ row.keyId }}</span>
                    <span>绑定摘要：{{ row.vectorHash.slice(0, 24) }}…</span>
                  </p>
                </div>
              </template>
            </el-table-column>
            <el-table-column v-if="compact" label="签发记录（UTC+8）">
              <template #default="{ row }">
                <div class="ledger-summary">
                  <strong>{{ row.name }} · {{ actorLabel(row.actor) }}</strong>
                  <span class="mono">版本 {{ row.revision }}</span>
                </div>
                <time class="ledger-secondary mono" :datetime="row.issuedAt">{{ date.format(new Date(row.issuedAt)) }} · {{ row.username }}</time>
              </template>
            </el-table-column>
            <template v-else>
            <el-table-column label="账号 / 访问主体" min-width="162">
              <template #default="{ row }">
                <strong>{{ row.name }}</strong>
                <span class="ledger-secondary">{{ row.username }} · {{ actorLabel(row.actor) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="方案 / 权限版本" min-width="138">
              <template #default="{ row }">
                {{ schemeLabel(row.scheme) }}
                <span class="ledger-secondary">版本 {{ row.revision }}</span>
              </template>
            </el-table-column>
            <el-table-column label="属性数" width="86" align="right">
              <template #default="{ row }"><strong class="mono">{{ row.attributes.length }}</strong></template>
            </el-table-column>
            <el-table-column label="原始密钥大小" min-width="130" align="right">
              <template #default="{ row }">
                <span class="mono" :title="`原始数组 ${row.keyBytes.toLocaleString('zh-CN')} 字节，实际文件占用另计`">
                  {{ (row.keyBytes / 1024).toFixed(1) }} KiB
                </span>
              </template>
            </el-table-column>
            <el-table-column label="签发耗时" min-width="100" align="right">
              <template #default="{ row }"><span class="mono">{{ row.extractMs.toFixed(1) }} ms</span></template>
            </el-table-column>
            <el-table-column label="签发时间" min-width="142">
              <template #default="{ row }"><span class="mono">{{ date.format(new Date(row.issuedAt)) }}</span></template>
            </el-table-column>
            </template>
          </el-table>
        </div>

        <footer v-if="filteredKeys.length > 10" class="table-footer" aria-label="密钥台账分页栏">
          <span class="table-footer-meta mono" aria-live="polite">
            共 <strong>{{ filteredKeys.length }}</strong> 条 · 第 <strong>{{ keysPage }}</strong> / <strong>{{ keysTotalPages }}</strong> 页
          </span>
          <el-pagination
            v-model:current-page="keysPage"
            v-model:page-size="keysPageSize"
            :page-sizes="[10, 20, 50]"
            :pager-count="5"
            :total="filteredKeys.length"
            background
            :layout="compact ? 'sizes, prev, next' : 'sizes, prev, pager, next'"
            @size-change="keysPage = 1"
          />
        </footer>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import WorkspaceState from "./WorkspaceState.vue";
import { useLedgerLayout } from "./useLedgerLayout";
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { activeSession, errorMessage, getVaultSecurity, hasPermission, permission, runVaultSandbox, type SandboxCase, type SandboxResult, type VaultSecurityView } from "../../api/thesis";
import { actorLabel, keyScopeLabel, attributeLabel, decisionLabel, policyLabel, schemeLabel } from "./securityLabels";
import { ElCheckbox } from "element-plus";
import "element-plus/es/components/checkbox/style/css";
import { Search } from "@element-plus/icons-vue";
import { comparePolicy } from "./securityPolicy";

const canRunSandbox = computed(() => !activeSession.value?.granularAccess || hasPermission(permission.sandbox));
const { ledgerPage, compact } = useLedgerLayout();
const activeTab = ref<"sandbox" | "policy" | "keys">("sandbox");
const view = shallowRef<VaultSecurityView>();
const resourceId = ref("");
const selectedKeyId = ref("");
const loading = ref(false);
const error = ref("");
const active = ref<SandboxCase>();
const runningAll = ref(false);
const sandboxError = ref("");
const results = ref<Partial<Record<SandboxCase, SandboxResult>>>({});

const actorFilter = ref("");
const keyQuery = ref("");
const includeTestKeys = ref(false);
const keysPage = ref(1);
const keysPageSize = ref(10);

const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Shanghai" });

const scenarios: ReadonlyArray<{
  id: SandboxCase;
  title: string;
  expectLabel: string;
  expectTone: "allow" | "deny";
  detail: string;
}> = [
  {
    id: "A",
    title: "正常授权解密",
    expectLabel: "预期：允许解密",
    expectTone: "allow",
    detail: "主体具备目标设备的读取属性，可解密数据密钥并通过 AES-GCM 完整性校验。",
  },
  {
    id: "B",
    title: "越权用户拦截",
    expectLabel: "预期：策略拒绝",
    expectTone: "deny",
    detail: "账号缺少目标设备的数据访问权限，即使拿到密文信封也无法解出数据密钥。",
  },
  {
    id: "C",
    title: "跨角色 AI 隔离",
    expectLabel: "预期：策略拒绝",
    expectTone: "deny",
    detail: "运维 AI 试图读取仅授权给数据 AI 的传感器采样密文，被密文访问策略直接拒绝。",
  },
  {
    id: "D",
    title: "双密钥抗合谋",
    expectLabel: "预期：拦截且 0 泄露",
    expectTone: "deny",
    detail: "两把私钥各自缺少必要属性，组合后仍无法解密同一份密文。",
  },
];

const modulusDisplay = computed(() => {
  const q = view.value?.parameters.q;
  if (!q) return "—";
  const exp = Math.log2(q);
  return Number.isInteger(exp) ? `2^${exp}` : q.toLocaleString("zh-CN");
});

const groupedPolicies = computed(() => {
  const list = view.value?.policies ?? [];
  const telemetry = list.filter((p) => p.resourceId.startsWith("telemetry:"));
  const docs = list.filter((p) => !telemetry.includes(p));
  return [
    ...(telemetry.length ? [{ label: "设备历史数据", items: telemetry }] : []),
    ...(docs.length ? [{ label: "加密运维手册（按章节）", items: docs }] : []),
  ];
});

const policy = computed(() => view.value?.policies.find((entry) => entry.resourceId === resourceId.value));

function isSyntheticTestAccount(name: string) {
  return /^(?:verify|smoke|bench|test|ernie_smoke)/i.test(name) || /_[0-9a-f]{8,}(?:_[a-z]+)?$/i.test(name);
}

interface PolicyClauseItem {
  attr: string;
  state: "used" | "held" | "alt" | "missing" | "neutral";
  badge: string;
}
interface PolicyClause {
  attrs: string[];
  satisfied: boolean;
  items: PolicyClauseItem[];
}

const policyClauses = computed<PolicyClause[]>(() => {
  const current = policy.value;
  if (!current) return [];
  const selectedAttrs = new Set(
    (comparison.value?.selected ?? []).map((idx) => current.matrix.labels[idx]).filter(Boolean),
  );
  // Split top-level AND clauses; each clause is either a single attribute or an OR group "(a OR b)".
  const rawClauses = current.expression
    .split(/\s+AND\s+/i)
    .map((part) => part.trim().replace(/^\((.*)\)$/, "$1").trim())
    .filter(Boolean);

  return rawClauses.map((clauseText) => {
    const attrs = clauseText.split(/\s+OR\s+/i).map((a) => a.trim()).filter(Boolean);
    const heldList = attrs.filter((attr) => keyAttributes.value.has(attr));
    const satisfied = heldList.length > 0;
    const isOr = attrs.length > 1;
    const items: PolicyClauseItem[] = attrs.map((attr) => {
      if (!selectedKey.value) return { attr, state: "neutral", badge: isOr ? "任选其一" : "必需项" };
      if (selectedAttrs.has(attr)) return { attr, state: "used", badge: "参与解密" };
      if (keyAttributes.value.has(attr)) return { attr, state: "held", badge: "已具备" };
      if (isOr && satisfied) return { attr, state: "alt", badge: "无需此项" };
      return { attr, state: "missing", badge: isOr ? "缺少" : "密钥缺少此项" };
    });
    return { attrs, satisfied, items };
  });
});

const comparableKeys = computed(() => {
  const all = view.value?.keys.filter(
    (key) => !key.isSandbox && key.paramsId === view.value?.paramsId && key.scheme === view.value?.scheme,
  ) ?? [];
  const real = all.filter((k) => !isSyntheticTestAccount(k.name));
  return real.length ? real : all;
});

const selectedKey = computed(() => comparableKeys.value.find((key) => key.keyId === selectedKeyId.value));
const keyAttributes = computed(() => new Set(selectedKey.value?.attributes));
const comparison = computed(() =>
  policy.value && selectedKey.value
    ? comparePolicy(policy.value.expression, policy.value.matrix, keyAttributes.value)
    : undefined,
);

const hasKeyFilters = computed(() => !!(keyQuery.value || actorFilter.value || includeTestKeys.value));
function resetKeyFilters() {
  keyQuery.value = "";
  actorFilter.value = "";
  includeTestKeys.value = false;
}

const filteredKeys = computed(() => {
  const list = view.value?.keys ?? [];
  const term = keyQuery.value.toLowerCase();
  return list.filter((key) => {
    if (term && ![key.name, key.username, key.keyId].some(value => value.toLowerCase().includes(term))) return false;
    if (!includeTestKeys.value && isSyntheticTestAccount(key.name)) return false;
    if (actorFilter.value && key.actor !== actorFilter.value) return false;
    return true;
  });
});

const keysTotalPages = computed(() => Math.max(1, Math.ceil(filteredKeys.value.length / keysPageSize.value)));
const pagedKeys = computed(() => {
  const start = (keysPage.value - 1) * keysPageSize.value;
  return filteredKeys.value.slice(start, start + keysPageSize.value);
});

watch(comparableKeys, (keys) => {
  if (!keys.some((k) => k.keyId === selectedKeyId.value)) {
    selectedKeyId.value = keys[0]?.keyId ?? "";
  }
}, { immediate: true });

watch([actorFilter, includeTestKeys, keyQuery], () => {
  keysPage.value = 1;
});

watch(() => filteredKeys.value.length, () => {
  if (keysPage.value > keysTotalPages.value) keysPage.value = 1;
});

async function load() {
  loading.value = true;
  error.value = "";
  try {
    view.value = await getVaultSecurity();
    if (!policy.value) resourceId.value = view.value.policies[0]?.resourceId ?? "";
    if (!selectedKey.value && comparableKeys.value.length) {
      selectedKeyId.value = comparableKeys.value[0].keyId;
    }
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

async function run(scenario: SandboxCase) {
  if (active.value) return;
  delete results.value[scenario];
  active.value = scenario;
  sandboxError.value = "";
  try {
    results.value[scenario] = await runVaultSandbox(scenario);
  } catch (cause) {
    sandboxError.value = errorMessage(cause);
  } finally {
    active.value = undefined;
  }
}

async function runAllScenarios() {
  if (active.value || runningAll.value) return;
  results.value = {};
  runningAll.value = true;
  sandboxError.value = "";
  try {
    for (const item of scenarios) {
      active.value = item.id;
      results.value[item.id] = await runVaultSandbox(item.id);
    }
  } catch (cause) {
    sandboxError.value = errorMessage(cause);
  } finally {
    active.value = undefined;
    runningAll.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.sec-page {
  width: 100%;
  grid-template-columns: minmax(0, 1fr);
  display: grid;
  gap: 14px;
  align-content: start;
  font-size: 14px;
}

.parameter-details {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--surface-raised);
  font-size: 13px;
}
.parameter-details summary {
  width: fit-content;
  color: var(--muted);
  cursor: pointer;
}
.parameter-details dl {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 22px;
  margin: 12px 0 0;
}
.parameter-details dt { color: var(--muted); }
.parameter-details dd {
  margin: 2px 0 0;
  overflow-wrap: anywhere;
}

/* Main Panel */
.sec-panel {
  min-width: 0;
  padding: 18px 20px;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
  box-shadow: none;
  display: grid;
  gap: 16px;
}
.sec-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}
.sec-panel-head h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 660;
}
.sec-panel-head p {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 13px;
}
.sec-inline-alert {
  margin: 0;
}

/* Tab 1: 2x2 Demo Cards */
.demo-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 40px;
}
.demo-card {
  display: flex;
  flex-direction: column;
  gap: 11px;
  min-width: 0;
  padding: 23px 0;
  border-top: 1px solid var(--border);
  transition: border-color 160ms ease, box-shadow 160ms ease;
}
.demo-card.is-passed {
  border-color: color-mix(in srgb, var(--status-normal) 42%, var(--border));
}
.demo-card.is-failed {
  border-color: color-mix(in srgb, var(--status-critical) 48%, var(--border));
}
.demo-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.demo-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.demo-letter {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 14px;
  font-weight: 700;
}
.demo-title-wrap h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.3;
}
.demo-expect {
  display: inline-block;
  margin-top: 2px;
  font-size: 13px;
  font-weight: 560;
}
.demo-expect.allow {
  color: var(--status-normal);
}
.demo-expect.deny {
  color: var(--status-warning);
}
.demo-desc {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.55;
}
.demo-result {
  display: grid;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
.demo-verdict {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding: 8px 11px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 640;
}
.demo-verdict.ok {
  background: color-mix(in srgb, var(--status-normal) 12%, transparent);
  color: var(--status-normal);
}
.demo-verdict.bad {
  background: var(--danger-soft);
  color: var(--status-critical);
}
.demo-verdict-meta {
  font-size: 13px;
  font-weight: 500;
  opacity: 0.9;
}
.demo-policy {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink);
  line-height: 1.5;
}
.demo-policy span {
  color: var(--muted);
}
.demo-subjects {
  display: grid;
  gap: 7px;
}
.demo-subject-item {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
}
.demo-sub-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}
.sub-tag {
  padding: 1px 7px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 620;
}
.sub-tag.allow {
  background: color-mix(in srgb, var(--status-normal) 13%, transparent);
  color: var(--status-normal);
}
.sub-tag.deny {
  background: var(--danger-soft);
  color: var(--status-critical);
}
.demo-sub-attrs {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.45;
}
.collusion-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.c-chip {
  padding: 3px 9px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--muted);
  font-size: 13px;
}
.c-chip.ok {
  border-color: color-mix(in srgb, var(--status-normal) 35%, var(--border));
  color: var(--status-normal);
}

/* Tab 2: Guided Policy Checker */
.checker-controls {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.checker-step {
  min-width: 0;
  display: grid;
  gap: 7px;
}
.checker-step label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 620;
  color: var(--ink);
}
.step-num {
  width: 20px;
  height: 20px;
  display: inline-grid;
  place-items: center;
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 13px;
  font-weight: 700;
}
.checker-select {
  width: 100%;
}

.verdict-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-raised);
}
.verdict-banner.match {
  border-color: color-mix(in srgb, var(--status-normal) 38%, var(--border));
  background: color-mix(in srgb, var(--status-normal) 9%, var(--surface));
}
.verdict-banner.denied {
  border-color: color-mix(in srgb, var(--status-critical) 38%, var(--border));
  background: color-mix(in srgb, var(--status-critical) 8%, var(--surface));
}
.verdict-main strong {
  display: block;
  font-size: 15px;
  font-weight: 660;
}
.verdict-banner.match .verdict-main strong {
  color: var(--status-normal);
}
.verdict-banner.denied .verdict-main strong {
  color: var(--status-critical);
}
.verdict-main p {
  margin: 5px 0 0;
  color: var(--ink);
  font-size: 13px;
  line-height: 1.5;
}
.verdict-main p span {
  color: var(--muted);
}
.verdict-key-badge {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12.5px;
  font-weight: 580;
}

.clause-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 12px;
}
.clause-card {
  display: grid;
  gap: 10px;
  padding: 14px 4px;
  border-top: 1px solid var(--border);
  align-content: start;
}
.clause-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.clause-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.clause-title strong {
  font-size: 13px;
  font-weight: 620;
  color: var(--ink);
}
.clause-idx {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--inset);
  color: var(--muted);
  font-size: 13px;
  font-weight: 620;
}
.clause-items {
  display: grid;
  gap: 7px;
}
.clause-item {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 0;
}
.cond-name {
  font-size: 13px;
  font-weight: 560;
  color: var(--ink);
}
.clause-item.alt .cond-name {
  color: var(--muted);
  font-weight: 500;
}
.cond-pill {
  flex: none;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 600;
}
.cond-pill.used {
  background: var(--accent-soft);
  color: var(--accent);
}
.cond-pill.held {
  background: color-mix(in srgb, var(--status-normal) 14%, transparent);
  color: var(--status-normal);
}
.cond-pill.alt {
  background: var(--inset);
  color: var(--muted);
  font-weight: 500;
}
.cond-pill.missing {
  background: var(--danger-soft);
  color: var(--status-critical);
}
.cond-pill.neutral {
  background: var(--inset);
  color: var(--muted);
}

/* Collapsible SPM Academic Matrix */
.spm-details {
  border: 1px solid var(--border);
  border-radius: 11px;
  background: var(--surface-raised);
  overflow: hidden;
}
.spm-details summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  list-style: none;
}
.spm-details summary::-webkit-details-marker {
  display: none;
}
.spm-hint {
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
}
.spm-body {
  padding: 0 14px 14px;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.spm-vector {
  margin: 10px 0 8px;
  font-size: 12.5px;
  color: var(--accent);
  font-weight: 600;
}
.matrix-wrap {
  overflow-x: auto;
  margin-top: 8px;
}
.matrix-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.matrix-wrap th,
.matrix-wrap td {
  border-bottom: 1px solid var(--border);
  padding: 7px 9px;
}
.matrix-wrap th {
  color: var(--muted);
  font-weight: 550;
  text-align: left;
}
.matrix-wrap td {
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.matrix-wrap td.nonzero {
  color: var(--accent);
  font-weight: 680;
  background: var(--accent-soft);
}
.matrix-status {
  font-size: 12.5px;
  color: var(--muted);
}
.matrix-held th,
.matrix-held .matrix-status {
  background: var(--surface-raised);
  color: var(--ink);
}
.matrix-selected th,
.matrix-selected .matrix-status {
  color: var(--accent);
  background: var(--accent-soft);
}

/* Tab 3: Key Issuance Ledger */
.keys-panel {
  grid-template-columns: minmax(0, 1fr);
  padding: 0;
  gap: 0;
  overflow: hidden;
}
.keys-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border);
}
.key-search { width: min(225px, 100%); }
.compact-ledger .keys-toolbar { padding: 12px; gap: 6px; }
.compact-ledger .keys-filters { gap: 6px 8px; }
.compact-ledger .key-search { flex: 1 1 130px; min-width: 0; }
.compact-ledger .actor-filter { width: 112px; }
.compact-ledger .key-detail { padding: 8px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.keys-note { color: var(--muted); font-size: 13px; }
.key-detail-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.scenario-detail summary { color: var(--accent); font-size: 13px; cursor: pointer; }
.scenario-detail[open] > * + * { margin-top: 12px; }
.keys-filters {
  flex: 1 1 560px;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.actor-filter {
  width: 140px;
}
.keys-table-wrap {
  min-width: 0;
  padding: 0 8px;
}
.key-detail {
  padding: 8px 18px;
  display: grid;
  gap: 8px;
}
.key-attr-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 255px), 1fr));
  gap: 7px 20px;
}
.key-detail-label {
  color: var(--muted);
  font-size: 12.5px;
}
.key-attr-chip { font-size: 13px; overflow-wrap: anywhere; }
.key-meta-line {
  overflow-wrap: anywhere;
  margin: 6px 0 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  color: var(--muted);
  font-size: 13px;
}

@media (max-width: 860px) {
  .demo-grid,
  .checker-controls {
    grid-template-columns: 1fr;
  }
}
</style>

<style>
.key-record-picker .el-select-dropdown__item.key-choice {
  height: auto; min-height: 54px; padding-block: 7px; line-height: 1.5;
  white-space: normal; max-width: min(480px, calc(100vw - 36px)); overflow-wrap: anywhere;
}
.key-record-picker .choice-title { display: block; font-weight: 600; font-size: 13px; }
.key-record-picker .choice-meta { display: block; font-size: 12px; font-weight: 450; color: var(--muted); font-variant-numeric: tabular-nums; }
</style>
