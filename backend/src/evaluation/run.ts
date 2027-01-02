import { Logger } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  InMemoryDocumentRepository,
  OFFLINE_OWNER,
} from '../documents/in-memory-document.repository';
import type { DocumentChunk } from '../documents/document';
import { GeminiEmbeddingProvider } from '../indexing/gemini-embedding.provider';
import { readIndexingOptions, requiredEnv } from '../indexing/indexing-config';
import type { VectorMatch } from '../indexing/vector.repository';
import { GroqLlmProvider } from '../rag/groq-llm.provider';
import type { GenerationResult } from '../rag/llm.provider';
import type { RagAnswer } from '../rag/rag-answer';
import { readRagOptions } from '../rag/rag-config';
import { buildRagContext } from '../rag/rag-context';
import { RagService } from '../rag/rag.service';
import { OfflineKeywordSearch } from './offline-keyword-search';
import { readRankingOptions } from '../retrieval/ranking-config';
import { RetrievalService } from '../retrieval/retrieval.service';
import { SemanticSearchService } from '../retrieval/semantic-search.service';
import {
  contracts,
  evaluationCases,
  type DocumentKey,
  type SourceKey,
} from './dataset';
import { generationMetrics, retrievalMetrics } from './metrics';
import {
  createJudge,
  IsolatedVectorRepository,
  mockEmbeddings,
  mockGenerator,
  ProviderBudget,
} from './providers';
import {
  bestRetrieval,
  markdownReport,
  strategyNames,
  summarize,
  type CaseResult,
} from './report';

function configuration() {
  const { values } = parseArgs({
    options: {
      live: { type: 'boolean' },
      judge: { type: 'boolean' },
      'retrieval-only': { type: 'boolean' },
      limit: { type: 'string' },
      offset: { type: 'string' },
      'top-k': { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (values.judge && !values.live) throw new Error('--judge requires --live');
  const retrievalOnly = Boolean(values['retrieval-only']);
  if (retrievalOnly && values.judge)
    throw new Error('--judge cannot be used with --retrieval-only');
  const maxCases =
    values.live && !retrievalOnly
      ? values.judge
        ? 8
        : 16
      : evaluationCases.length;
  const offset = Number(values.offset ?? 0);
  const count = Number(
    values.limit ??
      (values.live && !retrievalOnly ? 8 : evaluationCases.length - offset),
  );
  const k = Number(values['top-k'] ?? 5);
  if (
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset >= evaluationCases.length ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > maxCases ||
    offset + count > evaluationCases.length ||
    !Number.isInteger(k) ||
    k < 1 ||
    k > 10
  ) {
    throw new Error(
      'Invalid offset, limit or top-k. Use top-k 1–10 and a cohort within the dataset and live limits.',
    );
  }
  return {
    mode: values.live ? ('live' as const) : ('mock' as const),
    judgeEnabled: Boolean(values.judge),
    retrievalOnly,
    cases: evaluationCases.slice(offset, offset + count),
    offset,
    k,
    output: values.out ?? 'evaluation-reports',
  };
}

async function run() {
  Logger.overrideLogger(false);
  const config = configuration();
  const live = config.mode === 'live';
  const embeddingOptions = readIndexingOptions(live ? process.env : {});
  const ragOptions = readRagOptions({
    GROQ_MODEL: live ? process.env.GROQ_MODEL : undefined,
    GROQ_TIMEOUT_MS: live ? process.env.GROQ_TIMEOUT_MS : undefined,
    RAG_CONTEXT_TOKEN_BUDGET: '1500',
  });
  const geminiKey = live
    ? requiredEnv(process.env, 'GEMINI_API_KEY')
    : undefined;
  const groqKey =
    live && !config.retrievalOnly
      ? requiredEnv(process.env, 'GROQ_API_KEY')
      : undefined;
  const embeddings = geminiKey
    ? GeminiEmbeddingProvider.connect(geminiKey, embeddingOptions, 1)
    : mockEmbeddings;
  const generator = groqKey
    ? new GroqLlmProvider(groqKey, ragOptions, 1)
    : mockGenerator;
  const judge =
    config.judgeEnabled && groqKey
      ? createJudge(groqKey, ragOptions)
      : undefined;
  const geminiBudget = new ProviderBudget(
    live
      ? config.retrievalOnly
        ? contracts.length + config.cases.length
        : 32
      : Infinity,
    live ? 2_000 : 0,
  );
  // At most two starts per minute. The prompt and output caps also limit token throughput.
  const groqBudget = new ProviderBudget(
    live ? 64 : Infinity,
    live ? 31_000 : 0,
  );
  const documents = new InMemoryDocumentRepository();
  const vectors = new IsolatedVectorRepository();
  const documentIds = new Map<DocumentKey, string>();
  const sourceKeys = new Map<string, SourceKey>();
  const createdAt = '2026-01-01T00:00:00.000Z';
  const comparisonCount = config.cases.length * strategyNames.length;
  console.log(
    `Starting ${config.mode} evaluation with ${comparisonCount} comparisons.`,
  );
  if (live && !config.retrievalOnly)
    console.log('Groq request starts are spaced at least 31 seconds apart.');
  let chunkOrdinal = 0;
  for (const [index, contract] of contracts.entries()) {
    console.log(
      `Embedding synthetic contract ${index + 1}/${contracts.length}.`,
    );
    const id = syntheticId('1', index + 1);
    documentIds.set(contract.key, id);
    const clauses: readonly (readonly [SourceKey, string])[] = contract.clauses;
    const chunks: DocumentChunk[] = clauses.map(
      ([source, text], chunkIndex) => {
        const chunkId = syntheticId('2', ++chunkOrdinal);
        sourceKeys.set(chunkId, source);
        return {
          chunkId,
          documentId: id,
          text,
          chunkIndex,
          pageNumber: chunkIndex + 1,
          createdAt,
        };
      },
    );
    await documents.save(
      {
        id,
        title: contract.title,
        content: chunks.map(({ text }) => text).join('\n\n'),
        createdAt,
      },
      chunks,
      OFFLINE_OWNER,
    );
    const embedded = await geminiBudget.run(() =>
      embeddings.embedDocuments(
        chunks.map(({ text }) => text),
        contract.title,
      ),
    );
    await vectors.upsert(
      chunks.map((chunk, position) => ({
        ...chunk,
        documentTitle: contract.title,
        embedding: embedded[position],
      })),
    );
  }

  const rows: CaseResult[] = [];
  const keyword = new OfflineKeywordSearch(documents);
  await keyword.warmup();
  const ranking = readRankingOptions({});
  const embedCache = new Map<
    string,
    { vector?: number[]; duration: number | null }
  >();
  for (const item of config.cases) {
    let embedded = embedCache.get(item.question);
    if (!embedded) {
      embedded = { duration: null };
      const sample = embedded;
      try {
        sample.vector = await geminiBudget.run(async () => {
          const started = performance.now();
          try {
            return await embeddings.embedQuery(item.question);
          } finally {
            sample.duration = performance.now() - started;
          }
        });
      } catch {
        /* A missing vector is reported for every affected strategy. */
      }
      embedCache.set(item.question, embedded);
    }
    const queryVector = embedded.vector;
    const semantic = new SemanticSearchService(
      {
        embedQuery: () =>
          queryVector
            ? Promise.resolve(queryVector)
            : Promise.reject(
                new Error('Evaluation query embedding unavailable'),
              ),
      },
      vectors,
    );
    const retrieval = new RetrievalService(
      semantic,
      keyword,
      { topK: config.k },
      ranking,
      documents,
    );
    const documentId = item.document && documentIds.get(item.document);
    const gold = [...new Set(item.facts.map(({ source }) => source))];
    for (const strategy of strategyNames) {
      console.log(
        `Evaluating comparison ${rows.length + 1}/${comparisonCount} for ${item.id} (${strategy}).`,
      );
      const input = {
        question: item.question,
        documentId,
        topK: config.k,
        strategy,
      };
      const started = performance.now();
      let results: VectorMatch[] = [];
      let error: CaseResult['error'];
      try {
        ({ results } = await retrieval.search(
          {
            ...input,
            query: item.question,
          },
          OFFLINE_OWNER,
        ));
      } catch {
        error = 'retrieval';
      }
      const queryEmbeddingMs =
        strategy === 'keyword' ? null : embedded.duration;
      const retrievalMs = performance.now() - started + (queryEmbeddingMs ?? 0);
      const { sources } = buildRagContext(
        item.question,
        results,
        ragOptions.contextTokenBudget,
      );
      const context = [...sources.values()];
      let generationMs: number | null = null;
      let usage: GenerationResult['usage'];
      let answer: RagAnswer | undefined;

      if (!error && !config.retrievalOnly) {
        const rag = new RagService(
          { search: () => Promise.resolve({ results }) },
          {
            generate: (prompt) =>
              groqBudget.run(async () => {
                const generationStarted = performance.now();
                try {
                  const result = await generator.generate(prompt);
                  usage = result.usage;
                  return result;
                } finally {
                  generationMs = performance.now() - generationStarted;
                }
              }),
          },
          ragOptions,
        );
        try {
          answer = await rag.ask(input, OFFLINE_OWNER);
        } catch {
          error = 'generation';
        }
      }

      const retrievedSources = results.map(
        ({ chunkId }) => sourceKeys.get(chunkId) ?? chunkId,
      );
      const row: CaseResult = {
        id: item.id,
        category: item.category,
        strategy,
        relevantSources: gold,
        retrievedSources,
        contextSources: context.map(
          ({ chunkId }) => sourceKeys.get(chunkId) ?? chunkId,
        ),
        retrieval: retrievalMetrics(retrievedSources, gold, config.k),
        generation: config.retrievalOnly
          ? null
          : generationMetrics(item, answer, context, sourceKeys),
        retrievalMs,
        queryEmbeddingMs,
        generationMs,
        usage,
        answer,
        error,
        queryEmbeddingFailed: strategy !== 'keyword' && !queryVector,
      };
      if (judge && answer) {
        const evaluated = answer;
        try {
          row.judge = await groqBudget.run(() =>
            judge(item, evaluated, context),
          );
        } catch {
          row.judgeFailed = true;
        }
      }
      rows.push(row);
    }
  }

  const summaries = strategyNames.map((strategy) => ({
    strategy,
    metrics: summarize(rows.filter((row) => row.strategy === strategy)),
  }));
  const report = {
    schemaVersion: 2,
    dataset: 'synthetic-contracts-v1',
    mode: config.mode,
    k: config.k,
    cases: config.cases.length,
    offset: config.offset,
    judgeEnabled: config.judgeEnabled,
    ...(config.retrievalOnly ? { retrievalOnly: true } : {}),
    settings: {
      ...ranking,
      contextTokenBudget: ragOptions.contextTokenBudget,
      vectorStore: 'isolated_exact_cosine',
      embeddings: live ? embeddingOptions.model : 'mock_hashed_words',
      dimensions: live ? embeddingOptions.dimensions : 256,
      generation: config.retrievalOnly
        ? null
        : live
          ? ragOptions.model
          : 'mock_extractive',
    },
    calls: {
      embeddings: geminiBudget.calls,
      generationAndJudge: groqBudget.calls,
    },
    best: bestRetrieval(summaries),
    questions: config.cases,
    summaries,
    rows,
  };
  await mkdir(config.output, { recursive: true });
  const base = resolve(
    config.output,
    `rag-${config.mode}${config.retrievalOnly ? '-retrieval' : ''}-v2`,
  );
  await writeFile(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(`${base}.md`, markdownReport(report));
  console.log(`Wrote ${config.mode} reports to ${base}.json and ${base}.md`);
}

function syntheticId(kind: string, ordinal: number): string {
  return `0000000${kind}-0000-4000-8000-${String(ordinal).padStart(12, '0')}`;
}

void run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  if (
    /^(?:[A-Z_]+ is required|--judge requires --live|--judge cannot be used with --retrieval-only|Invalid offset, limit or top-k\.)/.test(
      message,
    )
  ) {
    console.error(message);
  } else {
    console.error(
      'Evaluation failed. Check the selected options, provider access and output directory.',
    );
  }
  process.exitCode = 1;
});
