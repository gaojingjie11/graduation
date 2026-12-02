<template>
  <el-drawer :model-value="open" title="平台协同记录" size="min(480px,100vw)" @update:model-value="emit('update:open',$event)">
    <nav class="record-tabs" aria-label="记录类型">
      <button v-for="item in tabs" :key="item.kind" type="button" :aria-pressed="kind === item.kind" @click="kind = item.kind">
        {{ item.label }}
      </button>
    </nav>
    <p v-if="loading" class="muted" role="status">正在读取记录…</p>
    <p v-else-if="error" role="alert" class="record-error">{{ error }}</p>
    <p v-else-if="!records.length" class="muted">当前范围内暂无记录。</p>
    <ul v-else class="record-list">
      <li v-for="item in records" :key="item.id">
        <header>
          <strong>{{ item.title || (item.roleId ? roleLabel(item.roleId, item.roleName) : `协查申请 #${item.id}`) }}</strong>
          <span v-if="item.status || item.severity" class="record-state">{{ values[item.status ?? item.severity ?? ""] }}</span>
        </header>
        <p v-if="item.content || item.summary || item.reason">{{ item.content || item.summary || item.reason }}</p>
        <footer>
          <span v-if="item.groupId">{{ groupLabel(item.groupId, item.groupName) }}</span>
          <span v-else-if="kind === 'notices' && !item.groupId">全车间</span>
          <span v-if="item.deviceCode">{{ deviceLabel(item.deviceCode) }}</span>
          <span>{{ kind === "workorders" ? item.id : item.requester || "" }}</span>
          <time v-if="item.updatedAt || item.createdAt" :datetime="item.updatedAt || item.createdAt">
            {{ recordDate(item.updatedAt || item.createdAt || "") }}
          </time>
        </footer>
      </li>
    </ul>
  </el-drawer>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { getBusinessRecords, type BusinessRecord, type RecordKind } from "../../api/thesis/actions";
import { errorMessage } from "../../api/thesis";
import { deviceLabel, groupLabel, roleLabel } from "./displayLabels";

const props=defineProps<{open:boolean}>();
const emit=defineEmits<{"update:open":[open:boolean]}>();
const kind=ref<RecordKind>("workorders");
const loading=ref(false),records=ref<BusinessRecord[]>([]),error=ref("");
const revision=ref(0);
const tabs:{kind:RecordKind;label:string}[]=[
  {kind:"workorders",label:"检修工单"},{kind:"notices",label:"班次通报"},{kind:"access-requests",label:"协查申请"},
];
const values:Record<string,string>={open:"待处理",in_progress:"处理中",resolved:"已解决",closed:"已关闭",pending:"待审批",approved:"已通过",rejected:"已拒绝",info:"通知",warning:"提醒",important:"重要"};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { timeZone:"Asia/Shanghai", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23" });
function recordDate(value: string) {
  const time=Date.parse(value);
  return Number.isFinite(time) ? dateFormat.format(time) : "";
}
function refreshRecords() { revision.value++; }
onMounted(()=>window.addEventListener("thesis-business-updated",refreshRecords));
onUnmounted(()=>window.removeEventListener("thesis-business-updated",refreshRecords));
watch([()=>props.open,kind,revision],async([open,selected],_,cleanup)=>{
  if (!open) return;
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  loading.value=true;
  error.value="";
  try {
    const items=await getBusinessRecords(selected,controller.signal);
    if (!controller.signal.aborted) records.value=items;
  }
  catch (cause) {if(!controller.signal.aborted) error.value=errorMessage(cause);}
  finally {if (!controller.signal.aborted) loading.value=false;}
},{immediate:true});
</script>

<style scoped>
.record-tabs { display:flex; flex-wrap:wrap; gap:18px; border-bottom:1px solid var(--border); }
.record-tabs button { padding:8px 1px; border:0; border-bottom:2px solid transparent; background:none; color:var(--muted); font:inherit; font-size:14px; cursor:pointer; }
.record-tabs button[aria-pressed=true] { color:var(--accent); border-color:var(--accent); }
.record-list { list-style:none; margin:0; padding:0; }
.record-list li { padding:17px 0; border-bottom:1px solid var(--border); }
.record-list header { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
.record-list strong { color:var(--ink); font-size:15px; overflow-wrap:anywhere; }
.record-list p { margin:7px 0; color:var(--ink); font-size:14px; line-height:1.65; overflow-wrap:anywhere; white-space:pre-wrap; }
.record-list footer { display:flex; gap:4px 12px; flex-wrap:wrap; color:var(--muted); font-size:13.5px; }
.record-list footer span:empty { display:none; }
.record-state { flex:none; color:var(--accent); font-size:14px; }
.record-error { color:var(--status-critical); }
</style>
