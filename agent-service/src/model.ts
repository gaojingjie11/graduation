import { createModels, createProvider, type Model } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import type { ModelConfig } from './config.js';

export function createModel(settings: ModelConfig, id: string) {
  const model: Model<'openai-completions'> = {
    id: settings.model, name: settings.model, provider: id, api: 'openai-completions', baseUrl: settings.base_url,
    reasoning: false, input: ['text'], contextWindow: 64000, maxTokens: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false, maxTokensField: 'max_tokens' },
  };
  const models = createModels();
  models.setProvider(createProvider({
    id, models: [model], api: openAICompletionsApi(),
    auth: { apiKey: { name: 'OnCall model', resolve: async () => ({ auth: { apiKey: settings.api_key } }) } },
  }));
  return { model, models };
}

