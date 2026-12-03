<template>
  <section class="audit-page" aria-labelledby="audit-title">
    <header class="audit-head">
      <div>
        <h1 id="audit-title">审计与性能</h1>
        <p>按访问主体和判定追查密文读取，比较两套方案的实测耗时。</p>
      </div>
      <div class="audit-switch" role="group" aria-label="切换工作区">
        <el-button :type="active === 'ledger' ? 'primary' : 'default'" @click="active = 'ledger'">访问审计</el-button>
        <el-button :type="active === 'bench' ? 'primary' : 'default'" @click="active = 'bench'">性能实验</el-button>
      </div>
    </header>

    <section v-if="active === 'ledger'" class="audit-panel">
      <form class="audit-filters" @submit.prevent="search">
        <el-input v-model.trim="draft.username" placeholder="账号" clearable aria-label="账号" />
        <el-select v-model="draft.actor" aria-label="访问主体" placeholder="全部主体" clearable>
          <el-option v-for="actor in actors" :key="actor" :value="actor" :label="actorLabel(actor)" />
        </el-select>
        <el-select v-model="draft.scheme" aria-label="加密方案" placeholder="全部方案" clearable>
          <el-option v-for="scheme in schemes" :key="scheme" :value="scheme" :label="schemeLabel(scheme)" />
        </el-select>
        <el-select v-model="draft.decision" aria-label="访问判定" placeholder="全部判定" clearable>
          <el-option v-for="decision in decisions" :key="decision" :value="decision" :label="decisionLabel(decision)" />
        </el-select>
        <el-select v-model="draft.scope" aria-label="数据范围" placeholder="全部范围" clearable>
          <el-option label="在线" value="online" /><el-option label="沙箱" value="sandbox" />
        </el-select>
        <label>起始时间<input v-model="draft.from" type="datetime-local" /></label>
        <label>结束时间<input v-model="draft.to" type="datetime-local" /></label>
        <el-button type="primary" native-type="submit" :loading="loading">查询</el-button>
        <el-button :loading="exporting" @click="exportRows">导出当前筛选</el-button>
      </form>

      <el-alert v-if="ledgerError" :title="ledgerError" type="error" :closable="false" show-icon />
      <el-table :data="entries" v-loading="loading" row-key="id" empty-text="没有符合条件的记录">
        <el-table-column type="expand">
          <template #default="{ row }">
            <div class="audit-detail">
              <span>资源 {{ resourceLabel(row) }}</span><span>任务 {{ row.taskId || "—" }}</span>
              <span>存储 {{ ms(row.timing.storageMs) }}</span><span>签发 {{ ms(row.timing.keyIssueMs) }}</span>
              <span>ABE 算法 {{ ms(row.timing.abeAlgoMs) }}</span><span>ABE 传输 {{ ms(row.timing.abeRpcMs) }}</span>
              <span>AES 解密 {{ ms(row.timing.aesDecMs) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="时间（UTC+8）" min-width="140"><template #default="{ row }">{{ date.format(new Date(row.createdAt)) }}</template></el-table-column>
        <el-table-column prop="name" label="账号" min-width="102" />
        <el-table-column label="主体" min-width="90"><template #default="{ row }">{{ actorLabel(row.actor) }}</template></el-table-column>
        <el-table-column label="方案" min-width="124"><template #default="{ row }">{{ schemeLabel(row.scheme) }}</template></el-table-column>
        <el-table-column label="判定" min-width="131"><template #default="{ row }"><span :class="row.decision === 'ALLOW' ? 'allowed' : 'denied'">{{ decisionLabel(row.decision) }}</span></template></el-table-column>
        <el-table-column label="范围" min-width="75"><template #default="{ row }">{{ row.isSandbox ? "沙箱" : "在线" }}</template></el-table-column>
        <el-table-column label="网关耗时" min-width="104"><template #default="{ row }">{{ ms(row.handlerMs) }}</template></el-table-column>
      </el-table>

      <footer class="audit-pager" v-if="previous.length || nextBefore">
        <span aria-live="polite">第 {{ previous.length + 1 }} 页</span>
        <el-button :disabled="!previous.length || loading" @click="page(-1)">上一页</el-button>
        <el-button :disabled="!nextBefore || loading" @click="page(1)">下一页</el-button>
      </footer>
    </section>

    <section v-else class="audit-panel bench-panel">
      <div class="audit-head">
        <div class="audit-switch" role="group" aria-label="实验层级">
          <el-button :type="benchType === 'micro' ? 'primary' : 'default'" @click="benchType = 'micro'">密码微基准</el-button>
          <el-button :type="benchType === 'online' ? 'primary' : 'default'" @click="benchType = 'online'">智能体端到端</el-button>
        </div>
        <div class="audit-switch">
          <el-button :loading="benchLoading" @click="loadBench">刷新结果</el-button>
          <el-button v-if="artifact" @click="exportBench('csv')">导出 CSV</el-button>
          <el-button v-if="artifact" @click="exportBench('json')">导出 JSON</el-button>
        </div>
      </div>
      <el-alert v-if="benchError" :title="benchError" type="error" :closable="false" show-icon />
      <el-empty v-else-if="!artifact" :description="benchType === 'online' ? '端到端实验暂无实测结果' : '正在读取密码微基准'" :image-size="70" />
      <template v-else>
        <el-alert v-if="artifact.stopReason === 'provider_billing'" type="warning" :closable="false" show-icon
          title="模型服务欠费，实验未跑满。服务拒绝的请求已从耗时和密码失败率中剔除。" />
        <div class="bench-toolbar">
          <el-select v-if="benchType === 'micro'" v-model="series" aria-label="实验变量">
            <el-option label="格维度" value="dimension" /><el-option label="属性数量" value="attributes" /><el-option label="访问策略" value="policy" />
          </el-select>
          <el-select v-if="benchType === 'micro'" v-model="metric" aria-label="测量指标">
            <el-option label="初始化" value="setupMs" /><el-option label="密钥签发" value="extractMs" />
            <el-option label="封装" value="encapsMs" /><el-option label="解封" value="decapsMs" />
          </el-select>
          <el-select v-else v-model="onlineMetric" aria-label="端到端测量指标">
            <el-option label="端到端总耗时" value="totalMs" /><el-option label="首次签发耗时" value="keyIssueMs" />
            <el-option label="ABE 解封耗时" value="abeDecMs" /><el-option label="业务解密耗时" value="aesDecMs" />
            <el-option label="密码开销占比" value="cryptoShare" /><el-option label="工具调用次数" value="toolCalls" />
          </el-select>
          <span v-if="artifact.environment.architecture" class="bench-meta">{{ artifact.environment.architecture }} · Python {{ artifact.environment.python }}</span>
          <span v-if="onlineProgress" class="bench-meta">{{ onlineProgress }}</span>
        </div>
        <div class="bench-chart" aria-label="各组耗时 P50 对比">
          <div class="bar-row" v-for="row in chartRows" :key="row.series + row.variation + row.scheme">
            <span>{{ variationLabel(row) }} · {{ schemeLabel(row.scheme) }}</span>
            <span class="bar-track"><i :class="{ pairing: row.scheme === 'pairing_bsw07' }" :style="{ width: ((value(row, 'p50') ?? 0) / maxP50) * 100 + '%' }" /></span>
            <strong>{{ formatMetric(value(row, 'p50')) }}</strong>
          </div>
        </div>
        <el-table :data="chartRows" empty-text="当前分组暂无样本">
          <el-table-column label="实验条件" min-width="100"><template #default="{ row }">{{ variationLabel(row) }}</template></el-table-column>
          <el-table-column label="方案" min-width="120"><template #default="{ row }">{{ schemeLabel(row.scheme) }}</template></el-table-column>
          <el-table-column label="均值" min-width="85"><template #default="{ row }">{{ formatMetric(value(row, 'mean')) }}</template></el-table-column>
          <el-table-column label="P50" min-width="86"><template #default="{ row }">{{ formatMetric(value(row, 'p50')) }}</template></el-table-column>
          <el-table-column label="P95" min-width="86"><template #default="{ row }">{{ formatMetric(value(row, 'p95')) }}</template></el-table-column>
          <el-table-column label="失败 / 总数" min-width="104"><template #default="{ row }">{{ row.failures }} / {{ row.trials }}</template></el-table-column>
        </el-table>
      </template>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { downloadBenchResults, downloadVaultAudits, errorMessage, getBenchResults, getVaultAudits, type BenchGroup, type BenchMetric, type VaultAuditEntry } from "../../api/thesis";
import { deviceLabel } from "./displayLabels";
import { actorLabel, decisionLabel, schemeLabel } from "./securityLabels";

const active = ref<"ledger" | "bench">("ledger");
const draft = reactive({ username: "", actor: "", scheme: "", decision: "", scope: "", from: "", to: "" });
const applied = shallowRef<Record<string, string>>({});
const entries = shallowRef<VaultAuditEntry[]>([]);
const before = ref(0);
const nextBefore = ref(0);
const previous = ref<number[]>([]);
const loading = ref(false);
const exporting = ref(false);
const ledgerError = ref("");
const benchError = ref("");
const benchLoading = ref(false);
const results = shallowRef<Awaited<ReturnType<typeof getBenchResults>>>();
const benchType = ref<"micro" | "online">("micro");
const series = ref("attributes");
const metric = ref("decapsMs");
const onlineMetric = ref("totalMs");
const artifact = computed(() => results.value?.[benchType.value]);
const onlineProgress = computed(() => {
  if (benchType.value !== "online" || !artifact.value) return "";
  const expected = Number(artifact.value.environment.trialsPerSchemeAndQuestion);
  if (!expected) return "";
  const done = artifact.value.groups.reduce((total, group) => total + group.trials, 0);
  return `已记录 ${done} / ${expected * 6} 次任务`;
});
const chartRows = computed(() => artifact.value?.groups.filter((row) => benchType.value === "online" || row.series === series.value) ?? []);
const maxP50 = computed(() => Math.max(1, ...chartRows.value.map((row) => value(row, "p50") ?? 0)));
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium", timeZone: "Asia/Shanghai" });
const actors = ["human", "data", "maintenance"];
const schemes = ["lattice_rcr_cpabe", "pairing_bsw07"];
const decisions = ["ALLOW", "DENY_POLICY", "DENY_COLLUSION", "DENY_GCM_AUTH", "DENY_CRYPTO_UNAVAILABLE", "DENY_STORAGE_UNAVAILABLE"];
const ms = (time: number) => `${time.toFixed(2)} ms`;

function resourceLabel(row: VaultAuditEntry) {
  if (row.isSandbox && row.resourceType === "sandbox") return "沙箱场景 " + (row.resourceId.split("_")[1] ?? "");
  const [kind, code, day] = row.resourceId.split(":");
  if (kind === "telemetry" && code) return `${deviceLabel(code)} · ${day ?? "历史采样"}`;
  return row.resourceType === "knowledge_l2" ? "联锁手册 · " + row.resourceId.split("#").pop() : row.resourceId;
}
function value(row: BenchGroup, statistic: keyof BenchMetric) {
  const key = benchType.value === "micro" ? metric.value : onlineMetric.value;
  return row.metrics[key]?.[statistic] ?? null;
}
function formatMetric(value: number | null) {
  if (value === null) return "—";
  if (benchType.value === "online" && onlineMetric.value === "cryptoShare") return `${value.toFixed(2)}%`;
  if (benchType.value === "online" && onlineMetric.value === "toolCalls") return value.toFixed(1);
  return ms(value);
}
function variationLabel(row: BenchGroup) {
  const names: Record<string, string> = { and: "全满足", or: "任一满足", mixed: "混合策略", single: "单机趋势", compare: "双机对比", knowledge: "规程检索" };
  if (row.series === "dimension") return `n = ${row.variation}`;
  if (row.series === "attributes") return `${row.variation} 个属性`;
  return names[row.variation] ?? row.variation;
}

async function load() {
  loading.value = true;
  ledgerError.value = "";
  try {
    const data = await getVaultAudits({ ...applied.value, ...(before.value ? { before: String(before.value) } : {}) });
    entries.value = data.entries;
    nextBefore.value = data.nextBefore;
  } catch (cause) {
    entries.value = [];
    ledgerError.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

function search() {
  if (loading.value) return;
  applied.value = Object.fromEntries(Object.entries(draft).filter(([, value]) => value).map(([key, value]) => [
    key, key === "from" || key === "to" ? new Date(value).toISOString() : value,
  ]));
  before.value = 0;
  previous.value = [];
  void load();
}
function page(direction: number) {
  if (direction > 0) {
    previous.value.push(before.value);
    before.value = nextBefore.value;
  } else {
    before.value = previous.value.pop() ?? 0;
  }
  void load();
}
function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exportRows() {
  exporting.value = true;
  try { saveFile(await downloadVaultAudits(applied.value), "访问审计.csv"); }
  catch { ledgerError.value = "无法导出，请缩小筛选范围后重试"; }
  finally { exporting.value = false; }
}
async function exportBench(format: "csv" | "json") {
  try { saveFile(await downloadBenchResults(benchType.value, format), `${benchType.value === "micro" ? "密码微基准" : "智能体端到端"}.${format}`); }
  catch (cause) { benchError.value = errorMessage(cause); }
}
async function loadBench() {
  benchLoading.value = true;
  benchError.value = "";
  try { results.value = await getBenchResults(); }
  catch (cause) { benchError.value = errorMessage(cause); }
  finally { benchLoading.value = false; }
}
watch(active, (tab) => {
  if (tab === "bench" && !results.value) void loadBench();
});
onMounted(load);
</script>

<style scoped>
.audit-page { width: min(100%, 1510px); margin: 0 auto; display: grid; gap: 16px; align-content: start; font-size: 14px; }
.audit-head { display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; }
.audit-head h1 { margin: 0; font-size: clamp(23px, 2.6vw, 34px); letter-spacing: -.04em; }
.audit-head p { margin: 6px 0 0; color: var(--muted); font-size: 14px; }
.audit-panel { min-width: 0; padding: 16px; display: grid; gap: 15px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--panel-radius); box-shadow: var(--elevation); }
.audit-switch, .audit-filters, .audit-pager, .audit-detail, .bench-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.audit-switch :deep(.el-button + .el-button), .audit-filters :deep(.el-button + .el-button) { margin-left: 0; }
.audit-filters :deep(.el-input), .audit-filters :deep(.el-select), .bench-toolbar :deep(.el-select) { width: min(150px, 100%); }
.audit-filters label { display: inline-flex; align-items: center; gap: 5px; color: var(--muted); }
.audit-filters input[type="datetime-local"] { min-height: 32px; max-width: 180px; padding: 3px 6px; font: inherit; color: var(--ink); border: 1px solid var(--border); border-radius: 7px; background: var(--surface-raised); }
.audit-detail { padding: 9px 18px; overflow-wrap: anywhere; }
.audit-pager { justify-content: flex-end; font-size: 14px; color: var(--muted); }
.allowed { color: var(--status-normal); }
.denied { color: var(--status-critical); }
.bench-meta { color: var(--muted); font-size: 14px; }
.bench-chart { display: grid; gap: 8px; background: var(--surface-raised); border: 1px solid var(--border); padding: 12px; border-radius: 8px; }
.bar-row { display: grid; grid-template-columns: minmax(130px, 216px) minmax(30px, 1fr) 98px; align-items: center; gap: 10px; }
.bar-row strong { text-align: right; font-variant-numeric: tabular-nums; }
.bar-track { height: 9px; border-radius: 5px; background: var(--inset); overflow: hidden; }
.bar-track i { display: block; height: 100%; border-radius: inherit; background: var(--accent); }
.bar-track .pairing { background: var(--heat); }
</style>
