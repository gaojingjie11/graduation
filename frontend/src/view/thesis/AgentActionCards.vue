<template>
  <div v-if="ids.length || navigation.length" class="operation-stack" aria-label="动作与工作台联动">
    <section v-for="proposal in proposals" :key="proposal.id" class="proposal">
      <header>
        <div class="proposal-icon"><el-icon><Tickets /></el-icon></div>
        <div>
          <h3>{{ proposal.payload.title || proposal.title }}</h3>
          <span v-if="proposal.payload.title" class="proposal-kind">{{ proposal.title }}</span>
        </div>
        <span class="proposal-state" :class="proposal.status">{{ states[proposal.status] }}</span>
      </header>
      <dl>
        <template v-for="(value, field) in proposal.payload" :key="field">
          <div v-if="value && labels[field]" :class="{ 'proposal-copy': detailFields.has(field) }">
            <dt>{{ labels[field] }}</dt>
            <dd v-if="Array.isArray(value)"><ul><li v-for="item in value" :key="item">{{ item }}</li></ul></dd>
            <dd v-else>{{ fieldLabel(proposal, field, value) }}</dd>
          </div>
        </template>
      </dl>
      <footer v-if="proposal.status === 'pending'">
        <el-button :disabled="busy === proposal.id" @click="decide(proposal, 'reject')">取消</el-button>
        <el-button type="primary" :loading="busy === proposal.id" @click="decide(proposal, 'approve')">确认执行</el-button>
      </footer>
      <div v-else-if="proposal.result" class="proposal-result-row" role="status">
        <p class="proposal-result">
          <el-icon><CircleCheck /></el-icon>{{ resultLabel(proposal) }}
        </p>
        <RouterLink v-if="opsTarget(proposal)" :to="opsTarget(proposal)!" class="proposal-jump">
          前往运维协同查看 →
        </RouterLink>
      </div>
    </section>
    <p v-if="error" class="operation-error" role="alert">{{ error }} <button type="button" @click="retry++">重试读取</button></p>
    <div v-if="navigation.length" class="navigation-list">
      <RouterLink v-for="link in navigation.filter(safeLink)" :key="link.path + JSON.stringify(link.query)"
        :to="{ path: link.path, query: link.query }" class="navigation-entry">
        <el-icon><Position /></el-icon>
        <span>{{ link.title }}<small v-if="link.query.code || link.query.device">{{ deviceLabel(link.query.code || link.query.device) }}</small></span>
        <el-icon class="navigation-arrow"><ArrowRight /></el-icon>
      </RouterLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ArrowRight, CircleCheck, Position, Tickets } from "@element-plus/icons-vue";
import { decideProposal, getProposal, type ActionProposal, type NavigationCard } from "../../api/thesis/actions";
import { errorMessage } from "../../api/thesis";
import { deviceLabel, groupLabel, roleLabel } from "./displayLabels";

const props = defineProps<{ ids: string[]; navigation: NavigationCard[] }>();
const proposals = ref<ActionProposal[]>([]);
const busy = ref("");
const error = ref("");
const retry = ref(0);
const states = { pending:"待确认", approved:"已执行", rejected:"已取消" };
const labels: Record<string,string> = {deviceCode:"设备",alertId:"告警编号",summary:"工单摘要",workorderId:"工单编号",status:"目标状态",
  priority:"优先级",groupId:"设备组",content:"通报内容",severity:"级别",roleId:"申请角色",reason:"申请理由",requestId:"申请编号",
  decision:"审批结果",note:"处理结果",checklist:"检修步骤"};
const detailFields = new Set(["summary", "content", "reason", "note", "checklist"]);
const enumFields = new Set(["status", "priority", "severity", "decision"]);
const values:Record<string,string> = { low:"低",medium:"中",high:"高",urgent:"紧急",open:"待处理",in_progress:"处理中",resolved:"已解决",
  closed:"已完成",investigating:"排查中",info:"信息",warning:"提醒",important:"重要",approved:"同意",rejected:"拒绝" };
const safeLink = (link: NavigationCard) => ["/homePage","/dataCenter","/replay"].includes(link.path) || /^\/device\/[A-Z0-9-]+$/.test(link.path);
function fieldLabel(proposal: ActionProposal, field: string, value: string) {
  if (field === "status" && value === "resolved" && proposal.actionType === "update_workorder") return "已完成";
  if (field === "groupId") return groupLabel(value, proposal.groupName);
  if (field === "roleId") return roleLabel(value, proposal.roleName);
  if (field === "deviceCode") return deviceLabel(value);
  return enumFields.has(field) ? values[value] ?? value : value;
}
function opsTarget(proposal: ActionProposal) {
  if (proposal.actionType === "create_workorder" || proposal.actionType === "update_workorder") {
    return { path: "/operations", query: { tab: "workorders" } };
  }
  if (proposal.actionType === "publish_notice") {
    return { path: "/operations", query: { tab: "notices" } };
  }
  if (proposal.actionType === "request_access" || proposal.actionType === "approve_access_request") {
    return { path: "/operations", query: { tab: "requests" } };
  }
  return undefined;
}
function resultLabel(proposal:ActionProposal) {
  const result=proposal.result;
  if (result?.workorderId) return `工单 ${result.workorderId} · ${result.status === "resolved" ? "已完成" : values[result.status] ?? "已更新"}`;
  if (result?.noticeId) return `已发布通报 #${result.noticeId}`;
  if (result?.requestId) return `协查申请 #${result.requestId} · ${values[result.status] ?? "待审批"}`;
  return "已更新平台记录";
}
watch([()=>props.ids.join(","),retry],async ([ids],_,cleanup)=>{
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  error.value="";
  proposals.value=[];
  const responses=await Promise.allSettled(ids ? ids.split(",").map(id=>getProposal(id,controller.signal)) : []);
  if (controller.signal.aborted) return;
  proposals.value=responses.flatMap(result=>result.status==="fulfilled" ? [result.value] : []);
  const rejected=responses.find(result=>result.status==="rejected");
  if (rejected?.status==="rejected") error.value=errorMessage(rejected.reason);
},{immediate:true});
async function decide(proposal:ActionProposal, decision:"approve"|"reject") {
  if (busy.value) return;
  busy.value=proposal.id;
  error.value="";
  try {
    const updated=await decideProposal(proposal.id,decision);
    proposals.value=proposals.value.map(item=>item.id===updated.id ? { ...item, ...updated } : item);
    if (updated.status==="approved") window.dispatchEvent(new Event("thesis-business-updated"));
  } catch (cause) { error.value=errorMessage(cause); }
  finally {busy.value="";}
}
</script>

<style scoped>
.operation-stack { display:grid; gap:12px; margin:16px 0; }
.proposal { padding:16px; border:1px solid var(--border); border-inline-start:3px solid var(--accent); border-radius:10px; background:var(--surface-raised); }
.proposal header { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:start; gap:12px; }
.proposal-icon { display:grid; place-items:center; width:34px; height:34px; border-radius:8px; color:var(--accent); background:var(--accent-soft); }
.proposal h3 { font-size:16px; font-weight:650; color:var(--ink); margin:0; overflow-wrap:anywhere; }
.proposal-kind { display:block; color:var(--muted); font-size:14px; margin-top:2px; }
.proposal-state { margin-top:2px; font-size:14px; color:var(--muted); white-space:nowrap; }
.proposal-state.pending { color:var(--status-warning); }
.proposal-state.approved,.proposal-result { color:var(--status-normal,var(--accent)); }
.proposal dl { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%, 170px),1fr)); gap:8px 16px; margin:15px 0; font-size:14px; line-height:1.6; }
.proposal dl div { display:grid; grid-template-columns:auto minmax(0,1fr); gap:8px; }
.proposal dl .proposal-copy { grid-column:1/-1; grid-template-columns:1fr; gap:3px; }
.proposal dt { color:var(--muted); }
.proposal dd { margin:0; overflow-wrap:anywhere; white-space:pre-wrap; }
.proposal dd ul { margin:0; padding-inline-start:15px; }
.proposal footer { display:flex; justify-content:flex-end; border-top:1px solid var(--border); padding-top:10px; }
.proposal-result-row { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 14px; border-top:1px solid var(--border); padding-top:10px; }
.proposal-result,.operation-error { margin:0; font-size:14px; display:flex; align-items:center; gap:5px; }
.proposal-jump { color:var(--accent); font-size:13.5px; font-weight:600; text-decoration:none; }
.proposal-jump:hover { text-decoration:underline; }
.operation-error { color:var(--status-critical); }
.operation-error button { color:var(--accent); background:none; border:0; text-decoration:underline; cursor:pointer; }
.navigation-list { display:grid; gap:4px; }
.navigation-entry { display:flex; align-items:center; gap:9px; padding:9px 12px; border:1px solid var(--border); border-radius:7px; color:var(--accent); text-decoration:none; font-size:14px; }
.navigation-entry:hover { background:var(--accent-soft); }
.navigation-entry small { margin-inline-start:8px; color:var(--muted); font-size:13.5px; }
.navigation-arrow { margin-inline-start:auto; }
</style>
