import { lstat, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { parse } from 'yaml';

export const serviceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const benchmarkApi = {
  lattice_rcr_cpabe: 'http://127.0.0.1:8192/api/thesis',
  pairing_bsw07: 'http://127.0.0.1:8292/api/thesis',
} as const;
export type BenchmarkScheme = keyof typeof benchmarkApi;
export const wenxinModelId = 'baidu/ernie-5.5-flash-preview:free';
const openRouterEndpoint = 'https://openrouter.ai/api/v1';
const deepSeekFlash = 'deepseek-v4.1-flash';
const deepSeekFlashVersion = /^deepseek-v4\.1-flash-(\d{4})$/;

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
  intentModel?: ModelConfig;
  availableModels: ModelOption[];
}

const KNOWN_MODEL_META: Record<string, { label: string; subtitle: string }> = {
  [wenxinModelId]: { label: '文心 5.5 Flash Preview', subtitle: 'OpenRouter 免费版本，受额度限制' },
  [deepSeekFlash]: {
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

const MODEL_NAME_PATTERN = /^(?=.{1,100}$)[\w./-]+(?::[\w-]+)?$/;

function validateEndpoint(item: ModelConfig) {
  if (!item?.model || !item?.api_key || !item?.base_url) throw new Error('模型配置缺少模型、地址或凭证');
  const endpoint = new URL(item.base_url);
  if (!['https:', 'http:'].includes(endpoint.protocol)) throw new Error('模型地址格式错误');
}

function modelMetadata(id: string): { label: string; subtitle: string } {
  const version = deepSeekFlashVersion.exec(id);
  if (version) {
    const base = KNOWN_MODEL_META[deepSeekFlash];
    return { ...base, label: `${base.label} ${version[1]}` };
  }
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
      const flash = deepSeekFlashVersion.test(mainModel.model) ? mainModel.model : deepSeekFlash;
      for (const preset of [flash, 'qwen-flash', 'qwen-plus', 'qwen3-max', 'deepseek-v3.2']) {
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
  const selected = config.availableModels.find((item) => item.id === requestedModel);
  if (selected || requestedModel !== deepSeekFlash || !deepSeekFlashVersion.test(config.mainModel.model)) {
    return selected;
  }
  // A browser tab opened before the model switch may still submit the previous ID.
  return config.availableModels.find((item) => item.id === config.mainModel.model);
}

export function backupFor(config: Config, current: ModelConfig, role: 'coordinator' | 'maintenance'): ModelConfig | undefined {
  const settings = (option: ModelOption) => role === 'coordinator' ? option.mainModel : option.workerModel;
  const other = config.availableModels.filter(option => settings(option).model !== current.model);
  const endpoint = (model: ModelConfig) => model.base_url.replace(/\/+$/, '');
  const sibling = other.filter(option => endpoint(settings(option)) === endpoint(current));
  // Existing providers retain their own data path. Users who select the OpenRouter
  // model may fall back to the platform's configured default.
  const candidates = current.model === wenxinModelId && endpoint(current) === openRouterEndpoint ? other : sibling;
  const backup = candidates.find(option => option.isDefault)
    ?? candidates.find(option => option.id === 'qwen-flash')
    ?? candidates[0];
  return backup && settings(backup);
}

export async function loadOpenRouterModel() {
  let key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    const path = resolve(homedir(), '.local/state/industrial-thesis/openrouter.key');
    const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (!info) return undefined;
    if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('OpenRouter 密钥必须保存在仅所有者可读的普通文件中');
    key = (await readFile(path, 'utf8')).trim();
  }
  if (!/^sk-or-v1-[a-f0-9]{64}$/i.test(key)) throw new Error('OpenRouter 密钥格式无效');
  return { id: wenxinModelId, api_key: key, base_url: openRouterEndpoint };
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
  const configuredModels = selectionData?.availableModels ?? oncall.available_models ?? oncall.models;
  const catalog = Array.isArray(configuredModels) ? configuredModels : [];
  const wenxin = await loadOpenRouterModel().catch(() => {
    console.warn('OpenRouter 凭证不可用，文心暂未启用');
    return undefined;
  });
  const availableModels = buildAvailableModels(mainModel, workerModel, wenxin ? [wenxin, ...catalog] : catalog, baseModelName);
  const intentModel = oncall.ds_quick_chat_model as ModelConfig;
  validateEndpoint(intentModel);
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
