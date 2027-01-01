import {listRequest} from './list-recall.js';
import { randomUUID } from 'node:crypto';
import { agentDisplayText } from './answer-text.js';
import { Pool, type PoolClient } from 'pg';
import type { BenchmarkScheme, Config } from './config.js';
import {resumeSpec} from './read-resume.js';
import { memoryState, searchWords, type MemoryFilter, type ArchiveIndex, type ContextSeed, type ConversationMemory, type MemoryTurn } from './memory.js';
import { SHORT_TERM_TURNS } from './context.js';
import type { NavigationCard } from './coordinator-tools.js';
import type { ReasoningLevel } from './reasoning.js';
import type { TimingBreakdown } from './timing.js';
import { HttpError } from './industrial.js';

export type TaskStatus = 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type Actor = 'coordinator' | 'data' | 'maintenance';
export interface TaskEvent {
  stepId?: string; id: number; at: string; actor: Actor; type: 'start' | 'tool_start' | 'tool_end' | 'tool_error' | 'delegate_start' | 'delegate_end' | 'finish' | 'memory_start' | 'memory_end' | 'thinking_start' | 'thinking_end' | 'model_switch';
  title: string; summary?: string; tool?: string; durationMs?: number;
}
export interface Evidence { id: string; actor: Actor; tool: string; title: string; source: string; summary: string; url?: string; data: unknown }
export interface Task {
  id: string; owner: string; prompt: string; deviceCode: string; status: TaskStatus;
  conversationId?: string; turn?: number; reasoningLevel?: ReasoningLevel; reasoningUsed?: boolean; thinkingActive?: boolean;
  context?: { restoredRead?:number; brief?:boolean; restoredList?:number; selectedTurns?: number[]; ordinary?: boolean; deniedTopic?: '工单' | '采样' | '告警' | '采样和告警' | '规程' | '通报' | '协查申请'; compressed: boolean; throughTurn: number; recentTurns: number; archivedTurnCount?: number; characters: number; updatedAt?: string; error?: string };
  timingBreakdown?: TimingBreakdown;
  execution?: import('./scheduler.js').ExecutionTrace;
  leaseEpoch?: number;
  deadline?: number;
  sequence?: number;
  verifiedSection?: string;
  outcome?: 'complete'|'partial'|'clarification'|'denied'|'failed'|'cancelled'|'interrupted';
  resumeOnly?: boolean;
  resumable?: boolean;
  modelRequests?: {total:number; thinking:number; effort?:string};
  benchmarkScheme?: BenchmarkScheme;
  alertId?: string; alertReview?: boolean;
  proposals?: string[]; navigation?: NavigationCard[];
  model: string; requestedModel?: string; result: string; error: string; events: TaskEvent[]; evidence: Evidence[]; actors?: Actor[];
  usage: { input: number; output: number }; createdAt: string; updatedAt: string;
}
// Normalize historical trace labels on read only, preserving prompts and stored records.
function displayTask(task: Task) {
  if (task.resumable && (!task.deadline || task.deadline<=Date.now())) task.resumable=false;
  for (const event of task.events ?? []) {
    event.title = agentDisplayText(event.title);
    if (event.summary) event.summary = agentDisplayText(event.summary);
  }
  return task;
}

export interface Conversation {
  id: string; title: string; deviceCode: string; createdAt: string; updatedAt: string;
  turnCount: number; lastPrompt: string; lastStatus?: TaskStatus; deletedAt?: string; readOnly: boolean;
}
type StoreConnection = { pool: Pool; lease: PoolClient };
// SQL columns own identity, authorization, status and timestamps. The JSON
// document contains the remaining task payload and is expanded at read time.
const taskMetadata = "'{id,owner,prompt,status,conversationId,createdAt,updatedAt}'::text[]";
function taskProjection(payload: string): string {
  return `(${payload}) || jsonb_build_object(
    'id',t.id,'sequence',t.last_seq,'leaseEpoch',t.lease_epoch,'owner',t.owner,'prompt',t.prompt,'status',t.status,
    'conversationId',t.conversation_id,'createdAt',t.created_at,'updatedAt',t.updated_at)`;
}
const recoveryDelayMs = 2000;
const leaseKey = 926008093;

export class TaskStore {
  private connection?: StoreConnection;
  private recovery?: Promise<void>;
  private retry?: ReturnType<typeof setTimeout>;
  private closing = false;
  private readonly worker = randomUUID();

  constructor(private readonly config: Config, private readonly onLeaseLost: () => Promise<void>,
    private readonly committed?: (task:Task)=>void) {}

  get available() { return this.connection !== undefined; }

  private get database(): Pool {
    if (!this.connection) throw new HttpError(503, '任务数据库暂时不可用，正在尝试恢复连接');
    return this.connection.pool;
  }

  async initialize() {
    await this.connect(true);
  }

  private async connect(initialize: boolean) {
    const pool = new Pool({
      ...this.config.postgres, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 10000, query_timeout: 12000,
    });
    pool.on('error', () => console.error('Agent task database discarded an inactive connection'));
    let lease: PoolClient | undefined;
    let lost = false;
    try {
      lease = await pool.connect();
      const connection = { pool, lease };
      lease.once('error', () => {
        lost = true;
        if (this.connection === connection) this.recover(connection);
      });
      const lock = await lease.query('SELECT pg_try_advisory_lock_shared($1::bigint) AS acquired', [leaseKey]);
      if (!lock.rows[0].acquired) throw new Error('已有工业 Agent 服务在使用该任务库');
      // The shared lock excludes the old single-worker binary. Only DDL is exclusive.
      if (initialize) {
        await lease.query('SELECT pg_advisory_lock($1::bigint)', [leaseKey+1]);
        try { await this.prepareTables(lease); }
        finally { await lease.query('SELECT pg_advisory_unlock($1::bigint)', [leaseKey+1]); }
      }
      await this.expire(pool);
      if (lost || this.closing) throw new Error('Agent task database connection no longer available');
      this.connection = connection;
    } catch (error) {
      lease?.release(true);
      await pool.end();
      throw error;
    }
  }

  private recover({ pool, lease }: StoreConnection) {
    this.connection = undefined;
    lease.release(true);
    console.error('Agent task database lease interrupted; waiting to recover');
    // Drain the old pool and tasks before any work can use a new lease.
    this.recovery = Promise.allSettled([pool.end(), this.onLeaseLost()]).then(() => {
      this.recovery = undefined;
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect() {
    if (this.closing) return;
    this.retry = setTimeout(() => {
      this.recovery = this.connect(false)
        .then(() => console.log('Agent task database recovered'))
        .catch(() => this.scheduleReconnect())
        .finally(() => { this.recovery = undefined; });
    }, recoveryDelayMs);
  }

  private async prepareTables(lease: PoolClient) {
    await lease.query(`CREATE TABLE IF NOT EXISTS agent_tasks (
      id UUID PRIMARY KEY, owner TEXT NOT NULL, prompt TEXT NOT NULL,
      status TEXT NOT NULL, document JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await lease.query(`CREATE INDEX IF NOT EXISTS agent_tasks_owner_created ON agent_tasks(owner, created_at DESC)`);
    await this.migrateConversations(lease);
  }
  private async migrateConversations(client: PoolClient) {
    try {
      await client.query('BEGIN');
      await client.query(`CREATE TABLE IF NOT EXISTS agent_conversations (
        id UUID PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(username), title TEXT NOT NULL,
        device_code TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(id,owner)
      )`);
      await client.query('ALTER TABLE agent_tasks ADD COLUMN IF NOT EXISTS conversation_id UUID');
      await client.query(`ALTER TABLE agent_tasks
        ADD COLUMN IF NOT EXISTS last_seq bigint NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS lease_epoch bigint NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS lease_until timestamptz,
        ADD COLUMN IF NOT EXISTS lease_owner uuid,
        ADD COLUMN IF NOT EXISTS request_id uuid,
        ADD COLUMN IF NOT EXISTS request_digest text,
        ADD COLUMN IF NOT EXISTS short_task boolean NOT NULL DEFAULT false;
        CREATE UNIQUE INDEX IF NOT EXISTS agent_turn_request ON agent_tasks(owner,conversation_id,request_id) WHERE request_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS agent_active_lease ON agent_tasks(lease_until) WHERE status IN ('running','cancelling')`);
      await client.query('ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
      await client.query('ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS memory JSONB');
      await client.query("ALTER TABLE agent_conversations ADD COLUMN IF NOT EXISTS access_tag TEXT NOT NULL DEFAULT ''");
      await client.query(`INSERT INTO agent_conversations(id,owner,title,device_code,created_at,updated_at)
        SELECT id,owner,LEFT(prompt,42),COALESCE(document->>'deviceCode',''),created_at,updated_at
        FROM agent_tasks WHERE conversation_id IS NULL ON CONFLICT(id) DO NOTHING`);
      await client.query(`UPDATE agent_tasks SET conversation_id=id,
        document=document || jsonb_build_object('turn',1) WHERE conversation_id IS NULL`);
      await client.query(`CREATE INDEX IF NOT EXISTS agent_tasks_conversation ON agent_tasks(conversation_id,created_at)`);
      await client.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='agent_tasks_conversation_owner_fk' AND conrelid='agent_tasks'::regclass) THEN
          ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_conversation_owner_fk
          FOREIGN KEY(conversation_id,owner) REFERENCES agent_conversations(id,owner);
        END IF;
      END $$`);
      await client.query(`ALTER TABLE agent_tasks ALTER COLUMN conversation_id SET NOT NULL;
        ALTER TABLE agent_tasks DROP CONSTRAINT IF EXISTS agent_tasks_owner_fkey;
        UPDATE agent_tasks SET document=document - ${taskMetadata} WHERE document ?| ${taskMetadata};
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='agent_tasks_status_check' AND conrelid='agent_tasks'::regclass) THEN
            ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_status_check
            CHECK (status IN ('running','cancelling','completed','failed','cancelled','interrupted'));
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='agent_tasks_payload_check' AND conrelid='agent_tasks'::regclass) THEN
            ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_payload_check
            CHECK (jsonb_typeof(document)='object' AND NOT(document ?| ${taskMetadata}));
          END IF;
        END $$`);
      await client.query(`DO $$ BEGIN
        IF to_regclass('agent_action_proposals') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname='agent_proposal_task_owner_fk' AND conrelid=to_regclass('agent_action_proposals')
        ) THEN
          CREATE UNIQUE INDEX IF NOT EXISTS agent_tasks_action_identity_idx ON agent_tasks(id,owner,conversation_id);
          ALTER TABLE agent_action_proposals ADD CONSTRAINT agent_proposal_task_owner_fk
            FOREIGN KEY(task_id,owner,conversation_id) REFERENCES agent_tasks(id,owner,conversation_id);
        END IF;
      END $$`);
      // Journal references, never raw model tokens or duplicate copies of evidence.
      await client.query(`CREATE TABLE IF NOT EXISTS agent_task_events (
          task_id uuid REFERENCES agent_tasks(id) ON DELETE CASCADE, seq bigint NOT NULL, epoch bigint NOT NULL,
          status text NOT NULL, event_count integer NOT NULL, evidence_count integer NOT NULL,
          created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(task_id,seq)
        );
        CREATE TABLE IF NOT EXISTS agent_steps (
          task_id uuid REFERENCES agent_tasks(id) ON DELETE CASCADE, epoch bigint NOT NULL,
          step_id text NOT NULL, receipt jsonb NOT NULL, PRIMARY KEY(task_id,epoch,step_id)
        );
        CREATE OR REPLACE FUNCTION record_agent_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          INSERT INTO agent_task_events(task_id,seq,epoch,status,event_count,evidence_count)
            VALUES(NEW.id,NEW.last_seq,NEW.lease_epoch,NEW.status,
              COALESCE(jsonb_array_length(NEW.document->'events'),0),COALESCE(jsonb_array_length(NEW.document->'evidence'),0));
          INSERT INTO agent_steps(task_id,epoch,step_id,receipt)
            SELECT NEW.id, NEW.lease_epoch, step->>'id', step
            FROM jsonb_array_elements(NEW.document#>'{execution,delegations}') step
            WHERE COALESCE((step->>'epoch')::bigint,NEW.lease_epoch)=NEW.lease_epoch
            ON CONFLICT(task_id,epoch,step_id) DO UPDATE SET receipt=EXCLUDED.receipt
            WHERE agent_steps.receipt->>'status'='running';
          IF NEW.status IN ('interrupted','cancelled','failed') THEN
            UPDATE agent_steps SET receipt=receipt || jsonb_build_object('status',NEW.status)
              WHERE task_id=NEW.id AND epoch=NEW.lease_epoch AND receipt->>'status'='running';
          END IF;
          RETURN NEW;
        END $$;
        CREATE OR REPLACE TRIGGER agent_checkpoint AFTER INSERT OR UPDATE OF last_seq ON agent_tasks
          FOR EACH ROW EXECUTE FUNCTION record_agent_checkpoint()`);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
  }
  async createConversation(id: string, owner: string, deviceCode: string, accessTag: string): Promise<Conversation> {
    await this.database.query(`INSERT INTO agent_conversations(id,owner,title,device_code,access_tag) VALUES($1,$2,'新会话',$3,$4)`, [id, owner, deviceCode, accessTag]);
    return (await this.conversation(id, owner, [accessTag]))!;
  }
  async conversations(owner: string, tags: string[], deleted = false): Promise<Conversation[]> {
    const result = await this.database.query(`SELECT c.id,c.title,c.device_code AS "deviceCode",c.created_at AS "createdAt",c.updated_at AS "updatedAt",c.deleted_at AS "deletedAt",
      c.access_tag <> ($2::text[])[1] AS "readOnly",
      (SELECT COUNT(*)::int FROM agent_tasks t WHERE t.conversation_id=c.id) AS "turnCount",
      COALESCE(last.prompt,'') AS "lastPrompt",last.status AS "lastStatus"
      FROM agent_conversations c LEFT JOIN LATERAL (
        SELECT prompt,status FROM agent_tasks WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1
      ) last ON TRUE WHERE c.owner=$1 AND c.access_tag=ANY($2::text[]) AND c.deleted_at IS ${deleted ? 'NOT ' : ''}NULL ORDER BY c.updated_at DESC LIMIT 100`, [owner, tags]);
    return result.rows;
  }
  async conversation(id: string, owner: string, tags: string[], deleted: boolean | 'any' = false): Promise<Conversation | undefined> {
    const deletedFilter = deleted === 'any' ? '' : ` AND deleted_at IS ${deleted ? 'NOT ' : ''}NULL`;
    const result = await this.database.query(`SELECT id,title,device_code AS "deviceCode",created_at AS "createdAt",updated_at AS "updatedAt",deleted_at AS "deletedAt",
      access_tag <> ($3::text[])[1] AS "readOnly"
      FROM agent_conversations WHERE id=$1 AND owner=$2 AND access_tag=ANY($3::text[])${deletedFilter}`, [id, owner, tags]);
    return result.rows[0] ? { ...result.rows[0], turnCount: 0, lastPrompt: '' } : undefined;
  }
  async turns(id: string, owner: string, full = false): Promise<Task[]> {
    const projection = full ? 'document' : `document - 'events' - 'evidence' || jsonb_build_object(
      'events','[]'::jsonb,'evidence','[]'::jsonb,
      'eventCount',jsonb_array_length(document->'events'),'evidenceCount',jsonb_array_length(document->'evidence'),
      'actors',(SELECT COALESCE(jsonb_agg(DISTINCT e->>'actor'),'[]') FROM jsonb_array_elements(COALESCE(document->'events','[]')) e))`;
    const result = await this.database.query(`SELECT ${taskProjection(projection)} AS document FROM agent_tasks t
      WHERE conversation_id=$1 AND owner=$2 AND EXISTS(SELECT 1 FROM agent_conversations c WHERE c.id=$1 AND c.owner=$2 AND c.deleted_at IS NULL) ORDER BY created_at ASC,id`, [id, owner]);
    return result.rows.map((row) => displayTask(row.document as Task));
  }
  async createTurn(task: Task, accessTag: string, loadHistory = true,
    request?: {id:string;digest:string}, prior?: Task, shortTask = false): Promise<ContextSeed & {existing?: Task}> {
    const pool = this.database;
    const client = await pool.connect();
    let discardClient = false;
    const onError = () => { discardClient = true; };
    client.on('error', onError);
    try {
      await client.query('BEGIN');
      const conversation = await client.query('SELECT id,memory FROM agent_conversations WHERE id=$1 AND owner=$2 AND access_tag=$3 AND deleted_at IS NULL FOR UPDATE',
        [task.conversationId, task.owner, accessTag]);
      if (!conversation.rowCount) throw new HttpError(404, '未找到该账号的会话');
      if (request) {
        const previous = await client.query(`SELECT request_digest, ${taskProjection('document')} AS document FROM agent_tasks t
          WHERE owner=$1 AND conversation_id=$2 AND request_id=$3`,[task.owner,task.conversationId,request.id]);
        if (previous.rowCount) {
          if (previous.rows[0].request_digest !== request.digest) throw new HttpError(409,'请求号已用于其他消息');
          await client.query('COMMIT');
          return {history:[],accessTag,existing:displayTask(previous.rows[0].document)};
        }
      }
      const busy = await client.query(`SELECT id FROM agent_tasks WHERE conversation_id=$1 AND status IN ('running','cancelling') LIMIT 1`, [task.conversationId]);
      if (busy.rowCount) throw new HttpError(409, '当前会话正在回复，请等待完成或停止生成');
      const count = await client.query('SELECT COUNT(*)::int AS n FROM agent_tasks WHERE conversation_id=$1', [task.conversationId]);
      task.turn = count.rows[0].n + (prior ? 0 : 1);
      if (prior && (prior.turn !== task.turn || prior.id !== task.id || !task.resumeOnly)) throw new HttpError(409,'只能继续最近一次中断的只读任务');
      task.leaseEpoch = (prior?.leaseEpoch ?? 0) + 1;
      task.sequence = (prior?.sequence ?? 0) + 1;
      const history = loadHistory ? await client.query(`SELECT ${taskProjection("document - 'events'")} AS document FROM agent_tasks t WHERE conversation_id=$1 AND owner=$2
        AND status='completed' ORDER BY (document->>'turn')::int DESC NULLS LAST, created_at DESC LIMIT $3`,
        [task.conversationId, task.owner, SHORT_TERM_TURNS]) : {rows: []};
      const recent = history.rows.map((row) => row.document as Task).reverse();
      // The conversation lock above has verified owner, access tag and deletion
      // status. Only retrieve list receipts on an explicit positional request.
      const reference=loadHistory && listRequest(task,recent.at(-1));
      let sourceLists:Task[]|undefined;
      if (reference && !reference.blocked) {
        const lists=await client.query(`SELECT ${taskProjection("document - '{events,result,draft}'::text[]")} AS document
          FROM agent_tasks t WHERE t.conversation_id=$1 AND t.owner=$2 AND t.status='completed'
          AND (t.document->>'turn')::int < $3 AND ($4::int IS NULL OR (t.document->>'turn')::int=$4)
          AND COALESCE(t.document->>'deviceCode','')=$5
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(t.document#>'{execution,deliveries}') d
            JOIN LATERAL jsonb_array_elements(t.document->'evidence') e ON e->>'id'=d->>'ref'
            WHERE d->>'state'='verified' AND ($6::text IS NULL OR d->>'goal'=$6)
            AND ($7::text IS NULL OR d->>'deviceCode'=$7)
            AND NOT (d ?| ARRAY['recordId','workorderId','alertId'])
            AND (e#>'{data,view}' IS NOT NULL OR e#>'{data,page}' IS NOT NULL))
          ORDER BY (t.document->>'turn')::int DESC LIMIT 2`,
          [task.conversationId,task.owner,task.turn,reference.turn??null,task.deviceCode||'',reference.kind??null,reference.code??null]);
        sourceLists=lists.rows.map(row=>row.document as Task);
      }
      const resume=loadHistory && !reference && resumeSpec(task);
      let sourceReads:Task[]|undefined;
      if (resume && !resume.blocked) {
        const routes=resume.topic==='business'?['business_read']:resume.topic==='conditional'?['conditional_read']:
          resume.topic==='analysis'?['process_review','period_review']:['business_read','conditional_read','process_review','period_review'];
        const reads=await client.query(`SELECT ${taskProjection("document - '{events,result,draft}'::text[]")} AS document
          FROM agent_tasks t WHERE t.conversation_id=$1 AND t.owner=$2 AND t.status='completed'
          AND (t.document->>'turn')::int < $3 AND ($4::int IS NULL OR (t.document->>'turn')::int=$4)
          AND COALESCE(t.document->>'deviceCode','')=$5 AND t.document#>>'{execution,route}'=ANY($6::text[])
          AND t.document->>'outcome'='complete' AND ($4::int IS NOT NULL OR t.document#>>'{context,restoredRead}' IS NULL)
          AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(t.document#>'{execution,deliveries}') d
            WHERE d->>'state'='verified' AND d->>'deviceCode'=$7))
          ORDER BY (t.document->>'turn')::int DESC LIMIT 2`,
          [task.conversationId,task.owner,task.turn,resume.turn??null,task.deviceCode||'',routes,resume.code??null]);
        sourceReads=reads.rows.map(row=>row.document as Task);
      }
      let memory: ConversationMemory | undefined = conversation.rows[0].memory ?? undefined;
      let archive: ArchiveIndex | undefined;
      if (recent.length === SHORT_TERM_TURNS && recent[0].turn) {
        const metadata = await client.query<ArchiveIndex>(`SELECT COUNT(*)::int AS count, MIN(turn) AS "firstTurn", MAX(turn) AS "lastTurn",
          COALESCE(array_agg(DISTINCT device) FILTER (WHERE device <> ''), '{}') AS "deviceCodes",
          COUNT(*) FILTER (WHERE turn>$4)::int AS pending
          FROM (SELECT (document->>'turn')::int AS turn, document->>'deviceCode' AS device FROM agent_tasks
            WHERE conversation_id=$1 AND owner=$2 AND status='completed' AND (document->>'turn')::int<$3) old`,
          [task.conversationId, task.owner, recent[0].turn, memory?.throughTurn ?? 0]);
        if (metadata.rows[0].count) archive = metadata.rows[0];
        if (!archive || (memory && memory.throughTurn > archive.lastTurn)) memory = undefined;
      }
      // Serialize admission across replicas, but reserve independent capacity for local help.
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)',[leaseKey+(shortTask?3:2)]);
      const slots = await client.query(`SELECT count(*)::int AS total, (count(*) FILTER (WHERE owner=$1))::int AS mine
        FROM agent_tasks WHERE status IN ('running','cancelling') AND short_task=$2`,[task.owner,shortTask]);
      if (slots.rows[0].total >= (shortTask?6:3) || slots.rows[0].mine >= 2) throw new HttpError(429,'正在执行的任务较多，请等待当前任务完成');
      const values=[task.id, task.owner, task.prompt, task.status, JSON.stringify(task), task.conversationId,
        task.createdAt, task.updatedAt, this.worker, task.leaseEpoch, shortTask];
      if (prior) {
        const resumed=await client.query(`UPDATE agent_tasks SET last_seq=last_seq+1,status=$4,document=$5::jsonb - ${taskMetadata},updated_at=$8,
          lease_owner=$9,lease_epoch=$10,short_task=$11,lease_until=clock_timestamp()+interval '15 seconds'
          WHERE id=$1 AND owner=$2 AND prompt=$3 AND conversation_id=$6 AND created_at=$7
            AND status='interrupted' AND lease_epoch=$10::bigint-1 AND document->>'resumable'='true'
            AND (document->>'deadline')::bigint > extract(epoch FROM clock_timestamp())*1000`,values);
        if (!resumed.rowCount) throw new HttpError(409,'任务已过期或已由其他实例接管');
      } else {
        await client.query(`INSERT INTO agent_tasks(id,owner,prompt,status,document,conversation_id,created_at,updated_at,
            lease_owner,lease_epoch,short_task,lease_until,request_id,request_digest,last_seq)
          VALUES($1,$2,$3,$4,$5::jsonb - ${taskMetadata},$6,$7,$8,$9,$10,$11,clock_timestamp()+interval '15 seconds',$12,$13,1)`,
          [...values,request?.id,request?.digest]);
      }
      await client.query(`UPDATE agent_conversations SET title=CASE WHEN $3=1 AND title='新会话' THEN LEFT($4,42) ELSE title END,
        device_code=$5, updated_at=NOW() WHERE id=$1 AND owner=$2`, [task.conversationId, task.owner, task.turn, task.prompt, task.deviceCode]);
      await client.query('COMMIT');
      if (this.connection?.pool !== pool) throw new HttpError(503, '任务数据库连接中断，请稍后重试');
      return { history: recent, memory, archive, accessTag,...(sourceLists?{sourceLists}:{}),...(sourceReads?{sourceReads}:{}) };
    } catch (error) {
      await client.query('ROLLBACK').catch(onError);
      throw error;
    } finally {
      client.off('error', onError);
      client.release(discardClient);
    }
  }
  async expire(pool = this.database, releaseOwner?: string) {
    await pool.query(`UPDATE agent_tasks SET last_seq=last_seq+1,updated_at=NOW(),lease_until=NULL,
      status=CASE WHEN status='cancelling' THEN 'cancelled' ELSE 'interrupted' END,
      document=document || jsonb_build_object('thinkingActive',false,
        'outcome',CASE WHEN status='cancelling' THEN 'cancelled' ELSE 'interrupted' END,
        'error',CASE WHEN status='cancelling' THEN '用户取消了任务' ELSE '执行中断，已保留最近的进度' END,
        'resumable',status='running' AND NOT (document ? 'benchmarkScheme')
          AND document#>>'{execution,action}' IS NULL AND COALESCE(document->'proposals','[]')='[]'
          AND COALESCE((document->>'deadline')::bigint,0) > extract(epoch FROM clock_timestamp())*1000)
      WHERE status IN ('running','cancelling') AND (lease_until IS NULL OR lease_until<=clock_timestamp() OR lease_owner=$1)`,[releaseOwner]);
  }
  async renew(task:Task) {
    const result=await this.database.query(`UPDATE agent_tasks SET lease_until=clock_timestamp()+interval '15 seconds'
      WHERE id=$1 AND owner=$2 AND lease_owner=$3 AND lease_epoch=$4 AND status='running' AND lease_until>clock_timestamp()`,
      [task.id,task.owner,this.worker,task.leaseEpoch]);
    return result.rowCount===1;
  }
  async cancel(id:string,owner:string,tag:string,epoch?:number) {
    const result=await this.database.query(`UPDATE agent_tasks t SET last_seq=last_seq+1,status='cancelling',updated_at=NOW()
      WHERE id=$1 AND owner=$2 AND status='running' AND ($4::bigint IS NULL OR lease_epoch=$4)
      AND EXISTS(SELECT 1 FROM agent_conversations c WHERE c.id=t.conversation_id AND c.owner=$2 AND c.access_tag=$3 AND c.deleted_at IS NULL)`,
      [id,owner,tag,epoch]);
    return result.rowCount===1;
  }
  async save(task: Task) {
    const updatedAt = new Date().toISOString();
    if (task.status==='completed') task.outcome ??= 'complete';
    if (task.status==='failed') task.outcome = task.result ? 'partial':'failed';
    if (task.status==='cancelled') task.outcome='cancelled';
    if (task.status!=='running') delete task.verifiedSection;
    const result = await this.database.query(`UPDATE agent_tasks SET last_seq=last_seq+1,status=$3,document=$4::jsonb - ${taskMetadata},updated_at=$5,
      lease_until=CASE WHEN $3 IN ('running','cancelling') THEN clock_timestamp()+interval '15 seconds' END
      WHERE id=$1 AND owner=$2 AND lease_owner=$6 AND lease_epoch=$7 AND lease_until>clock_timestamp()
      AND (status='running' OR (status='cancelling' AND $3='cancelled')) RETURNING last_seq`,
      [task.id, task.owner, task.status, JSON.stringify(task), updatedAt,this.worker,task.leaseEpoch]);
    if (!result.rowCount) throw new HttpError(409, '任务已停止或执行权已变更');
    task.updatedAt = updatedAt;
    task.sequence = Number(result.rows[0].last_seq);
    if (task.status==='running') this.committed?.(task);
  }
  async find(id: string, owner: string, tags: string[]): Promise<Task | undefined> {
    const result = await this.database.query(`SELECT ${taskProjection('document')} AS document FROM agent_tasks t WHERE t.id=$1 AND t.owner=$2 AND EXISTS(SELECT 1 FROM agent_conversations c WHERE c.id=t.conversation_id AND c.owner=$2 AND c.access_tag=ANY($3::text[]) AND c.deleted_at IS NULL)`, [id, owner, tags]);
    return result.rows[0]?.document && displayTask(result.rows[0].document);
  }
  async list(owner: string, tags: string[]) {
    const result = await this.database.query(`SELECT ${taskProjection("document - 'events' - 'evidence' - 'result'")} AS document
      FROM agent_tasks t WHERE owner=$1 AND EXISTS(SELECT 1 FROM agent_conversations c WHERE c.id=t.conversation_id AND c.owner=$1 AND c.access_tag=ANY($2::text[]) AND c.deleted_at IS NULL) ORDER BY created_at DESC LIMIT 30`, [owner, tags]);
    return result.rows.map((row) => displayTask(row.document as Task));
  }
  async renameConversation(id: string, owner: string, tags: string[], rawTitle: string): Promise<Conversation> {
    const title = rawTitle.replace(/[\r\n\t]+/g, ' ').trim();
    if (title.length < 1 || title.length > 80) throw new HttpError(400, '对话标题须为 1–80 个字符');
    const result = await this.database.query(
      'UPDATE agent_conversations SET title=$3 WHERE id=$1 AND owner=$2 AND access_tag=ANY($4::text[]) AND deleted_at IS NULL RETURNING id',
      [id, owner, title, tags],
    );
    if (!result.rowCount) throw new HttpError(404, '未找到该账号的会话');
    return (await this.conversation(id, owner, tags))!;
  }
  async deleteConversation(id: string, owner: string) {
    const result = await this.database.query(`WITH archived AS (
      UPDATE agent_conversations SET deleted_at=NOW() WHERE id=$1 AND owner=$2 AND deleted_at IS NULL RETURNING id
    ), stopped AS (
      UPDATE agent_tasks SET last_seq=last_seq+1,status='cancelled',lease_until=NULL,updated_at=NOW(),
        document=document || '{"thinkingActive":false,"resumable":false,"outcome":"cancelled","error":"会话已归档，分析已停止","result":""}'::jsonb
      WHERE conversation_id IN (SELECT id FROM archived) AND status IN ('running','cancelling','interrupted')
    ) SELECT id FROM archived`, [id, owner]);
    if (!result.rowCount) throw new HttpError(404, '未找到该账号的会话');
  }
  async purgeConversation(id: string, owner: string, tags: string[]) {
    const pool = this.database;
    const client = await pool.connect();
    let discardClient = false;
    const onError = () => { discardClient = true; };
    client.on('error', onError);
    try {
      await client.query('BEGIN');
      const found = await client.query(
        'SELECT id FROM agent_conversations WHERE id=$1 AND owner=$2 AND access_tag=ANY($3::text[]) FOR UPDATE',
        [id, owner, tags],
      );
      if (!found.rowCount) throw new HttpError(404, '未找到该账号的会话');
      const hasProposals = await client.query<{ exists: boolean }>(
        "SELECT to_regclass('agent_action_proposals') IS NOT NULL AS exists",
      );
      if (hasProposals.rows[0]?.exists) {
        await client.query('DELETE FROM agent_action_proposals WHERE conversation_id=$1 AND owner=$2', [id, owner]);
      }
      await client.query('DELETE FROM agent_tasks WHERE conversation_id=$1 AND owner=$2', [id, owner]);
      await client.query('DELETE FROM agent_conversations WHERE id=$1 AND owner=$2', [id, owner]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(onError);
      throw error;
    } finally {
      client.off('error', onError);
      client.release(discardClient);
    }
  }
  async restoreConversation(id: string, owner: string, tags: string[]) {
    const result = await this.database.query('UPDATE agent_conversations SET deleted_at=NULL,updated_at=NOW() WHERE id=$1 AND owner=$2 AND deleted_at IS NOT NULL RETURNING id', [id, owner]);
    if (!result.rowCount) throw new HttpError(404, '未找到该账号的已删除会话');
    return (await this.conversation(id, owner, tags))!;
  }
  async memory(id: string, owner: string, tags: string[]) {
    const result = await this.database.query<{memory:ConversationMemory|null; turns:MemoryTurn[]}>(`
      SELECT c.memory, COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'turn', a.turn, 'question', LEFT(a.prompt,180),
        'deviceCodes', ARRAY(SELECT DISTINCT code FROM (
          SELECT a.document->>'deviceCode' AS code
          UNION ALL SELECT e->'data'->>'deviceCode' FROM jsonb_array_elements(COALESCE(a.document->'evidence','[]')) e
          UNION ALL SELECT e->'data'->'left'->>'deviceCode' FROM jsonb_array_elements(COALESCE(a.document->'evidence','[]')) e
          UNION ALL SELECT e->'data'->'right'->>'deviceCode' FROM jsonb_array_elements(COALESCE(a.document->'evidence','[]')) e
        ) devices WHERE code <> '' ORDER BY code),
        'evidenceIds', ARRAY(SELECT 'H'||a.turn||(e->>'id') FROM jsonb_array_elements(COALESCE(a.document->'evidence','[]')) e
          WHERE e->>'id' ~ '^E[0-9]+$' LIMIT 12)
      ) ORDER BY a.turn) FROM (
        SELECT t.status,t.prompt,t.document,COALESCE((t.document->>'turn')::int, row_number() OVER (ORDER BY t.created_at,t.id)::int) AS turn
        FROM agent_tasks t WHERE t.conversation_id=c.id AND t.owner=c.owner
      ) a WHERE a.status='completed'),'[]') AS turns
      FROM agent_conversations c WHERE c.id=$1 AND c.owner=$2 AND c.access_tag=ANY($3::text[]) AND c.deleted_at IS NULL`, [id, owner, tags]);
    if (!result.rowCount) throw new HttpError(404, '未找到该账号的会话');
    return memoryState(result.rows[0].turns, result.rows[0].memory ?? undefined);
  }
  async previousQuestions(id: string, owner: string, accessTag: string, beforeTurn: number) {
    const result = await this.database.query<{turn: number; question: string; total: number}>(`
      SELECT (t.document->>'turn')::int AS turn,
        LEFT(split_part(t.prompt, E'\\n\\n【工况：', 1), 400) AS question,
        COUNT(*) OVER ()::int AS total
      FROM agent_tasks t JOIN agent_conversations c ON c.id=t.conversation_id AND c.owner=t.owner
      WHERE c.id=$1 AND c.owner=$2 AND c.access_tag=$3 AND c.deleted_at IS NULL
        AND (t.document->>'turn')::int < $4
      ORDER BY (t.document->>'turn')::int DESC LIMIT 20`, [id, owner, accessTag, beforeTurn]);
    return { total: result.rows[0]?.total ?? 0, questions: result.rows.reverse() };
  }

  // Return a bounded set of documents. Explicit recall and keyword search
  // run inside the same owner, conversation and current authorization scope.
  async recallTurns(id: string, owner: string, accessTag: string, through: number, filter: MemoryFilter): Promise<Task[]> {
    const turns = filter.turns?.length ? filter.turns.slice(0,6) : null;
    const words = turns ? [] : searchWords(filter.query ?? '').slice(0,32);
    const result = await this.database.query(`WITH candidates AS (
        SELECT t.id, (t.document->>'turn')::int AS n,
          (SELECT count(*) FROM unnest($6::text[]) AS term WHERE
            strpos(lower(concat_ws(' ',t.prompt,t.document->>'deviceCode',t.document->>'result')),term)>0) AS rank
        FROM agent_tasks t JOIN agent_conversations c ON c.id=t.conversation_id AND c.owner=t.owner
        WHERE c.id=$1 AND c.owner=$2 AND c.access_tag=$3 AND c.deleted_at IS NULL AND t.status='completed'
          AND (t.document->>'turn')::int <= $4
          AND ($5::int[] IS NULL OR (t.document->>'turn')::int=ANY($5))
      ), ranked AS (
        SELECT *, row_number() OVER (ORDER BY n) AS pos FROM candidates
      ), selected AS (
        SELECT id,n FROM ranked
        ORDER BY rank DESC, (cardinality($6::text[])=0 AND pos<=2) DESC, n DESC LIMIT 6
      )
      SELECT ${taskProjection("document - 'events'")} AS document
      FROM selected JOIN agent_tasks t USING(id) ORDER BY n`,
      [id,owner,accessTag,through,turns,words]);
    return result.rows.map(row => row.document as Task);
  }
  async archiveTurns(id:string, owner:string, accessTag:string, throughTurn:number, afterTurn=0, limit?:number):Promise<Task[]> {
    const result=await this.database.query(`SELECT ${taskProjection("document - 'events'")} AS document FROM agent_tasks t
      JOIN agent_conversations c ON c.id=t.conversation_id AND c.owner=t.owner
      WHERE c.id=$1 AND c.owner=$2 AND c.access_tag=$3 AND c.deleted_at IS NULL AND t.status='completed'
      AND (t.document->>'turn')::int BETWEEN ($4::int+1) AND $5::int ORDER BY (t.document->>'turn')::int LIMIT $6`,
      [id,owner,accessTag,afterTurn,throughTurn,limit ?? null]);
    return result.rows.map(row=>row.document as Task);
  }
  async saveMemory(id: string, owner: string, accessTag:string, memory: ConversationMemory, task:Task) {
    const result = await this.database.query(`UPDATE agent_conversations SET memory=$4 WHERE id=$1 AND owner=$2 AND access_tag=$3 AND deleted_at IS NULL
       AND EXISTS(SELECT 1 FROM agent_tasks WHERE id=$5 AND conversation_id=$1 AND status='running'
        AND lease_owner=$6 AND lease_epoch=$7 AND lease_until>clock_timestamp() FOR SHARE)`,
      [id, owner, accessTag, JSON.stringify(memory),task.id,this.worker,task.leaseEpoch]);
    if (!result.rowCount) throw new HttpError(404, '会话已删除，摘要未保存');
  }
  async release() {
    if (this.connection) await this.expire(this.connection.pool,this.worker).catch(()=>{});
  }
  async close() {
    this.closing = true;
    clearTimeout(this.retry);
    await this.recovery;
    const connection = this.connection;
    this.connection = undefined;
    if (!connection) return;
    await this.expire(connection.pool,this.worker).catch(()=>{});
    connection.lease.release(true);
    await connection.pool.end();
  }
}
