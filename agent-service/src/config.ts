import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { parse } from 'yaml';
import type { ModelCircuit } from './model-circuit.js';

export const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const benchmarkApi = {
  lattice_rcr_cpabe: 'http://127.0.0.1:8192/api/thesis',
  pairing_bsw07: 'http://127.0.0.1:8292/api/thesis',
} as const;
export type BenchmarkScheme = keyof typeof benchmarkApi;
export const deepSeekModel = 'deepseek-v4.1-flash-1214';
export const deepSeekBackupModel = 'deepseek-v4.1-flash-1017';
export interface ModelConfig { model: string; api_key: string; base_url: string }
export interface ModelOption {
  id: string;
  label: string;
  subtitle: string;
  mainModel: ModelConfig;
  workerModel: ModelConfig;
  isDefault: boolean;
}
export interface Config {
  port: number;
  modelCircuit?: ModelCircuit;
  industrialApiBaseUrl: string;
  postgres: Record<string, string | number>;
  mainModel: ModelConfig;
  workerModel: ModelConfig;
  intentModel?: ModelConfig;
  availableModels: ModelOption[];
}

function validateEndpoint(item: ModelConfig) {
  if (!item?.model || !item?.api_key || !item?.base_url) throw new Error('模型配置缺少模型、地址或凭证');
  const endpoint = new URL(item.base_url);
  if (!['https:', 'http:'].includes(endpoint.protocol)) throw new Error('模型地址格式错误');
}

// Credentials come from the deployment. Only these two IDs may be selected
// by the UI, the coordinator, expert workers or an automatic retry.
export function buildAvailableModels(mainModel: ModelConfig, workerModel: ModelConfig): ModelOption[] {
  const selected = mainModel.model === deepSeekBackupModel ? deepSeekBackupModel : deepSeekModel;
  return [
    { id: deepSeekModel, label: 'DeepSeek V4.1 Flash 1214', subtitle: '推理强度 low / high / max' },
    { id: deepSeekBackupModel, label: 'DeepSeek V4.1 Flash 1017', subtitle: '推理强度 low / high / max' },
  ].map(meta => ({
    ...meta, isDefault: meta.id === selected,
    mainModel: { ...mainModel, model: meta.id },
    workerModel: { ...workerModel, model: meta.id },
  })).sort((a,b) => Number(b.isDefault) - Number(a.isDefault));
}

export function resolveModelOption(config: Config, requestedModel?: string): ModelOption | undefined {
  return requestedModel
    ? config.availableModels.find(option => option.id === requestedModel)
    : config.availableModels.find(option => option.isDefault) ?? config.availableModels[0];
}

export function backupFor(config: Config, current: ModelConfig, role: 'coordinator' | 'maintenance'): ModelConfig | undefined {
  const endpoint = (model: ModelConfig) => model.base_url.replace(/\/+$/, '');
  return config.availableModels.map(option => role === 'coordinator' ? option.mainModel : option.workerModel)
    .find(model => model.model !== current.model && endpoint(model) === endpoint(current));
}

export async function loadConfig(): Promise<Config> {
  const local = JSON.parse(await readFile(resolve(serviceRoot, 'config/local.json'), 'utf8'));
  const oncall = parse(await readFile(local.modelConfigPath ?? local.oncallConfigPath, 'utf8'));
  const database = parse(await readFile(local.postgresConfigPath, 'utf8'));
  const postgres: Record<string, string | number> = {};
  // The existing Go service uses libpq keyword/value syntax, with quoted values supported.
  const dsn = String(database.postgres?.dsn ?? '');
  for (const match of dsn.matchAll(/(\w+)=(?:'((?:[^'\\]|\\.)*)'|([^\s]+))/g)) {
    const value = (match[2] ?? match[3]).replace(/\\(.)/g, '$1');
    const names: Record<string, string> = { dbname: 'database' };
    postgres[names[match[1]] ?? match[1]] = value;
  }
  if (!['127.0.0.1', 'localhost', '::1', 'sc-postgres'].includes(String(postgres.host)) || postgres.database !== 'industrial_thesis') {
    throw new Error('Agent 任务库须指向本机 industrial_thesis 数据库');
  }
  delete postgres.sslmode;
  if (postgres.port) postgres.port = Number(postgres.port);
  const selection = await readFile(resolve(serviceRoot, 'config/model-selection.local.json'), 'utf8')
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
  const selected = selection === undefined ? oncall.ds_think_chat_model?.model : JSON.parse(selection)?.model;
  const availableModels = buildAvailableModels(
    { ...oncall.ds_think_chat_model, model: selected }, oncall.ds_quick_chat_model,
  );
  const { mainModel, workerModel } = availableModels[0];
  validateEndpoint(mainModel);
  validateEndpoint(workerModel);
  const intentModel = workerModel;
  const industrialApiBaseUrl = local.industrialApiBaseUrl ?? 'http://127.0.0.1:8092/api/thesis';
  const apiUrl = new URL(industrialApiBaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(apiUrl.hostname)) throw new Error('工业数据接口须指向本机');
  return { port: local.port ?? 8093, industrialApiBaseUrl, postgres, mainModel, workerModel, intentModel, availableModels };
}

export function safeError(error: unknown, config?: Config): string {
  let message = error instanceof Error ? error.message : '任务执行失败';
  const keys = new Set<string>();
  if (config?.mainModel.api_key) keys.add(config.mainModel.api_key);
  if (config?.workerModel.api_key) keys.add(config.workerModel.api_key);
  if (config?.intentModel?.api_key) keys.add(config.intentModel.api_key);
  for (const item of config?.availableModels ?? []) {
    if (item.mainModel.api_key) keys.add(item.mainModel.api_key);
    if (item.workerModel.api_key) keys.add(item.workerModel.api_key);
  }
  for (const key of keys) {
    message = message.split(key).join('[redacted]');
  }
  return message.replace(/Bearer\s+[\w.\-]+/gi, 'Bearer [redacted]').slice(0, 500);
}
