<template>
  <section ref="ledgerPage" class="audit-page governance-page" :class="{ 'compact-ledger': compact }" aria-label="审计与性能">
    <header class="workspace-toolbar">
      <div class="workspace-tabs" role="group" aria-label="审计与性能视图">
        <button type="button" :aria-pressed="active === 'ledger'" @click="active = 'ledger'">访问审计</button>
        <button type="button" :aria-pressed="active === 'bench'" @click="active = 'bench'">性能实验</button>
      </div>
      <el-button v-if="active === 'ledger' && canExport" :loading="exporting"
        :disabled="loading || filtersChanged || !entries.length"
        :title="filtersChanged ? '请先查询新条件' : '导出查询条件下的全部记录'"
        @click="exportRows">导出查询结果</el-button>
    </header>

    <section v-if="active === 'ledger'" class="audit-panel ledger-panel">
      <div class="ledger-head">
        <form class="audit-filters" @submit.prevent="search">
          <div class="audit-filter-row">
            <div class="audit-filter-fields">
              <el-input v-model.trim="draft.username" placeholder="账号" clearable aria-label="账号" />
              <el-select v-model="draft.decision" aria-label="访问判定" placeholder="全部判定" clearable>
                <el-option v-for="decision in decisions" :key="decision" :value="decision" :label="decisionLabel(decision)" />
              </el-select>
              <el-date-picker v-model="dateRange" type="datetimerange"
                start-placeholder="起始时间" end-placeholder="结束时间" range-separator="至"
                format="MM-DD HH:mm" time-format="HH:mm" aria-label="审计时间范围（本机时区）" />
            </div>
            <div class="audit-filter-actions">
              <el-button native-type="button" :aria-expanded="advancedFilters" aria-controls="audit-advanced-filters" @click="advancedFilters = !advancedFilters">
                {{ advancedFilters ? "收起筛选" : "更多筛选" }}<span v-if="advancedFilterCount">（{{ advancedFilterCount }}）</span>
              </el-button>
              <el-button type="primary" native-type="submit" :loading="loading">查询</el-button>
              <button v-if="filtersChanged || hasAppliedFilters" type="button" class="ledger-reset"
                :disabled="loading" @click="resetFilters">重置</button>
            </div>
          </div>
          <div v-show="advancedFilters" id="audit-advanced-filters" class="audit-filter-fields advanced-filters">
            <el-select v-model="draft.actor" aria-label="执行主体" placeholder="全部主体" clearable>
              <el-option v-for="actor in actors" :key="actor" :value="actor" :label="actorLabel(actor)" />
            </el-select>
            <el-select v-model="draft.scheme" aria-label="加密方案" placeholder="全部方案" clearable>
              <el-option v-for="scheme in schemes" :key="scheme" :value="scheme" :label="schemeLabel(scheme)" />
            </el-select>
            <el-select v-model="draft.scope" aria-label="数据范围" placeholder="全部范围" clearable>
              <el-option label="在线" value="online" /><el-option label="沙箱" value="sandbox" />
            </el-select>
          </div>
          <p v-if="filtersChanged" class="query-hint" role="status">筛选条件已修改，点击查询更新列表。</p>
        </form>
        <el-alert v-if="ledgerError" :title="ledgerError" type="error" :closable="false" show-icon class="ledger-alert" />
      </div>

      <div class="ledger-table-wrap" :aria-busy="loading">
        <WorkspaceState v-if="!entries.length && loading" busy title="正在查询访问记录" />
        <WorkspaceState v-else-if="!entries.length && ledgerError" title="未能读取访问记录" error @action="load" />
        <WorkspaceState v-else-if="!entries.length" :filtered="hasAppliedFilters" @action="resetFilters"
          :title="hasAppliedFilters ? '没有匹配的访问记录' : '暂无访问记录'" />
        <el-table v-else :data="entries" height="100%" v-loading="loading" row-key="id" element-loading-text="正在查询访问记录">
          <el-table-column type="expand">
            <template #default="{ row }">
              <dl class="audit-detail">
                <div><dt>发起账号</dt><dd>{{ accountLabel(row) }}</dd></div>
                <div><dt>执行主体</dt><dd>{{ executionLabel(row) }}</dd></div>
                <div v-if="compact"><dt>网关耗时</dt><dd>{{ ms(row.handlerMs) }}</dd></div>
                <div v-if="compact && resourceDetail(row)"><dt>资源明细</dt><dd>{{ resourceDetail(row) }}</dd></div>
                <div><dt>加密方案</dt><dd>{{ schemeLabel(row.scheme) }}</dd></div>
                <div><dt>任务</dt><dd><code>{{ row.taskId || (row.isSandbox ? "沙箱演练" : "—") }}</code></dd></div>
                <div><dt>凭证指纹</dt><dd><code>{{ row.keyId || (row.isSandbox ? "临时试验密钥" : "—") }}</code></dd></div>
                <template v-if="row.isSandbox && row.decision !== 'DENY_CRYPTO_UNAVAILABLE' && !hasStageTiming(row)">
                  <div><dt>阶段明细</dt><dd>早期沙箱记录（未采集细分耗时）</dd></div>
                </template>
                <template v-else>
                  <div><dt>存储读取</dt><dd>{{ row.isSandbox && row.timing.storageMs === 0 ? "内存沙箱" : ms(row.timing.storageMs) }}</dd></div>
                  <div><dt>密钥签发</dt><dd>{{ ms(row.timing.keyIssueMs) }}</dd></div>
                  <div><dt>ABE 算法</dt><dd>{{ ms(row.timing.abeAlgoMs) }}</dd></div>
                  <div><dt>ABE 传输</dt><dd>{{ ms(row.timing.abeRpcMs) }}</dd></div>
                  <div><dt>AES 解密</dt><dd>{{ ms(row.timing.aesDecMs) }}</dd></div>
                </template>
              </dl>
            </template>
          </el-table-column>
          <el-table-column v-if="compact" label="访问记录（UTC+8）">
            <template #default="{ row }">
              <div class="ledger-summary">
                <strong>{{ resourceLabel(row) }}</strong>
                <span class="audit-verdict" :class="row.decision === 'ALLOW' ? 'allowed' : 'denied'">{{ decisionLabel(row.decision) }}</span>
              </div>
              <div class="ledger-summary">
                <span>{{ row.username }}</span>
                <span>{{ executionLabel(row) }}</span>
              </div>
              <time class="ledger-secondary mono" :datetime="row.createdAt">{{ auditDay.format(new Date(row.createdAt)) }} {{ auditTime.format(new Date(row.createdAt)) }}</time>
            </template>
          </el-table-column>
          <template v-else>
          <el-table-column label="时间（UTC+8）" min-width="130">
            <template #default="{ row }">
              <time class="mono" :datetime="row.createdAt">{{ auditTime.format(new Date(row.createdAt)) }}</time>
              <span class="ledger-secondary mono">{{ auditDay.format(new Date(row.createdAt)) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="资源" min-width="154">
            <template #default="{ row }">
              <strong>{{ resourceLabel(row) }}</strong>
              <span v-if="resourceDetail(row)" class="ledger-secondary">{{ resourceDetail(row) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="发起账号" min-width="164" show-overflow-tooltip>
            <template #default="{ row }"><strong>{{ accountLabel(row) }}</strong></template>
          </el-table-column>
          <el-table-column label="执行主体" min-width="121" show-overflow-tooltip>
            <template #default="{ row }"><strong>{{ executionLabel(row) }}</strong></template>
          </el-table-column>
          <el-table-column label="判定" min-width="105"><template #default="{ row }"><span class="audit-verdict" :class="row.decision === 'ALLOW' ? 'allowed' : 'denied'">{{ decisionLabel(row.decision) }}</span></template></el-table-column>
          <el-table-column label="网关耗时" min-width="94" align="right"><template #default="{ row }"><span class="mono">{{ ms(row.handlerMs) }}</span></template></el-table-column>
          </template>
        </el-table>
      </div>

      <footer v-if="total" class="table-footer" aria-label="审计分页栏">
        <span class="table-footer-meta mono" aria-live="polite">
          共 <strong>{{ total }}</strong> 条 · 第 <strong>{{ currentPage }}</strong> / <strong>{{ displayTotalPages }}</strong> 页
        </span>
        <el-pagination
          v-model:current-page="currentPage"
          v-model:page-size="pageSize"
          :page-sizes="[10, 20, 50, 100]"
          :pager-count="5"
          :total="total"
          :disabled="loading"
          background
          :layout="compact ? 'sizes, prev, next' : 'sizes, prev, pager, next'"
          @current-change="load"
          @size-change="handleSizeChange"
        />
      </footer>
    </section>

    <section v-else class="audit-panel bench-panel">
      <div class="audit-head">
        <div class="workspace-tabs" role="group" aria-label="实验层级">
          <button type="button" :aria-pressed="benchType === 'access'" @click="benchType = 'access'">固定数据访问</button>
          <button type="button" :aria-pressed="benchType === 'micro'" @click="benchType = 'micro'">密码微基准</button>
          <button type="button" :aria-pressed="benchType === 'online'" @click="benchType = 'online'">智能体端到端</button>
        </div>
        <div class="audit-switch">
          <el-button :loading="benchLoading" @click="loadBench">刷新结果</el-button>
          <el-button v-if="artifact && canExport" @click="exportBench('csv')">导出 CSV</el-button>
          <el-button v-if="artifact && canExport" @click="exportBench('json')">导出 JSON</el-button>
        </div>
      </div>
      <el-alert v-if="benchError" :title="benchError" type="error" :closable="false" show-icon />
      <WorkspaceState v-else-if="!artifact" :busy="benchLoading" :title="benchLoading ? '正在读取实验结果' : `${benchNames[benchType]}暂无实测结果`" />
      <template v-else>
        <el-alert v-if="artifact.stopReason === 'provider_billing'" type="warning" :closable="false" show-icon
          title="模型服务欠费，实验未跑满。服务拒绝的请求已从耗时和密码失败率中剔除。" />
        <div class="bench-toolbar">
          <el-select v-if="benchType === 'micro'" v-model="series" aria-label="实验变量">
            <el-option label="格维度" value="dimension" /><el-option label="属性数量" value="attributes" /><el-option label="访问策略" value="policy" />
          </el-select>
          <el-select v-if="benchType === 'micro'" v-model="metric" aria-label="测量指标">
            <el-option label="初始化" value="setupMs" /><el-option label="密钥签发" value="extractMs" />
            <el-option label="加密" value="encapsMs" /><el-option label="解密" value="decapsMs" />
            <el-option label="公参体积" value="publicKeyBytes" /><el-option label="主体密钥体积" value="subjectKeyBytes" />
            <el-option label="密文体积" value="ciphertextBytes" />
          </el-select>
          <el-select v-if="benchType === 'online' && results?.online_qwen4" v-model="onlineBatch" aria-label="端到端实验模型">
            <el-option label="Qwen Flash（180 轮）" value="online" />
            <el-option label="Qwen4-35B-A3B（180 轮）" value="online_qwen4" />
          </el-select>
          <el-select v-if="benchType === 'online'" v-model="onlineMetric" aria-label="端到端测量指标">
            <el-option label="端到端总耗时" value="totalMs" /><el-option label="首次签发耗时" value="keyIssueMs" />
            <el-option label="ABE 解密及通信耗时" value="abeDecMs" /><el-option label="业务解密耗时" value="aesDecMs" />
            <el-option label="密码开销占比" value="cryptoShare" /><el-option label="工具调用次数" value="toolCalls" />
          </el-select>
          <template v-if="benchType === 'access'">
            <el-select v-model="accessMode" aria-label="凭证使用场景">
              <el-option label="复用凭证" value="reuse" /><el-option label="首次签发" value="issue" />
            </el-select>
            <el-select v-model="accessMetric" aria-label="固定访问测量指标">
              <el-option label="总耗时" value="totalMs" /><el-option label="读取耗时" value="storageMs" />
              <el-option label="签发耗时" value="keyIssueMs" :disabled="accessMode === 'reuse'" />
              <el-option label="ABE 解密及通信" value="abeDecMs" /><el-option label="AES 解密" value="aesDecMs" />
              <el-option label="数据处理" value="processMs" /><el-option label="读取体积" value="storedBytes" />
            </el-select>
            <el-select v-model="accessStatistic" aria-label="图表统计量">
              <el-option label="P50 中位值" value="p50" /><el-option label="P95 分位值" value="p95" />
            </el-select>
          </template>
          <span v-if="artifact.environment.architecture" class="bench-meta">{{ artifact.environment.architecture }} · Python {{ artifact.environment.python }}</span>
          <span v-if="onlineProgress" class="bench-meta">{{ onlineProgress }}</span>
        </div>
        <p v-if="benchType === 'access'" class="bench-meta access-scope">
          本机文件读取、密钥处理与数据解析 · 每组 {{ artifact.environment.trialsPerGroup }} 次 · 大模型调用 {{ artifact.environment.llmCalls }} 次
        </p>
        <div v-if="chartRows.length" class="bench-chart">
          <div class="bench-chart-head"><strong>{{ chartStatistic.toUpperCase() }} 方案对比</strong><span class="bench-meta">{{ chartUnit || "次数" }}</span></div>
          <ChartCanvas class="bench-canvas" :option="chartOption" label="按实验条件比较各方案的统计值，详细数据见下表" />
        </div>
        <details v-if="chartRows.length" class="bench-data">
          <summary>实验明细 · {{ chartRows.length }} 组</summary>
          <el-table :data="chartRows" empty-text="当前分组暂无样本">
            <el-table-column label="实验条件" min-width="100"><template #default="{ row }">{{ variationLabel(row) }}</template></el-table-column>
            <el-table-column label="方案" min-width="120"><template #default="{ row }">{{ schemeLabel(row.scheme) }}</template></el-table-column>
            <el-table-column label="均值" min-width="85"><template #default="{ row }">{{ formatMetric(value(row, 'mean')) }}</template></el-table-column>
            <el-table-column label="P50" min-width="86"><template #default="{ row }">{{ formatMetric(value(row, 'p50')) }}</template></el-table-column>
            <el-table-column label="P95" min-width="86"><template #default="{ row }">{{ formatMetric(value(row, 'p95')) }}</template></el-table-column>
            <el-table-column v-if="benchType === 'access' && accessMetric === 'totalMs'" label="相对明文差值" min-width="132">
              <template #default="{ row }">{{ baselineDelta(row) }}</template>
            </el-table-column>
            <el-table-column label="失败 / 总数" min-width="104"><template #default="{ row }">{{ row.failures }} / {{ row.trials }}</template></el-table-column>
          </el-table>
        </details>
        <WorkspaceState v-else title="当前分组暂无样本" />
      </template>
    </section>
  </section>
</template>

<script setup lang="ts">
import WorkspaceState from "./WorkspaceState.vue";
import { useLedgerLayout } from "./useLedgerLayout";
import { computed, onMounted, reactive, ref, shallowRef, watch } from "vue";
import type { EChartsOption } from "echarts";
import { activeSession, downloadBenchResults, downloadVaultAudits, errorMessage, getBenchResults, getVaultAudits, hasPermission, permission, type BenchGroup, type BenchMetric, type BenchType, type VaultAuditEntry } from "../../api/thesis";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { deviceLabel } from "./displayLabels";
import { actorLabel, decisionLabel, schemeLabel } from "./securityLabels";

const { ledgerPage, compact } = useLedgerLayout();
const canExport = computed(() => !activeSession.value?.granularAccess || hasPermission(permission.auditExport));
const active = ref<"ledger" | "bench">("ledger");
const emptyFilters = { username: "", actor: "", scheme: "", decision: "", scope: "" };
const draft = reactive({ ...emptyFilters });
const advancedFilters = ref(false);
const advancedFilterCount = computed(() =>
  [draft.actor, draft.scheme, draft.scope].filter(Boolean).length,
);
const dateRange = ref<[Date, Date] | null>(null);
const applied = shallowRef<Record<string, string>>({});
const hasAppliedFilters = computed(() => Object.keys(applied.value).length > 0);
const filtersChanged = computed(() =>
  Object.entries(draft).some(([field, value]) => (value || "") !== (applied.value[field] || "")) ||
  dateRange.value?.[0]?.getTime() !== (applied.value.from ? Date.parse(applied.value.from) : undefined) ||
  dateRange.value?.[1]?.getTime() !== (applied.value.to ? Date.parse(applied.value.to) : undefined),
);
function resetFilters() {
  Object.assign(draft, emptyFilters);
  dateRange.value = null;
  advancedFilters.value = false;
  search();
}
const entries = shallowRef<VaultAuditEntry[]>([]);
const total = ref(0);
const currentPage = ref(1);
const pageSize = ref(20);
const displayTotalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
const loading = ref(false);
const exporting = ref(false);
const ledgerError = ref("");
const benchError = ref("");
const benchLoading = ref(false);
const results = shallowRef<Awaited<ReturnType<typeof getBenchResults>>>();
const benchType = ref<"micro" | "online" | "access">("access");
const onlineBatch = ref<"online" | "online_qwen4">("online");
const activeBenchKey = computed<BenchType>(() => (benchType.value === "online" ? onlineBatch.value : benchType.value));
const benchNames: Record<BenchType, string> = {
  micro: "密码微基准",
  online: "智能体端到端-QwenFlash",
  online_qwen4: "智能体端到端-Qwen4-35B-A3B",
  access: "固定数据访问",
};
const series = ref("attributes");
const metric = ref("decapsMs");
const onlineMetric = ref("totalMs");
const accessMode = ref<"reuse" | "issue">("reuse");
const accessMetric = ref("totalMs");
const accessStatistic = ref<"p50" | "p95">("p50");
const chartStatistic = computed(() => benchType.value === "access" ? accessStatistic.value : "p50");
const metricKey = computed(() => {
  if (benchType.value === "access") return accessMetric.value;
  return benchType.value === "micro" ? metric.value : onlineMetric.value;
});
const artifact = computed(() => results.value?.[activeBenchKey.value]);
const onlineProgress = computed(() => {
  if (benchType.value !== "online" || !artifact.value) return "";
  const expected = Number(artifact.value.environment.trialsPerSchemeAndQuestion);
  if (!expected) return "";
  const done = artifact.value.groups.reduce((acc, group) => acc + group.trials, 0);
  const ok = artifact.value.groups.reduce((acc, group) => acc + group.successes, 0);
  return `已通过 ${ok} / ${done} 次（目标 ${expected * 6} 次）`;
});
const chartRows = computed(() => {
  const rows = artifact.value?.groups ?? [];
  if (benchType.value === "access") return rows.filter((row) => row.series === accessMode.value);
  return benchType.value === "online" ? rows : rows.filter((row) => row.series === series.value);
});
const auditDay = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Shanghai" });
const auditTime = new Intl.DateTimeFormat("zh-CN", { timeStyle: "medium", hourCycle: "h23", timeZone: "Asia/Shanghai" });
const actors = ["human", "data", "maintenance"];
const schemes = ["lattice_rcr_cpabe", "pairing_bsw07"];
const decisions = ["ALLOW", "DENY_POLICY", "DENY_COLLUSION", "DENY_GCM_AUTH", "DENY_CRYPTO_UNAVAILABLE", "DENY_STORAGE_UNAVAILABLE"];
function accountLabel(row: VaultAuditEntry) {
  return row.name && row.name !== row.username ? `${row.username}（${row.name}）` : row.username;
}
function executionLabel(row: VaultAuditEntry) {
  return (row.isSandbox ? "沙箱 · " : "") + actorLabel(row.actor);
}
const ms = (time: number) => `${time.toFixed(2)} ms`;
const hasStageTiming = (row: VaultAuditEntry) =>
  row.timing.storageMs > 0 || row.timing.keyIssueMs > 0 || row.timing.abeAlgoMs > 0 || row.timing.abeRpcMs > 0 || row.timing.aesDecMs > 0;
const isSize = computed(() => metricKey.value.endsWith("Bytes"));
const chartUnit = computed(() => {
  if (isSize.value) return "KiB";
  if (benchType.value === "online" && onlineMetric.value === "cryptoShare") return "%";
  if (benchType.value === "online" && onlineMetric.value === "toolCalls") return "";
  return "ms";
});
const chartOption = computed<EChartsOption>(() => {
  const categories = Array.from(new Map(chartRows.value.map((row) => [row.variation, variationLabel(row)])));
  const isAccess = benchType.value === "access";
  const plottedSchemes = isAccess ? ["plaintext", ...schemes] : schemes;
  return {
    color: isAccess ? ["#778795", "#5785a7", "#c67a52"] : ["#5785a7", "#c67a52"],
    grid: { left: 66, right: 18, top: 44, bottom: 29 },
    legend: { top: 4, itemWidth: 15 },
    tooltip: { trigger: "axis", valueFormatter: (point) =>
      typeof point === "number" ? `${point.toLocaleString("zh-CN", { maximumFractionDigits: isAccess ? 3 : 2 })} ${chartUnit.value}`.trim() : "—" },
    xAxis: { type: "category", data: categories.map(([, label]) => label) },
    yAxis: { type: "value", axisLabel: { hideOverlap: true } },
    series: plottedSchemes.filter((scheme) => chartRows.value.some((row) => row.scheme === scheme && value(row, chartStatistic.value) !== null)).map((scheme) => ({
      name: schemeLabel(scheme),
      type: "bar",
      barMaxWidth: 35,
      barMinHeight: 4,
      itemStyle: { borderRadius: [5, 5, 0, 0] },
      data: categories.map(([variation]) => {
        const row = chartRows.value.find((entry) => entry.scheme === scheme && entry.variation === variation);
        const point = row ? value(row, chartStatistic.value) : null;
        return point === null ? "-" : isSize.value ? point / 1024 : point;
      }),
    })),
  };
});

function resourceLabel(row: VaultAuditEntry) {
  if (row.isSandbox && row.resourceType === "sandbox") return "沙箱场景 " + (row.resourceId.split("_")[1] ?? "");
  const [kind, code] = row.resourceId.split(":");
  if ((kind === "telemetry" || kind === "live" || kind === "cache") && code) return deviceLabel(code);
  const level = /^knowledge_l([123])$/.exec(row.resourceType)?.[1];
  return level ? ["", "基础操作手册", "故障排查手册", "内部工艺资料"][Number(level)] : row.resourceId;
}
function resourceDetail(row: VaultAuditEntry) {
  if (row.isSandbox) return "沙箱";
  const [kind, , day] = row.resourceId.split(":");
  if (kind === "knowledge") return row.resourceId.slice("knowledge:".length).split("@")[0];
  if (kind === "cache") return "近期采样 · 缓存";
  return kind === "live" ? (day ? day + " · 在线采样" : "在线采样") : kind === "telemetry" ? (day || "历史采样") : "";
}

function value(row: BenchGroup, statistic: keyof BenchMetric) {
  return row.metrics[metricKey.value]?.[statistic] ?? null;
}
function formatMetric(value: number | null) {
  if (value === null) return "—";
  if (isSize.value) return `${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })} B · ${(value / 1024).toFixed(2)} KiB`;
  if (benchType.value === "online" && onlineMetric.value === "cryptoShare") return `${value.toFixed(2)}%`;
  if (benchType.value === "online" && onlineMetric.value === "toolCalls") return value.toFixed(1);
  if (benchType.value === "access") return `${value.toFixed(3)} ms`;
  return ms(value);
}
function baselineDelta(row: BenchGroup) {
  const delta = row.metrics.baselineDeltaMs?.[chartStatistic.value];
  const percent = row.metrics.baselineDeltaPercent?.[chartStatistic.value];
  if (delta === undefined || percent === undefined) return "—";
  return `${delta >= 0 ? "+" : ""}${delta.toFixed(3)} ms / ${percent >= 0 ? "+" : ""}${percent.toFixed(1)}%`;
}
function variationLabel(row: BenchGroup) {
  const names: Record<string, string> = { and: "全满足", or: "任一满足", mixed: "混合策略", single: "单机趋势", compare: "双机对比", knowledge: "规程检索" };
  if (benchType.value === "access") {
    const workloads: Record<string, string> = { single: "单机 1 日", compare: "双机 1 日", week: "单机 7 日", line_day: "全线 1 日", line_week: "全线 7 日", knowledge: "联锁规程 4 节" };
    return workloads[row.variation] ?? row.variation;
  }
  if (row.series === "dimension") return `n = ${row.variation}`;
  if (row.series === "attributes") return `${row.variation} 个属性`;
  return names[row.variation] ?? row.variation;
}

let auditRequest = 0;
async function load() {
  const request = ++auditRequest;
  loading.value = true;
  ledgerError.value = "";
  try {
    const data = await getVaultAudits({
      ...applied.value,
      page: String(currentPage.value),
      pageSize: String(pageSize.value),
    });
    if (request !== auditRequest) return;
    entries.value = data.entries;
    total.value = data.total ?? data.entries.length;
    if (data.page && data.page !== currentPage.value) currentPage.value = data.page;
  } catch (cause) {
    if (request !== auditRequest) return;
    entries.value = [];
    total.value = 0;
    ledgerError.value = errorMessage(cause);
  } finally {
    if (request === auditRequest) loading.value = false;
  }
}

function search() {
  if (loading.value) return;
  const range = dateRange.value;
  if (range && !(range[0].getTime() < range[1].getTime())) {
    ledgerError.value = "结束时间需要晚于起始时间";
    return;
  }
  applied.value = {
    ...Object.fromEntries(Object.entries(draft).filter(([, value]) => value)),
    ...(range ? { from: range[0].toISOString(), to: range[1].toISOString() } : {}),
  };
  currentPage.value = 1;
  void load();
}

function handleSizeChange() {
  currentPage.value = 1;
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
  if (!canExport.value || loading.value || filtersChanged.value || exporting.value || !entries.value.length) return;
  exporting.value = true;
  try { saveFile(await downloadVaultAudits(applied.value), "访问审计.csv"); }
  catch { ledgerError.value = "无法导出，请缩小筛选范围后重试"; }
  finally { exporting.value = false; }
}
async function exportBench(format: "csv" | "json") {
  const kind = activeBenchKey.value;
  try { saveFile(await downloadBenchResults(kind, format), `${benchNames[kind]}.${format}`); }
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
watch(accessMode, (mode) => {
  if (mode === "reuse" && accessMetric.value === "keyIssueMs") accessMetric.value = "totalMs";
});
onMounted(load);
</script>

<style scoped>
.audit-page {
  width: 100%;
  flex: 1;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-size: 14px;
}
.audit-head { flex: none; display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; }
.audit-panel { min-width: 0; padding: 16px; display: grid; gap: 15px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--panel-radius); box-shadow: none; }
.ledger-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 0; padding: 0; overflow: hidden; }
.ledger-head { flex: none; padding: 14px 16px; border-bottom: 1px solid var(--border); display: grid; gap: 10px; }
.ledger-alert { margin: 0; }
.ledger-table-wrap { flex: 1; min-height: 0; padding: 0 12px; overflow: hidden; }
.ledger-table-wrap:has(.workspace-state) { overflow-y: auto; }
.bench-panel { flex: 1; min-height: 0; overflow-y: auto; align-content: start; scrollbar-width: thin; }
.audit-switch, .audit-filter-row, .audit-filter-fields, .audit-filter-actions, .audit-detail, .bench-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}
.audit-filters { display: grid; gap: 10px; }
.audit-filter-row { column-gap: 18px; }
.audit-filter-row > .audit-filter-fields { flex: 0 1 644px; }
.audit-filter-fields { min-width: 0; }
.advanced-filters { padding-top: 10px; border-top: 1px solid var(--border); }
.audit-switch :deep(.el-button + .el-button), .audit-filter-actions :deep(.el-button + .el-button) { margin-left: 0; }
.audit-filter-fields :deep(.el-input), .audit-filter-fields :deep(.el-select), .bench-toolbar :deep(.el-select) { width: min(148px, 100%); }
.audit-filter-fields :deep(.el-date-editor) {
  flex: 0 1 328px;
  width: min(328px, 100%);
  min-width: 0;
}
.audit-detail { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); align-items: start;
  gap: 18px 24px; margin: 0; padding: 18px 22px; overflow-wrap: anywhere; background: var(--surface-raised); border-radius: var(--radius-sm); }
.audit-detail div { display: grid; gap: 5px; }
.audit-detail div:nth-child(3), .audit-detail div:nth-child(4) { grid-column: span 2; }
.compact-ledger .audit-detail { padding: 12px; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(148px, 100%), 1fr)); }
.compact-ledger .audit-detail div { grid-column: auto; }
.compact-ledger .ledger-head, .compact-ledger .audit-filters { grid-template-columns: minmax(0, 1fr); }
.audit-detail dt { color: var(--muted); font-size: 13px; }
.audit-detail dd { margin: 0; font-variant-numeric: tabular-nums; }
.query-hint { color: var(--muted); font-size: 13px; margin: 0; }
.bench-data summary { cursor: pointer; font-weight: 580; padding: 10px 0; }
.bench-data summary:hover { color: var(--accent); }
.audit-verdict { display: inline-flex; align-items: baseline; gap: 6px; font-weight: 650; }
.audit-verdict::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.allowed { color: var(--status-normal); }
.denied { color: var(--status-critical); }
.bench-meta { color: var(--muted); font-size: 14px; }
.access-scope { margin: 0; line-height: 1.5; }
.bench-chart { min-width: 0; padding: 18px 0 8px; border-block: 1px solid var(--border); }
.bench-chart-head { display: flex; justify-content: space-between; gap: 10px; }
.bench-canvas { height: clamp(235px, 35dvh, 374px); }
@media (max-width: 1040px) {
  .audit-page { height: auto; }
  .ledger-head { max-height: 40dvh; overflow: auto; }
  .ledger-table-wrap { min-height: 200px; }
}
</style>
