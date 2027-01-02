import type { EvaluationCase } from './dataset';
import {
  latency,
  mean,
  type generationMetrics,
  type retrievalMetrics,
} from './metrics';
import type { GenerationResult } from '../rag/llm.provider';
import type { RagAnswer } from '../rag/rag-answer';

import { RETRIEVAL_STRATEGIES } from '../retrieval/ranking-config';

export const strategyNames = RETRIEVAL_STRATEGIES;
type EvaluationStrategy = (typeof strategyNames)[number];

export interface CaseResult {
  id: string;
  category: EvaluationCase['category'];
  strategy: EvaluationStrategy;
  relevantSources: readonly string[];
  retrievedSources: readonly string[];
  contextSources: readonly string[];
  retrieval: ReturnType<typeof retrievalMetrics>;
  generation: ReturnType<typeof generationMetrics> | null;
  retrievalMs: number;
  queryEmbeddingMs: number | null;
  generationMs: number | null;
  usage?: GenerationResult['usage'];
  answer?: RagAnswer;
  error?: 'retrieval' | 'generation';
  queryEmbeddingFailed: boolean;
  judge?: {
    correct: boolean;
    faithful: boolean;
    citationsSupportAnswer: boolean;
  };
  judgeFailed?: boolean;
}

export function summarize(rows: readonly CaseResult[]) {
  const average = (values: (number | boolean | null | undefined)[]) =>
    mean(values.flatMap((value) => (value == null ? [] : [Number(value)])));
  return {
    cases: rows.length,
    errors: rows.filter(({ error }) => error !== undefined).length,
    retrievalFailures: rows.filter(({ error }) => error === 'retrieval').length,
    generationFailures: rows.filter(({ error }) => error === 'generation')
      .length,
    embeddingFailures: rows.filter(
      ({ queryEmbeddingFailed }) => queryEmbeddingFailed,
    ).length,
    retrievalCases: rows.filter(({ retrieval }) => retrieval !== null).length,
    precision: average(rows.map(({ retrieval }) => retrieval?.precision)),
    recall: average(rows.map(({ retrieval }) => retrieval?.recall)),
    mrr: average(rows.map(({ retrieval }) => retrieval?.reciprocalRank)),
    correctness: average(rows.map(({ generation }) => generation?.correct)),
    faithfulness: average(
      rows.map(({ generation }) => generation?.faithfulness),
    ),
    answeredCases: rows.filter(({ answer }) => answer?.status === 'answered')
      .length,
    citationValidity: average(
      rows.map(({ generation }) => generation?.citationValidity),
    ),
    citationSupport: average(
      rows.map(({ generation }) => generation?.citationSupport),
    ),
    citedFactCoverage: average(
      rows.map(({ generation }) => generation?.citedFactCoverage),
    ),
    correctAbstention: average(
      rows.map(({ generation }) => generation?.correctAbstention),
    ),
    abstentionCases: rows.filter(
      ({ generation }) => generation?.correctAbstention != null,
    ).length,
    retrievalLatency: latency(rows.map(({ retrievalMs }) => retrievalMs)),
    generationLatency: latency(
      rows.flatMap(({ generationMs }) =>
        generationMs === null ? [] : [generationMs],
      ),
    ),
    tokenUsage: {
      callsWithUsage: rows.filter(({ usage }) => usage !== undefined).length,
      meanInput: average(rows.map(({ usage }) => usage?.inputTokens)),
      meanOutput: average(rows.map(({ usage }) => usage?.outputTokens)),
      total: rows.reduce<number | null>(
        (sum, { usage }) => (usage ? (sum ?? 0) + usage.totalTokens : sum),
        null,
      ),
    },
    judge: {
      graded: rows.filter(({ judge }) => judge !== undefined).length,
      failures: rows.filter(({ judgeFailed }) => judgeFailed).length,
      correctness: average(rows.map(({ judge }) => judge?.correct)),
      faithfulness: average(rows.map(({ judge }) => judge?.faithful)),
      citationSupport: average(
        rows.map(({ judge }) => judge?.citationsSupportAnswer),
      ),
    },
  };
}

type Summaries = {
  strategy: EvaluationStrategy;
  metrics: ReturnType<typeof summarize>;
}[];

export function bestRetrieval(summaries: Summaries): EvaluationStrategy[] {
  if (
    summaries.some(
      ({ metrics }) => metrics.retrievalFailures || metrics.embeddingFailures,
    )
  )
    return [];
  const ranked = summaries
    .filter(({ metrics }) => metrics.recall !== null && metrics.mrr !== null)
    .sort(
      (a, b) =>
        b.metrics.recall! - a.metrics.recall! ||
        b.metrics.mrr! - a.metrics.mrr!,
    );
  return ranked
    .filter(
      ({ metrics }) =>
        metrics.recall === ranked[0]?.metrics.recall &&
        metrics.mrr === ranked[0]?.metrics.mrr,
    )
    .map(({ strategy }) => strategy);
}

export function markdownReport(report: {
  mode: 'mock' | 'live';
  k: number;
  cases: number;
  offset: number;
  judgeEnabled: boolean;
  retrievalOnly?: boolean;
  summaries: Summaries;
  best: EvaluationStrategy[];
}): string {
  const { mode, k, cases, offset, judgeEnabled, summaries, best } = report;
  const format = (value: number | null) =>
    value === null ? '—' : value.toFixed(3);
  if (report.retrievalOnly) {
    return [
      `# ContractIQ ${mode} retrieval evaluation`,
      '',
      `${cases} synthetic questions per strategy, starting at dataset offset ${offset}, with K=${k}. Retrieval metrics use cases with annotated evidence.`,
      '',
      mode === 'live'
        ? 'Gemini embeds the synthetic contract clauses and questions. Semantic retrieval uses isolated exact cosine search, keyword retrieval uses MiniSearch, and hybrid uses reciprocal rank fusion. This benchmark measures retrieval with answer generation disabled.'
        : 'This benchmark uses hashed word embeddings and disables answer generation.',
      '',
      `| Strategy | Scored cases | Precision@${k} | Recall@${k} | MRR@${k} | Retrieval p95 ms | Retrieval errors | Embedding failures |`,
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ...summaries.map(
        ({ strategy, metrics: m }) =>
          `| ${strategy} | ${m.retrievalCases} | ${format(m.precision)} | ${format(m.recall)} | ${format(m.mrr)} | ${format(m.retrievalLatency.p95Ms)} | ${m.retrievalFailures} | ${m.embeddingFailures} |`,
      ),
      '',
      best.length
        ? `**${best.join(', ')}** ranked first by recall, with MRR as the tiebreaker.`
        : 'The run could not establish a winner because relevance scores were unavailable or retrieval failed.',
      '',
    ].join('\n');
  }
  const rows = summaries.map(
    ({ strategy, metrics: m }) =>
      `| ${strategy} | ${format(m.precision)} | ${format(m.recall)} | ${format(m.mrr)} | ${format(m.retrievalLatency.p95Ms)} | ${format(m.correctness)} | ${format(m.faithfulness)} | ${format(m.citationValidity)} | ${format(m.citationSupport)} | ${format(m.citedFactCoverage)} | ${format(m.correctAbstention)} | ${format(m.generationLatency.p95Ms)} | ${m.tokenUsage.total ?? '—'} | ${m.errors} | ${m.embeddingFailures} |`,
  );
  return [
    `# ContractIQ ${mode === 'mock' ? 'mock evaluation' : 'live-model evaluation'}`,
    '',
    mode === 'mock'
      ? '**Mock-only.** Hashed word vectors and a deterministic extractive stub replace Gemini and Groq. Scores verify the harness and describe these stubs.'
      : '**Live Gemini and Groq.** Both modes use isolated in-memory exact cosine search. Pinecone is outside this benchmark.',
    '',
    `${cases} synthetic cases per strategy, starting at dataset offset ${offset}, with K=${k}. Judge ${judgeEnabled ? 'enabled' : 'disabled'}.`,
    '',
    `| Strategy | Precision@${k} | Recall@${k} | MRR@${k} | Retrieval p95 ms | Correct | Faithful | Valid citations | Supported citations | Cited facts | Correct abstention | Generation p95 ms | Tokens | Errors | Embedding failures |`,
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    best.length
      ? `Highest measured recall, using MRR to break ties: **${best.join(', ')}** for this run.`
      : 'A best strategy could not be determined because relevance scores were unavailable or retrieval failed.',
    '',
    'Retrieval metrics use cases with annotated relevant clauses. Faithfulness and citation metrics use answered cases with applicable labels. Blank metrics are unavailable. Generation failures count as incorrect and are reported separately. Timings exclude deliberate quota pacing.',
    mode === 'mock'
      ? 'Mock timings are local execution measurements and cannot predict production latency or quality.'
      : 'Each question embedding is shared across strategies and its measured cost is included for semantic and hybrid retrieval.',
    ...(judgeEnabled
      ? [
          '',
          '### Optional Groq judge',
          '',
          '| Strategy | Graded | Failed | Correct | Faithful | Citations support answer |',
          '| --- | --- | --- | --- | --- | --- |',
          ...summaries.map(
            ({ strategy, metrics: { judge } }) =>
              `| ${strategy} | ${judge.graded} | ${judge.failures} | ${format(judge.correctness)} | ${format(judge.faithfulness)} | ${format(judge.citationSupport)} |`,
          ),
          '',
          'Judge labels are subjective and separate from the deterministic metrics. Shared model biases, prompt injection and grading inconsistency can affect them.',
        ]
      : []),
    '',
  ].join('\n');
}
