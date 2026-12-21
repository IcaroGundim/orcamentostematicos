import type { AiProviderId } from './types';

/** Laboratórios com ícone no seletor de modelos. */
export type AiLab = 'anthropic' | 'google' | 'openai' | 'mistral' | 'meta' | 'nvidia';

export const AI_LABS: Array<{ id: AiLab; label: string }> = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'google', label: 'Google Gemini' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'mistral', label: 'Mistral' },
  { id: 'meta', label: 'Meta' },
  { id: 'nvidia', label: 'NVIDIA' },
];

const OPENROUTER_LABS: Record<string, AiLab> = {
  anthropic: 'anthropic',
  google: 'google',
  openai: 'openai',
  mistralai: 'mistral',
  meta: 'meta',
  'meta-llama': 'meta',
  nvidia: 'nvidia',
};

const PROVIDER_LABS: Record<AiProviderId, AiLab | null> = {
  anthropic: 'anthropic',
  gemini: 'google',
  openai: 'openai',
  openrouter: null,
  'codex-cli': 'openai',
  'claude-cli': 'anthropic',
  'antigravity-cli': 'google',
};

/** Quem fez o modelo. No OpenRouter vem no início do id: `~google/...`, `openai/...`. */
export function labOf(provider: AiProviderId, modelId: string): AiLab | null {
  // O Antigravity também oferece modelos de outros laboratórios.
  if (provider === 'antigravity-cli' && /^(claude|gpt)/i.test(modelId)) return /^claude/i.test(modelId) ? 'anthropic' : 'openai';
  const own = PROVIDER_LABS[provider];
  if (own) return own;
  const maker = modelId.toLowerCase().replace(/^~/, '').split('/')[0]!;
  return Object.hasOwn(OPENROUTER_LABS, maker) ? OPENROUTER_LABS[maker]! : null;
}
