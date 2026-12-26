import { integerSetting } from '../config/runtime-config';

export interface FallbackOptions {
  readonly url: string;
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMs: number;
}

/** Configuring all three values is explicit opt-in to another data processor. */
export function readFallbackOptions(
  env: NodeJS.ProcessEnv,
): FallbackOptions | undefined {
  const url = env.LLM_FALLBACK_URL?.trim();
  const apiKey = env.LLM_FALLBACK_API_KEY?.trim();
  const model = env.LLM_FALLBACK_MODEL?.trim();
  if (!url && !apiKey && !model) return undefined;
  if (!url || !apiKey || !model) {
    throw new Error(
      'LLM fallback requires LLM_FALLBACK_URL, LLM_FALLBACK_API_KEY and LLM_FALLBACK_MODEL',
    );
  }

  let endpoint: URL;
  try {
    endpoint = new URL(url);
  } catch {
    throw new Error(
      'LLM_FALLBACK_URL must be an HTTPS chat completions endpoint',
    );
  }
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    !endpoint.pathname.endsWith('/chat/completions')
  ) {
    throw new Error(
      'LLM_FALLBACK_URL must be an HTTPS chat completions endpoint',
    );
  }
  return {
    url: endpoint.href,
    apiKey,
    model,
    timeoutMs: integerSetting(
      'LLM_FALLBACK_TIMEOUT_MS',
      10_000,
      1,
      60_000,
      env,
    ),
  };
}
