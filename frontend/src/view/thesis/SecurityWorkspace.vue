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
          <div class="matrix-wrap">
            <table aria-label="小策略矩阵">
              <thead><tr><th scope="col">属性</th><th v-for="_, index in policy.matrix.rows[0]" :key="index" scope="col">列 {{ index + 1 }}</th></tr></thead>
              <tbody>
                <tr v-for="(row, index) in policy.matrix.rows" :key="index">
                  <th scope="row">{{ attributeLabel(policy.matrix.labels[index]) }}</th>
                  <td v-for="(entry, column) in row" :key="column" :class="{ nonzero: entry !== 0 }">{{ entry }}</td>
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
        <div class="scenario-grid">
          <article v-for="scenario in scenarios" :key="scenario.id" class="scenario">
            <div class="scenario-title"><span>{{ scenario.id }}</span><h3>{{ scenario.title }}</h3></div>
            <p>{{ scenario.detail }}</p>
            <p v-if="results[scenario.id]" class="scenario-result" role="status">
              {{ decisionLabel(results[scenario.id]!.decision) }} · {{ results[scenario.id]!.elapsedMs.toFixed(1) }} ms
            </p>
            <el-button :loading="active === scenario.id" :disabled="!!active" @click="run(scenario.id)">运行验证</el-button>
          </article>
        </div>
        <p v-if="sandboxError" class="security-error" role="alert">{{ sandboxError }}</p>
      </section>

      <details class="security-panel keys-panel" open>
        <summary><strong>主体密钥台账</strong><span class="security-meta">最近 {{ view.keys.length }} 条签发记录</span></summary>
        <el-table :data="view.keys" row-key="keyId" empty-text="暂无签发记录">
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
      </details>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import { errorMessage, getVaultSecurity, runVaultSandbox, type SandboxCase, type SandboxResult, type VaultSecurityView } from "../../api/thesis";
import { actorLabel, attributeLabel, decisionLabel, policyLabel, schemeLabel } from "./securityLabels";

const view = shallowRef<VaultSecurityView>();
const resourceId = ref("");
const loading = ref(false);
const error = ref("");
const active = ref<SandboxCase>();
const sandboxError = ref("");
const results = ref<Partial<Record<SandboxCase, SandboxResult>>>({});
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Shanghai" });
const policy = computed(() => view.value?.policies.find((entry) => entry.resourceId === resourceId.value));
const scenarios = [
  { id: "A", title: "授权解密", detail: "策略匹配，验证密文与数据完整性。" },
  { id: "B", title: "跨用户访问", detail: "主体缺少设备能力属性，拒绝读取。" },
  { id: "C", title: "跨智能体访问", detail: "运维专家无法读取数据专家的采样密文。" },
  { id: "D", title: "独立凭证隔离", detail: "分别验证两份不完整的凭证，并运行单主体授权对照。" },
] as const;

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
    sandboxError.value = errorMessage(cause);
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
.security-grid { display: grid; grid-template-columns: minmax(210px, 1fr) minmax(0, 2fr); gap: 16px; }
.security-panel { min-width: 0; border: 1px solid var(--border); border-radius: var(--panel-radius); padding: 16px; background: var(--surface); box-shadow: var(--elevation); }
.security-panel h2 { margin: 0; font-size: 17px; }
.parameter-list { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 14px 0; }
.parameter-list div { padding: 9px 12px; border-radius: 8px; background: var(--surface-raised); }
.parameter-list dt { color: var(--muted); }
.parameter-list dd { margin: 4px 0 0; font-size: 20px; font-weight: 650; font-variant-numeric: tabular-nums; }
.policy-picker { width: min(270px, 100%); }
.policy-expression { margin: 10px 0; line-height: 1.5; }
.matrix-wrap { overflow-x: auto; }
.matrix-wrap table { width: 100%; border-collapse: collapse; }
th, td { border-bottom: 1px solid var(--border); padding: 7px 9px; }
th { color: var(--muted); font-weight: 550; text-align: left; }
td { text-align: center; font-variant-numeric: tabular-nums; }
td.nonzero { color: var(--accent); font-weight: 680; background: var(--accent-soft); }
.scenario-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
.scenario { display: grid; justify-items: start; align-content: start; gap: 8px; padding: 12px; border-radius: 9px; border: 1px solid var(--border); background: var(--surface-raised); }
.scenario-title { display: flex; align-items: center; gap: 8px; }
.scenario-title span { color: var(--accent); font-weight: 700; }
.scenario h3 { margin: 0; font-size: 15px; }
.scenario p { margin: 0; color: var(--muted); line-height: 1.45; }
.scenario .scenario-result { color: var(--accent); font-weight: 640; }
.security-error { color: var(--status-critical); margin: 10px 0 0; }
summary { cursor: pointer; margin-bottom: 10px; }
.key-detail { padding: 4px 18px; overflow-wrap: anywhere; }
@media (max-width: 1050px) { .scenario-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 720px) { .security-grid, .scenario-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
