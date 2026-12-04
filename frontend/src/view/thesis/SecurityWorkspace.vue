<template>
  <section class="security-workspace" aria-labelledby="security-title">
    <header class="security-head">
      <div>
        <h1 id="security-title">加密与凭证</h1>
        <p>查看在线公参、资源策略和主体密钥签发记录。</p>
      </div>
      <el-button :loading="loading" @click="load">刷新数据</el-button>
    </header>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <template v-if="view">
      <div class="security-grid">
        <section class="security-panel">
          <h2>{{ schemeLabel(view.scheme) }}</h2>
          <dl class="parameter-list">
            <div><dt>格维度 n</dt><dd>{{ view.parameters.n }}</dd></div>
            <div><dt>模数 q</dt><dd>{{ view.parameters.q.toLocaleString("zh-CN") }}</dd></div>
            <div><dt>属性全集</dt><dd>{{ view.parameters.universeSize }}</dd></div>
            <div><dt>噪声参数 σ</dt><dd>{{ view.parameters.noiseSigma }}</dd></div>
          </dl>
          <p class="security-meta" :title="view.paramsId">参数档案 <code>{{ view.paramsId.slice(0, 16) }}</code></p>
        </section>

        <section v-if="policy" class="security-panel matrix-panel">
          <header class="panel-head">
            <h2>访问策略矩阵</h2>
            <el-select v-model="resourceId" class="policy-picker" aria-label="受保护资源">
              <el-option v-for="entry in view.policies" :key="entry.resourceId" :label="entry.title" :value="entry.resourceId" />
            </el-select>
          </header>
          <p class="policy-expression">{{ policyLabel(policy.expression) }}</p>
          <div class="policy-comparison">
            <el-select v-model="selectedKeyId" class="policy-picker" clearable placeholder="选择凭证进行对照" aria-label="对照已签发凭证" :disabled="!comparableKeys.length">
              <el-option v-for="key in comparableKeys" :key="key.keyId" :value="key.keyId"
                :label="`${key.name} · ${actorLabel(key.actor)} · 版本 ${key.revision} · ${key.keyId.slice(0, 8)}`" />
            </el-select>
            <span v-if="!comparableKeys.length" class="security-meta">暂无与当前参数匹配的凭证</span>
            <span v-else-if="comparison" class="comparison-status" :data-status="comparison.kind" role="status">
              {{ comparison.kind === 'match' ? `属性匹配 · 重构向量（${comparison.vector.join('，')}）`
                : comparison.kind === 'denied' ? '属性不足 · 无法重构' : '当前矩阵无法核验' }}
            </span>
          </div>
          <div class="matrix-wrap">
            <table aria-label="小策略矩阵">
              <thead><tr><th scope="col">属性</th><th v-for="_, index in policy.matrix.rows[0]" :key="index" scope="col">列 {{ index + 1 }}</th><th v-if="selectedKey" scope="col">凭证对照</th></tr></thead>
              <tbody>
                <tr v-for="(row, index) in policy.matrix.rows" :key="index" :class="{
                  'matrix-held': keyAttributes.has(policy.matrix.labels[index]),
                  'matrix-selected': comparison?.selected.includes(index),
                }">
                  <th scope="row">{{ attributeLabel(policy.matrix.labels[index]) }}</th>
                  <td v-for="(entry, column) in row" :key="column" :class="{ nonzero: entry !== 0 }">{{ entry }}</td>
                  <td v-if="selectedKey" class="matrix-status">
                    {{ comparison?.selected.includes(index) ? '参与重构' : keyAttributes.has(policy.matrix.labels[index]) ? '已具备' : '缺少' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section class="security-panel">
        <div class="panel-head">
          <h2>沙箱验证</h2>
          <span class="security-meta">独立数据与试验凭证</span>
        </div>
        <div class="sandbox-layout">
          <div class="scenario-list" role="group" aria-label="选择沙箱场景">
            <button v-for="scenario in scenarios" :key="scenario.id" type="button" class="scenario"
              :aria-pressed="scenarioId === scenario.id" @click="selectScenario(scenario.id)">
              <span class="scenario-id">{{ scenario.id }}</span>
              <span><strong>{{ scenario.title }}</strong><small v-if="results[scenario.id]">{{ decisionLabel(results[scenario.id]!.decision) }}</small></span>
            </button>
          </div>
          <article class="scenario-view" :aria-busy="active === scenarioId">
            <header class="panel-head">
              <div><h3>{{ selectedScenario.title }}</h3><p>{{ selectedScenario.detail }}</p></div>
              <el-button type="primary" :loading="active === scenarioId" :disabled="!!active" @click="run(scenarioId)">运行验证</el-button>
            </header>
            <p v-if="sandboxError" class="security-error" role="alert">{{ sandboxError }}</p>
            <template v-if="result">
              <div class="scenario-verdict" role="status">
                <strong>{{ decisionLabel(result.decision) }}</strong>
                <span>{{ result.verified ? '预期判定已验证' : '验证未通过' }} · {{ result.elapsedMs.toFixed(1) }} ms · 已记入审计</span>
              </div>
              <p class="scenario-policy">{{ policyLabel(result.policy) }}</p>
              <div v-if="result.subjects?.length" class="subject-grid">
                <section v-for="subject in result.subjects" :key="subject.oHash" class="subject">
                  <strong>{{ subject.label }}</strong>
                  <p>{{ subject.attributes.map(attributeLabel).join('、') }}</p>
                  <small :title="subject.oHash">绑定摘要 {{ subject.oHash.slice(0, 12) }} · {{ subject.policyMatched ? '满足策略' : '属性不足' }} · {{ subject.decrypted ? '通过解密' : '拒绝解密' }}</small>
                </section>
              </div>
              <dl v-if="result.collusionCheck" class="validation-details">
                <div><dt>主体绑定</dt><dd>{{ result.collusionCheck.distinctVectors ? '彼此独立' : '出现重复' }}</dd></div>
                <div><dt>合计属性</dt><dd>{{ result.collusionCheck.unionMatched ? '覆盖策略' : '未覆盖策略' }}</dd></div>
                <div><dt>密文完整性</dt><dd>{{ result.collusionCheck.gcmAuthPassed ? '通过认证' : '认证拦截' }}</dd></div>
                <div><dt>授权对照</dt><dd>{{ result.collusionCheck.controlPassed ? '解密成功' : '解密失败' }}</dd></div>
                <div><dt>未授权明文</dt><dd>{{ result.collusionCheck.leakedBytes }} 字节</dd></div>
              </dl>
            </template>
          </article>
        </div>
      </section>

      <details class="security-panel keys-panel" open>
        <summary class="keys-summary"><strong>主体密钥台账</strong><span class="security-meta">最近 {{ view.keys.length }} 条签发记录</span></summary>
        <div class="keys-table-wrap">
          <el-table :data="pagedKeys" height="440" row-key="keyId" empty-text="暂无签发记录">
            <el-table-column type="expand">
              <template #default="{ row }">
                <div class="key-detail">
                  <p>签发属性 {{ row.attributes.map(attributeLabel).join("、") }}</p>
                  <p>主体绑定摘要 <code>{{ row.vectorHash }}</code></p>
                  <p>凭证指纹 <code>{{ row.keyId }}</code></p>
                </div>
              </template>
            </el-table-column>
            <el-table-column prop="name" label="账号" min-width="108" />
            <el-table-column label="主体" min-width="108"><template #default="{ row }">{{ actorLabel(row.actor) }}</template></el-table-column>
            <el-table-column label="方案" min-width="114"><template #default="{ row }">{{ schemeLabel(row.scheme) }}</template></el-table-column>
            <el-table-column prop="revision" label="权限版本" min-width="92" />
            <el-table-column label="密钥字节" min-width="92"><template #default="{ row }">{{ row.keyBytes.toLocaleString("zh-CN") }}</template></el-table-column>
            <el-table-column label="签发耗时" min-width="104"><template #default="{ row }">{{ row.extractMs.toFixed(1) }} ms</template></el-table-column>
            <el-table-column label="签发时间" min-width="142"><template #default="{ row }">{{ date.format(new Date(row.issuedAt)) }}</template></el-table-column>
          </el-table>
        </div>
        <footer class="table-footer" aria-label="主体密钥分页栏">
          <span class="table-footer-meta mono" aria-live="polite">
            共 <strong>{{ view.keys.length }}</strong> 条 · 第 <strong>{{ keysPage }}</strong> / <strong>{{ keysTotalPages }}</strong> 页
          </span>
          <el-pagination
            v-model:current-page="keysPage"
            v-model:page-size="keysPageSize"
            :page-sizes="[10, 20, 50]"
            :pager-count="5"
            :total="view.keys.length"
            background
            layout="sizes, prev, pager, next, jumper"
            @size-change="keysPage = 1"
          />
        </footer>
      </details>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { errorMessage, getVaultSecurity, runVaultSandbox, type SandboxCase, type SandboxResult, type VaultSecurityView } from "../../api/thesis";
import { actorLabel, attributeLabel, decisionLabel, policyLabel, schemeLabel } from "./securityLabels";
import { comparePolicy } from "./securityPolicy";

const view = shallowRef<VaultSecurityView>();
const resourceId = ref("");
const selectedKeyId = ref("");
const loading = ref(false);
const error = ref("");
const active = ref<SandboxCase>();
const sandboxError = ref("");
const results = ref<Partial<Record<SandboxCase, SandboxResult>>>({});
const scenarioId = ref<SandboxCase>("A");
const keysPage = ref(1);
const keysPageSize = ref(10);
const keysTotalPages = computed(() => Math.max(1, Math.ceil((view.value?.keys.length ?? 0) / keysPageSize.value)));
const pagedKeys = computed(() => {
  const list = view.value?.keys ?? [];
  const start = (keysPage.value - 1) * keysPageSize.value;
  return list.slice(start, start + keysPageSize.value);
});
const result = computed(() => results.value[scenarioId.value]);
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Shanghai" });
const policy = computed(() => view.value?.policies.find((entry) => entry.resourceId === resourceId.value));
const comparableKeys = computed(() => view.value?.keys.filter((key) =>
  !key.isSandbox && key.paramsId === view.value?.paramsId && key.scheme === view.value?.scheme) ?? []);
const selectedKey = computed(() => comparableKeys.value.find((key) => key.keyId === selectedKeyId.value));
const keyAttributes = computed(() => new Set(selectedKey.value?.attributes));
const comparison = computed(() => policy.value && selectedKey.value
  ? comparePolicy(policy.value.expression, policy.value.matrix, keyAttributes.value)
  : undefined);
const scenarios = [
  { id: "A", title: "授权解密", detail: "策略匹配，验证密文与数据完整性。" },
  { id: "B", title: "跨用户访问", detail: "主体缺少设备能力属性，拒绝读取。" },
  { id: "C", title: "跨智能体访问", detail: "运维专家无法读取数据专家的采样密文。" },
  { id: "D", title: "双密钥抗合谋", detail: "两份残缺凭证单独均被策略拒绝，属性并集覆盖策略；强拼密钥分量代入格解封后因主体绑定向量独立仍被 AES-GCM 认证拦截。" },
] as const;
const selectedScenario = computed(() => scenarios.find((item) => item.id === scenarioId.value) ?? scenarios[0]);
watch(comparableKeys, () => {
  if (!selectedKey.value) selectedKeyId.value = "";
});
watch(() => view.value?.keys.length, () => {
  if (keysPage.value > keysTotalPages.value) keysPage.value = 1;
});

function selectScenario(scenario: SandboxCase) {
  scenarioId.value = scenario;
  sandboxError.value = "";
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    view.value = await getVaultSecurity();
    if (!policy.value) resourceId.value = view.value.policies[0]?.resourceId ?? "";
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

async function run(scenario: SandboxCase) {
  if (active.value) return;
  active.value = scenario;
  sandboxError.value = "";
  try {
    results.value[scenario] = await runVaultSandbox(scenario);
  } catch (cause) {
    if (scenarioId.value === scenario) sandboxError.value = errorMessage(cause);
  } finally {
    active.value = undefined;
  }
}

onMounted(load);
</script>

<style scoped>
.security-workspace { width: min(100%, 1510px); margin: 0 auto; display: grid; gap: 16px; align-content: start; font-size: 14px; }
.security-head, .panel-head, summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.security-head h1 { margin: 0; font-size: clamp(23px, 2.6vw, 34px); letter-spacing: -.04em; }
.security-head p, .security-meta { color: var(--muted); margin: 5px 0 0; font-size: 14px; }
.security-grid { display: grid; grid-template-columns: minmax(245px, .8fr) minmax(0, 2fr); gap: 16px; }
.security-panel { min-width: 0; border: 1px solid var(--border); border-radius: var(--panel-radius); padding: 16px; background: var(--surface); box-shadow: var(--elevation); }
.security-panel h2 { margin: 0; font-size: 17px; }
.parameter-list { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 14px 0; }
.parameter-list div { padding: 9px 12px; border-radius: var(--radius-control); background: var(--surface-raised); }
.parameter-list dt { color: var(--muted); }
.parameter-list dd { margin: 4px 0 0; font-size: 20px; font-weight: 650; font-variant-numeric: tabular-nums; }
.policy-picker { width: min(270px, 100%); }
.policy-expression { margin: 10px 0; line-height: 1.5; }
.policy-comparison { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; margin-bottom: 8px; }
.comparison-status { font-size: 13px; font-weight: 650; color: var(--muted); }
.comparison-status[data-status="match"] { color: var(--status-normal); }
.comparison-status[data-status="denied"] { color: var(--status-critical); }
.matrix-wrap { overflow-x: auto; }
.matrix-wrap table { width: 100%; border-collapse: collapse; }
th, td { border-bottom: 1px solid var(--border); padding: 7px 9px; }
th { color: var(--muted); font-weight: 550; text-align: left; }
td { text-align: center; font-variant-numeric: tabular-nums; }
td.nonzero { color: var(--accent); font-weight: 680; background: var(--accent-soft); }
.matrix-status { font-size: 13px; color: var(--muted); }
.matrix-held th, .matrix-held .matrix-status { background: var(--surface-raised); color: var(--ink); }
.matrix-selected th, .matrix-selected .matrix-status { color: var(--accent); background: var(--accent-soft); }
.sandbox-layout { display: grid; grid-template-columns: minmax(178px, .8fr) minmax(0, 3fr); gap: 14px; margin-top: 12px; }
.scenario-list { display: grid; gap: 5px; align-content: start; }
.scenario { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 42px; padding: 6px 8px; text-align: left; border: 1px solid transparent; border-radius: var(--radius-control); background: transparent; color: var(--ink); cursor: pointer; font: inherit; transition: background .17s, border-color .17s; }
.scenario:hover, .scenario[aria-pressed="true"] { border-color: var(--border-strong); background: var(--accent-soft); }
.scenario-id { display: grid; place-items: center; flex: none; width: 28px; height: 28px; border-radius: var(--radius-sm); background: var(--surface-raised); color: var(--accent); font-weight: 700; }
.scenario small { display: block; font-size: 13px; color: var(--muted); margin-top: 2px; }
.scenario-view { min-width: 0; padding: 14px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface-raised); }
.scenario-view h3 { margin: 0; font-size: 16px; }
.scenario-view p { margin: 5px 0 0; line-height: 1.55; color: var(--muted); }
.scenario-verdict { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 12px; margin-top: 12px; padding: 9px 12px; border-radius: var(--radius-control); background: var(--accent-soft); color: var(--accent); }
.scenario-verdict span, .subject small { font-size: 13px; }
.scenario-view .scenario-policy { margin: 9px 0 0; color: var(--ink); }
.subject-grid, .validation-details { display: flex; flex-wrap: wrap; gap: 8px 14px; margin: 9px 0 0; }
.subject { flex: 1 1 185px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface); }
.subject small, .validation-details dt { color: var(--muted); }
.validation-details div { display: flex; gap: 5px; }
.validation-details dd { margin: 0; color: var(--ink); font-weight: 650; }
.security-error { color: var(--status-critical); margin: 10px 0 0; }
.keys-panel { padding: 0; overflow: hidden; }
.keys-summary { cursor: pointer; padding: 14px 16px; margin: 0; border-bottom: 1px solid var(--border); }
.keys-panel:not([open]) .keys-summary { border-bottom: 0; }
.keys-table-wrap { padding: 0 12px; }
.key-detail { padding: 4px 18px; overflow-wrap: anywhere; }
@media (max-width: 720px) {
  .security-grid, .sandbox-layout { grid-template-columns: minmax(0, 1fr); }
  .scenario-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
