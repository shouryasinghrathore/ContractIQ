import { Logger } from '@nestjs/common';
import { FallbackLlmProvider } from './fallback-llm.provider';
import { LlmProviderError } from './llm.provider';
import type { GenerationResult, LlmProvider } from './llm.provider';

describe('FallbackLlmProvider', () => {
  const prompt = { system: 'Use evidence.', user: 'private question' };
  const result: GenerationResult = {
    output: { status: 'answered', answer: '30 days', citations: [] },
    usage: { inputTokens: 5, outputTokens: 3, totalTokens: 8 },
  };
  const primary = jest.fn<
    ReturnType<LlmProvider['generate']>,
    [typeof prompt]
  >();
  const backup = jest.fn<
    ReturnType<LlmProvider['generate']>,
    [typeof prompt]
  >();
  const provider = new FallbackLlmProvider(
    { generate: primary },
    { generate: backup },
  );

  let warn: jest.SpyInstance;

  beforeEach(() => {
    primary.mockReset().mockResolvedValue(result);
    backup.mockReset().mockResolvedValue(result);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('never calls secondary on successful primary generation', async () => {
    await expect(provider.generate(prompt)).resolves.toBe(result);
    expect(primary).toHaveBeenCalledTimes(1);
    expect(backup).not.toHaveBeenCalled();
  });

  it.each([
    new LlmProviderError('timeout'),
    new LlmProviderError('unavailable'),
    new LlmProviderError('upstream', true),
  ])(
    'fails over once on an eligible error and starts with primary next time',
    async (error) => {
      primary.mockRejectedValueOnce(error);
      const secondaryResult = {
        output: { status: 'insufficient_context', answer: null, citations: [] },
      };
      backup.mockResolvedValueOnce(secondaryResult);
      await expect(provider.generate(prompt)).resolves.toBe(secondaryResult);
      expect(backup).toHaveBeenCalledTimes(1);
      expect(backup).toHaveBeenCalledWith(prompt);
      expect(warn).toHaveBeenCalledWith({
        event: 'rag.llm_fallback',
        reason: error.kind,
      });
      await expect(provider.generate(prompt)).resolves.toBe(result);
      expect(primary).toHaveBeenCalledTimes(2);
      expect(backup).toHaveBeenCalledTimes(1);
    },
  );

  it.each([new LlmProviderError('upstream'), new Error('unexpected')])(
    'does not mask non-transient or unexpected errors',
    async (error) => {
      primary.mockRejectedValueOnce(error);
      await expect(provider.generate(prompt)).rejects.toBe(error);
      expect(backup).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    { status: 'insufficient_context', answer: null, citations: [] },
  ])(
    'does not fall back on model output (RagService validates it)',
    async (output) => {
      primary.mockResolvedValueOnce({ output });
      await expect(provider.generate(prompt)).resolves.toEqual({ output });
      expect(backup).not.toHaveBeenCalled();
    },
  );

  it('propagates secondary failure without looping', async () => {
    primary.mockRejectedValueOnce(new LlmProviderError('timeout'));
    const error = new LlmProviderError('unavailable');
    backup.mockRejectedValueOnce(error);
    await expect(provider.generate(prompt)).rejects.toBe(error);
    expect(primary).toHaveBeenCalledTimes(1);
    expect(backup).toHaveBeenCalledTimes(1);
  });
});
