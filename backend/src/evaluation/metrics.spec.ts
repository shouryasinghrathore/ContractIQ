import type { VectorMatch } from '../indexing/vector.repository';
import type { RagAnswer } from '../rag/rag-answer';
import { contracts, evaluationCases, type SourceKey } from './dataset';
import { generationMetrics, latency, mean, retrievalMetrics } from './metrics';
import { bestRetrieval, summarize, type CaseResult } from './report';

describe('retrieval metrics', () => {
  it('uses K for precision, unique gold IDs for recall, and the first relevant rank for RR', () => {
    expect(
      retrievalMetrics(['miss', 'A', 'A', 'B'], ['A', 'B', 'B', 'C'], 4),
    ).toEqual({
      precision: 0.5,
      recall: 2 / 3,
      reciprocalRank: 0.5,
    });
    expect(retrievalMetrics(['A'], ['A'], 5)).toEqual({
      precision: 0.2,
      recall: 1,
      reciprocalRank: 1,
    });
  });

  it('gives zero on misses and excludes cases without relevant evidence', () => {
    expect(retrievalMetrics(['miss', 'A'], ['A'], 1)).toEqual({
      precision: 0,
      recall: 0,
      reciprocalRank: 0,
    });
    expect(retrievalMetrics([], [], 5)).toBeNull();
  });

  it('computes the mean and nearest-rank p95, distinguishing empty samples and zero', () => {
    expect(mean([0, 2, 4])).toBe(2);
    expect(mean([])).toBeNull();
    expect(
      latency(Array.from({ length: 20 }, (_, index) => 20 - index)),
    ).toEqual({
      samples: 20,
      meanMs: 10.5,
      p95Ms: 19,
    });
    expect(latency([])).toEqual({ samples: 0, meanMs: null, p95Ms: null });
  });
});

describe('generation metrics', () => {
  const item = evaluationCases.find(({ id }) => id === 'multi-01')!;
  const base = {
    documentId: 'doc',
    documentTitle: 'Agreement',
    chunkIndex: 0,
    score: 0.9,
  };
  const first: VectorMatch = {
    ...base,
    chunkId: 'one',
    pageNumber: 1,
    text: 'Earn a 10% service credit.',
  };
  const second: VectorMatch = {
    ...base,
    chunkId: 'two',
    pageNumber: 2,
    text: 'Claim within 15 calendar days.',
  };
  const sources = new Map<string, SourceKey>([
    ['one', 'SLA-17'],
    ['two', 'H-8.1'],
  ]);
  const response: RagAnswer = {
    status: 'answered',
    answer: '10 percent credit, claimed within 15 days.',
    citations: [
      { ...base, chunkId: 'one', pageNumber: 1, excerpt: '10% service credit' },
      { ...base, chunkId: 'two', pageNumber: 2, excerpt: '15 calendar days' },
    ],
  };

  it('scores all facts and verifies cited metadata, excerpts and supporting references', () => {
    expect(generationMetrics(item, response, [first, second], sources)).toEqual(
      {
        correct: true,
        correctAbstention: null,
        faithfulness: true,
        citationValidity: 1,
        citationSupport: 1,
        citedFactCoverage: 1,
      },
    );
    expect(generationMetrics(item, response, [first], sources)).toMatchObject({
      correct: true,
      faithfulness: false,
      citationValidity: 0.5,
      citationSupport: 0.5,
      citedFactCoverage: 0.5,
    });
  });

  it('distinguishes valid excerpts from excerpts that support a required fact', () => {
    const [firstCitation, secondCitation] = response.citations;
    const weak = {
      ...response,
      citations: [
        { ...firstCitation, excerpt: 'Earn a' },
        { ...secondCitation, pageNumber: 9 },
      ],
    };
    expect(
      generationMetrics(item, weak, [first, second], sources),
    ).toMatchObject({
      citationValidity: 0.5,
      citationSupport: 0,
      citedFactCoverage: 0,
    });
    const invented = {
      ...response,
      citations: [{ ...firstCitation, excerpt: '20% service credit' }],
    };
    expect(
      generationMetrics(item, invented, [first], sources).citationValidity,
    ).toBe(0);
  });

  it('requires a real abstention and does not confuse errors or partial answers with success', () => {
    const missing = evaluationCases.find(({ id }) => id === 'missing-01')!;
    const abstention: RagAnswer = {
      status: 'insufficient_context',
      answer: null,
      citations: [],
    };
    expect(generationMetrics(missing, abstention, [], sources)).toMatchObject({
      correct: true,
      correctAbstention: true,
      citationValidity: null,
      faithfulness: null,
    });
    expect(generationMetrics(missing, undefined, [], sources)).toMatchObject({
      correct: false,
      correctAbstention: false,
    });
    expect(
      generationMetrics(
        item,
        { ...response, answer: '10 percent credit.' },
        [first, second],
        sources,
      ).correct,
    ).toBe(false);
    expect(
      generationMetrics(
        { ...item, forbidden: ['15 days'] },
        response,
        [first, second],
        sources,
      ).correct,
    ).toBe(false);
  });
});

describe('dataset and report', () => {
  it('has unique cases covering all eight categories and resolves every cited quote to its source', () => {
    expect(evaluationCases).toHaveLength(32);
    expect(new Set(evaluationCases.map(({ id }) => id)).size).toBe(32);
    expect(new Set(evaluationCases.map(({ category }) => category)).size).toBe(
      8,
    );
    const textByKey = new Map<SourceKey, { text: string; document: string }>();
    for (const contract of contracts) {
      for (const [key, text] of contract.clauses) {
        textByKey.set(key, { text, document: contract.key });
      }
    }
    for (const item of evaluationCases) {
      expect(item.facts.length > 0).toBe(item.expected === 'answered');
      for (const fact of item.facts) {
        const source = textByKey.get(fact.source);
        expect(source?.text).toContain(fact.supportingQuote);
        if (item.document) {
          expect(source?.document).toBe(item.document);
        }
      }
      for (const key of item.distractors ?? [])
        expect(textByKey.has(key)).toBe(true);
    }
  });

  const row: CaseResult = {
    id: 'case',
    category: 'direct',
    strategy: 'keyword',
    relevantSources: ['A'],
    retrievedSources: ['A'],
    contextSources: ['A'],
    retrieval: retrievalMetrics(['A'], ['A'], 1),
    generation: {
      correct: true,
      correctAbstention: null,
      faithfulness: true,
      citationValidity: 1,
      citationSupport: 1,
      citedFactCoverage: 1,
    },
    retrievalMs: 5,
    generationMs: 10,
    queryEmbeddingMs: null,
    queryEmbeddingFailed: false,
    usage: { inputTokens: 8, outputTokens: 2, totalTokens: 10 },
  };

  it('aggregates MRR, latency, quality and observed tokens without converting nulls to zero', () => {
    expect(
      summarize([
        row,
        { ...row, retrieval: null, generationMs: null, usage: undefined },
      ]),
    ).toMatchObject({
      recall: 1,
      mrr: 1,
      retrievalCases: 1,
      correctness: 1,
      correctAbstention: null,
      generationLatency: { samples: 1, meanMs: 10, p95Ms: 10 },
      tokenUsage: { callsWithUsage: 1, meanInput: 8, meanOutput: 2, total: 10 },
    });
    expect(
      summarize([{ ...row, usage: undefined }]).tokenUsage.total,
    ).toBeNull();
  });

  it('selects best recall, breaks ties by MRR and withholds a winner on errors', () => {
    const best = summarize([row]);
    const lowerMrr = { ...best, mrr: 0.5 };
    expect(
      bestRetrieval([
        { strategy: 'keyword', metrics: best },
        { strategy: 'semantic', metrics: lowerMrr },
      ]),
    ).toEqual(['keyword']);
    expect(
      bestRetrieval([
        { strategy: 'keyword', metrics: best },
        { strategy: 'semantic', metrics: best },
      ]),
    ).toEqual(['keyword', 'semantic']);
    expect(
      bestRetrieval([
        { strategy: 'keyword', metrics: { ...best, retrievalFailures: 1 } },
      ]),
    ).toEqual([]);
  });
});
