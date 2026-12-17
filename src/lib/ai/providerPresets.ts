export interface ModelProfile {
  id: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  modelId: string;
  temperature: number;
}

export type ProviderConfig = Omit<ModelProfile, 'id' | 'name'>;

export interface ProviderPreset {
  key: string;
  name: string;
  baseUrl: string;
  modelId: string;
  requiresKey: boolean;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { key: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-4o-mini', requiresKey: true },
  { key: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', modelId: 'deepseek-chat', requiresKey: true },
  { key: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', modelId: 'openai/gpt-4o-mini', requiresKey: true },
  { key: 'ollama', name: 'Local Ollama', baseUrl: 'http://localhost:11434/v1', modelId: 'qwen2.5:7b', requiresKey: false },
];
