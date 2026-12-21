import { describe, expect, it } from 'vitest';
import { labOf } from './model-lab';

describe('labOf', () => {
  it('lê o laboratório no id do OpenRouter, inclusive nos atalhos da versão mais nova', () => {
    expect(labOf('openrouter', 'anthropic/claude-opus-5.5')).toBe('anthropic');
    expect(labOf('openrouter', '~google/gemini-pro-latest')).toBe('google');
    expect(labOf('openrouter', 'mistralai/mistral-large')).toBe('mistral');
    expect(labOf('openrouter', 'meta-llama/llama-4:free')).toBe('meta');
    expect(labOf('openrouter', 'nvidia/nemotron:free')).toBe('nvidia');
  });

  it('nos provedores próprios, o laboratório é o provedor', () => {
    expect(labOf('gemini', 'gemini-2.5-pro')).toBe('google');
    expect(labOf('openai', 'gpt-4.1')).toBe('openai');
  });

  it('não inventa ícone para os demais', () => {
    expect(labOf('openrouter', 'qwen/qwen3')).toBeNull();
    expect(labOf('openrouter', 'openrouter/free')).toBeNull();
    expect(labOf('openrouter', 'constructor/x')).toBeNull();
  });
});
