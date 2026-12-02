<template>
  <el-drawer :model-value="modelValue" title="会话记忆" size="min(500px, 100vw)" append-to-body
    @update:model-value="emit('update:modelValue', $event)">
    <div class="memory-panel" :aria-busy="loading">
      <p v-if="loading" role="status" class="memory-meta">正在读取本会话的记忆…</p>
      <div v-else-if="error" class="memory-error" role="alert">
        <span>{{ error }}</span>
        <el-button size="small" @click="emit('retry')">重试</el-button>
      </div>
      <template v-else>
        <section class="memory-section" aria-labelledby="memory-working">
          <header>
            <div><h3 id="memory-working">短期工作记忆</h3><p>最近 {{ windowSize }} 轮已完成问答随每轮自动生效</p></div>
            <span class="memory-count">{{ shortTurns.length }} / {{ windowSize }}</span>
          </header>
          <p v-if="!shortTurns.length" class="memory-meta">完成第一轮问答后，会在这里看到最近的对话。</p>
          <ul v-else class="memory-index">
            <li v-for="item in [...shortTurns].reverse()" :key="item.turn">
              <small>第 {{ item.turn }} 轮</small>
              <div><strong>{{ item.question }}</strong>
                <p v-if="item.deviceCodes.length">{{ item.deviceCodes.map(code => deviceLabel(code)).join('、') }}</p>
              </div>
            </li>
          </ul>
        </section>

        <section class="memory-section" aria-labelledby="memory-archive">
          <header>
            <div><h3 id="memory-archive">本会话长期归档</h3><p>提到早期轮次或回顾全会话时按需调取</p></div>
            <span class="memory-count">{{ archive?.archivedTurnCount ?? 0 }} 轮</span>
          </header>
          <p v-if="!archive?.archivedTurnCount" class="memory-meta">超过最近 {{ windowSize }} 轮的记录会进入此处。</p>
          <template v-else>
            <div v-if="archive.summary" class="memory-summary">
              <div><strong>最近归档摘要</strong><small>最近更新至第 {{ archive.throughTurn }} 轮</small></div>
              <p>{{ archive.summary }}</p>
              <div v-if="archive.evidenceIds.length" class="memory-sources">
                <button v-for="id in archive.evidenceIds" :key="id" type="button" @click="emit('reference', id)">{{ id }}</button>
              </div>
              <time v-if="archive.updatedAt" class="memory-meta">更新于 {{ formatDate(archive.updatedAt) }}</time>
            </div>
            <ul class="memory-index">
              <li v-for="item in archive.turns" :key="item.turn">
                <small>第 {{ item.turn }} 轮</small>
                <div><strong>{{ item.question }}</strong>
                  <p v-if="item.deviceCodes.length">{{ item.deviceCodes.map(code => deviceLabel(code)).join('、') }}</p>
                  <div v-if="item.evidenceIds.length" class="memory-sources">
                    <button v-for="id in item.evidenceIds" :key="id" type="button" @click="emit('reference', id)">{{ id }}</button>
                  </div>
                </div>
              </li>
            </ul>
          </template>
        </section>
      </template>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { ConversationMemory } from "../../api/thesis/agent";
import { deviceLabel } from "./displayLabels";
import { formatDate } from "./format";

const props=defineProps<{ modelValue:boolean; memory?:ConversationMemory; loading:boolean; error:string }>();
const emit=defineEmits<{ "update:modelValue":[value:boolean]; reference:[id:string]; retry:[] }>();
const shortTurns=computed(()=>props.memory?.shortTerm.turns??[]);
const windowSize=computed(()=>props.memory?.shortTerm.windowSize??5);
const archive=computed(()=>props.memory?.longTerm);
</script>

<style scoped>
.memory-panel { color:var(--ink); }
.memory-section { padding:15px 0 18px; border-block-start:1px solid var(--border); }
.memory-section + .memory-section { margin-top:8px; }
.memory-section header { display:flex; align-items:baseline; justify-content:space-between; gap:10px; }
.memory-section h3 { margin:0; font-size:16px; font-weight:650; }
.memory-section header p,.memory-meta { margin:5px 0; font-size:13px; color:var(--muted); }
.memory-count { font-size:13px; color:var(--accent); white-space:nowrap; font-variant-numeric:tabular-nums; }
.memory-index { margin:12px 0 0; padding:0; list-style:none; }
.memory-index li { display:grid; grid-template-columns:64px minmax(0,1fr); gap:8px; padding:9px 0; border-block-start:1px solid var(--border); }
.memory-index small,.memory-summary small { font-size:13px; color:var(--muted); }
.memory-index strong,.memory-summary strong { font-size:14px; font-weight:610; overflow-wrap:anywhere; }
.memory-index p { margin:3px 0 0; color:var(--muted); font-size:13px; }
.memory-summary { background:var(--surface-raised); border:1px solid var(--border); border-radius:9px; padding:12px; margin-block:12px; }
.memory-summary > div:first-child { display:flex; flex-wrap:wrap; gap:5px 10px; justify-content:space-between; }
.memory-summary p { font-size:14px; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; }
.memory-sources { display:flex; gap:5px 8px; flex-wrap:wrap; margin:5px 0; }
.memory-sources button { color:var(--accent); border:1px solid var(--border); border-radius:5px; background:var(--surface); padding:3px 6px; font:inherit; font-size:13px; cursor:pointer; }
.memory-sources button:hover { background:var(--accent-soft); }
.memory-error { display:flex; gap:8px; align-items:center; color:var(--status-critical); font-size:14px; }
</style>
