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
  industrialApiBaseUrl: string;
  postgres: Record<string, string | number>;
  mainModel: ModelConfig;
  workerModel: ModelConfig;
  availableModels: ModelOption[];
}

const KNOWN_MODEL_META: Record<string, { label: string; subtitle: string }> = {
  'deepseek-v4.1-flash': {
    label: 'DeepSeek V4.1 Flash',
    subtitle: '支持低 / 高 / 极致三档推理强度，兼顾速度与复杂根因分析',
  },
  'qwen-flash': {
    label: 'Qwen Flash',
    subtitle: '轻量高速多轮分析，支持 512–8192 token 思考预算',
  },
  'qwen-plus': {
    label: 'Qwen Plus',
    subtitle: '均衡主力工业分析模型，支持思考预算调节',
  },
  'qwen3-max': {
    label: 'Qwen3 Max',
    subtitle: '旗舰深度推理模型，适合跨设备长链路复杂排查',
  },
  'deepseek-v3.2': {
    label: 'DeepSeek V3.2',
    subtitle: 'DeepSeek 混合思考主力模型，兼顾严谨逻辑与工具调用',
  },
};

const MODEL_NAME_PATTERN = /^[\w./-]{1,100}$/;

function validateEndpoint(item: ModelConfig) {
  if (!item?.model || !item?.api_key || !item?.base_url) throw new Error('模型配置缺少模型、地址或凭证');
  const endpoint = new URL(item.base_url);
  if (!['https:', 'http:'].includes(endpoint.protocol)) throw new Error('模型地址格式错误');
}

function modelMetadata(id: string): { label: string; subtitle: string } {
  return KNOWN_MODEL_META[id] ?? { label: id, subtitle: '已配置的兼容 OpenAI 协议分析模型' };
}

export function buildAvailableModels(
  mainModel: ModelConfig,
  workerModel: ModelConfig,
  rawCatalog?: unknown,
  fallbackBaseModel?: string,
): ModelOption[] {
  const map = new Map<string, ModelOption>();
  const register = (
    id: string,
    overrideMain?: Partial<ModelConfig>,
    overrideWorker?: Partial<ModelConfig>,
    label?: string,
    subtitle?: string,
  ) => {
    if (!MODEL_NAME_PATTERN.test(id) || map.has(id)) return;
    const resolvedMain: ModelConfig = {
      model: id,
      api_key: overrideMain?.api_key || mainModel.api_key,
      base_url: overrideMain?.base_url || mainModel.base_url,
    };
    const resolvedWorker: ModelConfig = {
      model: id,
      api_key: overrideWorker?.api_key || overrideMain?.api_key || workerModel.api_key,
      base_url: overrideWorker?.base_url || overrideMain?.base_url || workerModel.base_url,
    };
    validateEndpoint(resolvedMain);
    validateEndpoint(resolvedWorker);
    const meta = modelMetadata(id);
    map.set(id, {
      id,
      label: label?.trim() || meta.label,
      subtitle: subtitle?.trim() || meta.subtitle,
      mainModel: resolvedMain,
      workerModel: resolvedWorker,
      isDefault: id === mainModel.model,
    });
  };

  // Always include the currently active default model first.
  register(mainModel.model);

  // Include any user-configured catalog entries from models YAML if present.
  if (Array.isArray(rawCatalog)) {
    for (const entry of rawCatalog) {
      if (typeof entry === 'string') {
        register(entry);
      } else if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const id = typeof rec.id === 'string' ? rec.id : typeof rec.model === 'string' ? rec.model : '';
        if (!id) continue;
        register(
          id,
          {
            api_key: typeof rec.api_key === 'string' ? rec.api_key : undefined,
            base_url: typeof rec.base_url === 'string' ? rec.base_url : undefined,
          },
          undefined,
          typeof rec.label === 'string' ? rec.label : undefined,
          typeof rec.subtitle === 'string' ? rec.subtitle : undefined,
        );
      }
    }
  }

  // Include original YAML default model if overridden by model-selection.local.json.
  if (fallbackBaseModel && fallbackBaseModel !== mainModel.model) {
    register(fallbackBaseModel);
  }

  // On DashScope compatible endpoints, expose the verified thinking-capable lineup by default.
  try {
    const host = new URL(mainModel.base_url).hostname.toLowerCase();
    if (host.endsWith('dashscope.aliyuncs.com')) {
      for (const preset of ['deepseek-v4.1-flash', 'qwen-flash', 'qwen-plus', 'qwen3-max', 'deepseek-v3.2']) {
        register(preset);
      }
    }
  } catch {
    /* validated above */
  }

  return [...map.values()];
}

export function resolveModelOption(config: Config, requestedModel?: string): ModelOption | undefined {
  if (!requestedModel) {
    return (
      config.availableModels.find((item) => item.isDefault) ??
      config.availableModels[0] ?? {
        id: config.mainModel.model,
        ...modelMetadata(config.mainModel.model),
        mainModel: config.mainModel,
        workerModel: config.workerModel,
        isDefault: true,
      }
    );
  }
  return config.availableModels.find((item) => item.id === requestedModel);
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
  const selectionData = selection === undefined ? undefined : JSON.parse(selection);
  const selected = selectionData?.model;
  if (selection !== undefined && (typeof selected !== 'string' || !MODEL_NAME_PATTERN.test(selected))) {
    throw new Error('本机模型选择中的模型名称无效');
  }
  const baseModelName = typeof oncall.ds_think_chat_model?.model === 'string' ? oncall.ds_think_chat_model.model : undefined;
  const mainModel = selected ? { ...oncall.ds_think_chat_model, model: selected } : oncall.ds_think_chat_model;
  const workerModel = selected ? { ...oncall.ds_quick_chat_model, model: selected } : oncall.ds_quick_chat_model;
  for (const item of [mainModel, workerModel]) {
    validateEndpoint(item);
  }
  const availableModels = buildAvailableModels(
    mainModel,
    workerModel,
    selectionData?.availableModels ?? oncall.available_models ?? oncall.models,
    baseModelName,
  );
  const industrialApiBaseUrl = local.industrialApiBaseUrl ?? 'http://127.0.0.1:8092/api/thesis';
  const apiUrl = new URL(industrialApiBaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(apiUrl.hostname)) throw new Error('工业数据接口须指向本机');
  return { port: local.port ?? 8093, industrialApiBaseUrl, postgres, mainModel, workerModel, availableModels };
}

export function safeError(error: unknown, config?: Config): string {
  let message = error instanceof Error ? error.message : '任务执行失败';
  const keys = new Set<string>();
  if (config?.mainModel.api_key) keys.add(config.mainModel.api_key);
  if (config?.workerModel.api_key) keys.add(config.workerModel.api_key);
  for (const item of config?.availableModels ?? []) {
    if (item.mainModel.api_key) keys.add(item.mainModel.api_key);
    if (item.workerModel.api_key) keys.add(item.workerModel.api_key);
  }
  for (const key of keys) {
    message = message.split(key).join('[redacted]');
  }
  return message.replace(/Bearer\s+[\w.\-]+/gi, 'Bearer [redacted]').slice(0, 500);
}
