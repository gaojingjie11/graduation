import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { parse } from 'yaml';

export const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const benchmarkApi = {
  lattice_rcr_cpabe: 'http://127.0.0.1:8192/api/thesis',
  pairing_bsw07: 'http://127.0.0.1:8292/api/thesis',
} as const;
export type BenchmarkScheme = keyof typeof benchmarkApi;

export interface ModelConfig { model: string; api_key: string; base_url: string }
export interface Config {
  port: number;
  industrialApiBaseUrl: string;
  postgres: Record<string, string | number>;
  mainModel: ModelConfig;
  workerModel: ModelConfig;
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
  if (!['127.0.0.1', 'localhost', '::1'].includes(String(postgres.host)) || postgres.database !== 'industrial_thesis') {
    throw new Error('Agent 任务库须指向本机 industrial_thesis 数据库');
  }
  delete postgres.sslmode;
  if (postgres.port) postgres.port = Number(postgres.port);
  const selection = await readFile(resolve(serviceRoot, 'config/model-selection.local.json'), 'utf8')
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
  const selected = selection === undefined ? undefined : JSON.parse(selection)?.model;
  if (selection !== undefined && (typeof selected !== 'string' || !/^[\w./-]{1,100}$/.test(selected))) {
    throw new Error('本机模型选择中的模型名称无效');
  }
  const mainModel = selected ? { ...oncall.ds_think_chat_model, model: selected } : oncall.ds_think_chat_model;
  const workerModel = selected ? { ...oncall.ds_quick_chat_model, model: selected } : oncall.ds_quick_chat_model;
  for (const item of [mainModel, workerModel]) {
    if (!item?.model || !item?.api_key || !item?.base_url) throw new Error('模型配置缺少模型、地址或凭证');
    const endpoint = new URL(item.base_url);
    if (!['https:', 'http:'].includes(endpoint.protocol)) throw new Error('模型地址格式错误');
  }
  const industrialApiBaseUrl = local.industrialApiBaseUrl ?? 'http://127.0.0.1:8092/api/thesis';
  const apiUrl = new URL(industrialApiBaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(apiUrl.hostname)) throw new Error('工业数据接口须指向本机');
  return { port: local.port ?? 8093, industrialApiBaseUrl, postgres, mainModel, workerModel };
}

export function safeError(error: unknown, config?: Config): string {
  let message = error instanceof Error ? error.message : '任务执行失败';
  for (const key of [config?.mainModel.api_key, config?.workerModel.api_key]) {
    if (key) message = message.split(key).join('[redacted]');
  }
  return message.replace(/Bearer\s+[\w.\-]+/gi, 'Bearer [redacted]').slice(0, 500);
}
