import { readFallbackOptions } from './fallback-config';
import { OpenAiCompatibleLlmProvider } from './openai-compatible-llm.provider';

const env = {
  LLM_FALLBACK_URL: 'https://secondary.example.test/v1/chat/completions',
  LLM_FALLBACK_API_KEY: 'fake-key',
  LLM_FALLBACK_MODEL: 'structured-model',
};
const prompt = { system: 'Use only evidence.', user: 'Synthetic question' };
const output = {
  status: 'answered',
  answer: 'Thirty days.',
  citations: [{ sourceId: 'S1', excerpt: 'Payment is due within 30 days.' }],
};
const completion = (content: string | null, finish_reason = 'stop') =>
  Response.json({
    choices: [{ message: { content }, finish_reason }],
    usage: { prompt_tokens: 60, completion_tokens: 20, total_tokens: 80 },
  });

describe('readFallbackOptions', () => {
  it('is opt-in and keeps existing unconfigured behavior', () => {
    expect(readFallbackOptions({})).toBeUndefined();
    expect(
      readFallbackOptions({
        LLM_FALLBACK_URL: ' ',
        LLM_FALLBACK_API_KEY: '',
        LLM_FALLBACK_MODEL: '',
      }),
    ).toBeUndefined();
  });

  it('enables OpenRouter using only its key and a free default model', () => {
    expect(
      readFallbackOptions({ OPENROUTER_API_KEY: 'fake-router-key' }),
    ).toEqual({
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: 'fake-router-key',
      model: 'openai/gpt-oss-20b:free',
      timeoutMs: 10_000,
    });
    expect(
      readFallbackOptions({
        OPENROUTER_API_KEY: 'fake-router-key',
        OPENROUTER_MODEL: 'custom-model',
        LLM_FALLBACK_TIMEOUT_MS: '12000',
      }),
    ).toMatchObject({ model: 'custom-model', timeoutMs: 12_000 });
  });

  it('rejects ambiguous OpenRouter and generic settings', () => {
    expect(() =>
      readFallbackOptions({ ...env, OPENROUTER_API_KEY: 'fake-router-key' }),
    ).toThrow('Configure either OpenRouter or the generic LLM fallback');
    expect(() =>
      readFallbackOptions({ OPENROUTER_MODEL: 'custom-model' }),
    ).toThrow('OPENROUTER_API_KEY is required');
  });

  it('requires endpoint, model and secret together', () => {
    expect(() =>
      readFallbackOptions({ LLM_FALLBACK_URL: env.LLM_FALLBACK_URL }),
    ).toThrow('LLM fallback requires');
    expect(readFallbackOptions(env)).toEqual({
      url: env.LLM_FALLBACK_URL,
      model: env.LLM_FALLBACK_MODEL,
      apiKey: env.LLM_FALLBACK_API_KEY,
      timeoutMs: 10_000,
    });
  });

  it.each([
    'http://host/v1/chat/completions',
    'https://host/v1',
    'https://secret@host/v1/chat/completions',
    'https://host/v1/chat/completions?key=secret',
  ])('rejects unsafe or incorrect endpoint configuration', (url) => {
    expect(() =>
      readFallbackOptions({ ...env, LLM_FALLBACK_URL: url }),
    ).toThrow('LLM_FALLBACK_URL must be an HTTPS');
  });

  it('rejects an invalid timeout', () => {
    expect(() =>
      readFallbackOptions({ ...env, LLM_FALLBACK_TIMEOUT_MS: '0' }),
    ).toThrow('LLM_FALLBACK_TIMEOUT_MS');
  });
});

describe('OpenAiCompatibleLlmProvider', () => {
  const options = readFallbackOptions(env)!;
  const provider = new OpenAiCompatibleLlmProvider(options);
  afterEach(() => jest.restoreAllMocks());

  it('sends the same messages in strict schema mode and maps numeric usage', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(completion(JSON.stringify(output)));
    await expect(provider.generate(prompt)).resolves.toEqual({
      output,
      usage: { inputTokens: 60, outputTokens: 20, totalTokens: 80 },
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const [input, init] = transport.mock.calls[0];
    const request = new Request(input, init);
    expect(request.url).toBe(options.url);
    expect(request.headers.get('Authorization')).toBe('Bearer fake-key');
    expect(request.redirect).toBe('error');
    const body: unknown = await request.json();
    expect(body).not.toHaveProperty('provider');
    expect(body).toMatchObject({
      model: options.model,
      stream: false,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          strict: true,
          schema: {
            required: ['status', 'answer', 'citations'],
            additionalProperties: false,
            properties: {
              citations: {
                items: {
                  required: ['sourceId', 'excerpt'],
                  additionalProperties: false,
                },
              },
            },
          },
        },
      },
    });
  });

  it('requires structured output and excludes Groq from OpenRouter routing', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(completion(JSON.stringify(output)));
    const router = new OpenAiCompatibleLlmProvider(
      readFallbackOptions({ OPENROUTER_API_KEY: 'fake-router-key' })!,
    );
    await expect(router.generate(prompt)).resolves.toMatchObject({ output });
    const [input, init] = transport.mock.calls[0];
    const request = new Request(input, init);
    expect(request.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(request.headers.get('Authorization')).toBe('Bearer fake-router-key');
    expect(await request.json()).toMatchObject({
      model: 'openai/gpt-oss-20b:free',
      provider: { require_parameters: true, ignore: ['groq'] },
      response_format: { type: 'json_schema', json_schema: { strict: true } },
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    [429, 'unavailable'],
    [504, 'timeout'],
    [401, 'upstream'],
    [503, 'upstream'],
  ])('sanitizes HTTP failure %s without retrying', async (status, kind) => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ error: 'private provider detail' }, { status }),
      );
    await expect(provider.generate(prompt)).rejects.toMatchObject({
      kind,
      message: 'Generation provider failed',
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('bounds the secondary request with a timeout', async () => {
    const transport = jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const abort = () =>
            reject(new DOMException('timeout', 'TimeoutError'));
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort, { once: true });
        }),
    );
    await expect(
      new OpenAiCompatibleLlmProvider({ ...options, timeoutMs: 10 }).generate(
        prompt,
      ),
    ).rejects.toMatchObject({ kind: 'timeout' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['{broken', 'stop'],
    [null, 'stop'],
    [JSON.stringify(output), 'length'],
  ])(
    'leaves unusable output for the existing RAG response validation',
    async (content, finish) => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(completion(content, finish));
      await expect(provider.generate(prompt)).resolves.toMatchObject({
        output: null,
      });
    },
  );
});
