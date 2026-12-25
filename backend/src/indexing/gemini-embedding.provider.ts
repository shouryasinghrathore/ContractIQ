import {
  ApiError,
  GoogleGenAI,
  type EmbedContentConfig,
  type Models,
} from '@google/genai';
import {
  EmbeddingRateLimitError,
  InvalidEmbeddingError,
  type EmbeddingProvider,
} from './embedding.provider';
import type { IndexingOptions } from './indexing-config';

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly models: Pick<Models, 'embedContent'>,
    private readonly options: IndexingOptions,
  ) {}

  static connect(
    apiKey: string,
    options: IndexingOptions,
    attempts = 3,
  ): GeminiEmbeddingProvider {
    const client = new GoogleGenAI({
      apiKey,
      vertexai: false,
      apiVersion: 'v1beta',
      httpOptions: {
        timeout: options.timeoutMs,
        retryOptions: {
          attempts,
          initialDelay: 0.5,
          maxDelay: 2,
          expBase: 2,
          jitter: 1,
          httpStatusCodes: [408, 429, 500, 502, 503, 504, 529],
        },
      },
    });
    return new GeminiEmbeddingProvider(client.models, options);
  }

  async embedDocuments(texts: string[], title: string): Promise<number[][]> {
    if (!texts.length) {
      return [];
    }

    if (this.options.model === 'gemini-embedding-001') {
      return this.embed(texts, { taskType: 'RETRIEVAL_DOCUMENT', title });
    }
    return this.embed(texts.map((text) => `title: ${title} | text: ${text}`));
  }

  async embedQuery(query: string): Promise<number[]> {
    const [vector] =
      this.options.model === 'gemini-embedding-001'
        ? await this.embed([query], { taskType: 'RETRIEVAL_QUERY' })
        : await this.embed([`task: search result | query: ${query}`]);
    return vector;
  }

  private async embed(
    texts: string[],
    config: Pick<EmbedContentConfig, 'taskType' | 'title'> = {},
  ): Promise<number[][]> {
    try {
      const response = await this.models.embedContent({
        model: this.options.model,
        contents: texts.map((text) => ({
          role: 'user',
          parts: [{ text }],
        })),
        config: {
          outputDimensionality: this.options.dimensions,
          ...config,
        },
      });
      const embeddings = response?.embeddings;
      if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
        throw new InvalidEmbeddingError();
      }
      return embeddings.map((embedding) => {
        const vector = embedding?.values;
        if (
          !Array.isArray(vector) ||
          vector.length !== this.options.dimensions ||
          !vector.every(Number.isFinite)
        ) {
          throw new InvalidEmbeddingError();
        }
        const norm = Math.hypot(...vector);
        if (!norm || !Number.isFinite(norm)) {
          throw new InvalidEmbeddingError();
        }
        // Keep shortened Embedding 001 vectors at unit length.
        return this.options.model === 'gemini-embedding-001' &&
          this.options.dimensions < 3072
          ? vector.map((value) => value / norm)
          : vector;
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        throw new EmbeddingRateLimitError();
      }
      throw error;
    }
  }
}
