import { GroqLlmProvider } from './groq-llm.provider';
import { readRagOptions } from './rag-config';

describe('GroqLlmProvider', () => {
  const options = readRagOptions({});
  const prompt = { system: 'Use only evidence.', user: 'Synthetic question' };
  const output = {
    status: 'answered',
    answer: 'Thirty days.',
    citations: [{ sourceId: 'S1', excerpt: 'Payment is due within 30 days.' }],
  };

  const completion = (content: string) =>
    Response.json({
      id: 'completion-1',
      object: 'chat.completion',
      model: options.model,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content },
        },
      ],
      usage: { prompt_tokens: 60, completion_tokens: 20, total_tokens: 80 },
    });

  beforeEach(() => jest.replaceProperty(process, 'env', { ...process.env }));
  afterEach(() => jest.restoreAllMocks());

  it('uses the official strict JSON schema mode and maps token usage', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(completion(JSON.stringify(output)));
    const provider = new GroqLlmProvider('fake-groq-key', options);

    await expect(provider.generate(prompt)).resolves.toEqual({
      output,
      usage: { inputTokens: 60, outputTokens: 20, totalTokens: 80 },
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const [input, init] = transport.mock.calls[0];
    const sent = new Request(input, init);
    const body: unknown = await sent.json();
    expect(sent.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(body).toMatchObject({
      model: 'openai/gpt-oss-20b',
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

  it('retries a transient Groq response and keeps the same prompt', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ error: { message: 'Busy' } }, { status: 503 }),
      )
      .mockResolvedValueOnce(completion(JSON.stringify(output)));
    const provider = new GroqLlmProvider('fake-groq-key', options);

    await expect(provider.generate(prompt)).resolves.toMatchObject({ output });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls[0][1]?.body).toBe(
      transport.mock.calls[1][1]?.body,
    );
  });

  it('bounds request timeouts and retries at three attempts', async () => {
    const transport = jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const abort = () =>
            reject(new DOMException('Timed out', 'TimeoutError'));
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort, { once: true });
        }),
    );
    const provider = new GroqLlmProvider('fake-groq-key', {
      ...options,
      timeoutMs: 15,
    });

    await expect(provider.generate(prompt)).rejects.toMatchObject({
      kind: 'timeout',
      fallbackEligible: true,
    });
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it('marks exhausted upstream server failures as fallback eligible', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ error: { message: 'Busy' } }, { status: 503 }),
      );
    const provider = new GroqLlmProvider('fake-groq-key', options, 1);
    await expect(provider.generate(prompt)).rejects.toMatchObject({
      kind: 'upstream',
      fallbackEligible: true,
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('does not retry authentication failures or malformed completions', async () => {
    const transport = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ error: { message: 'Unauthorized' } }, { status: 401 }),
      )
      .mockResolvedValueOnce(completion('{invalid json'));
    const provider = new GroqLlmProvider('fake-groq-key', options);

    await expect(provider.generate(prompt)).rejects.toMatchObject({
      kind: 'upstream',
      fallbackEligible: false,
    });
    expect(transport).toHaveBeenCalledTimes(1);
    await expect(provider.generate(prompt)).resolves.toMatchObject({
      output: null,
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
