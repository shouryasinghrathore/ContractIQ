import type { VectorMatch } from '../indexing/vector.repository';
import type { RagAnswer } from '../rag/rag-answer';
import type { EvaluationCase, Fact, SourceKey } from './dataset';

export function retrievalMetrics(
  ranked: readonly string[],
  relevant: readonly string[],
  k: number,
) {
  const gold = new Set(relevant);
  if (!gold.size) return null;
  const top = ranked.slice(0, k);
  const hits = new Set(top.filter((id) => gold.has(id))).size;
  const first = top.findIndex((id) => gold.has(id));
  return {
    precision: hits / k,
    recall: hits / gold.size,
    reciprocalRank: first < 0 ? 0 : 1 / (first + 1),
  };
}

export function mean(values: readonly number[]): number | null {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
}

export function latency(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    meanMs: mean(sorted),
    p95Ms: sorted[Math.ceil(0.95 * sorted.length) - 1] ?? null,
  };
}

function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(\d+)\s*%/g, '$1 percent')
    .replace(/([^\p{L}\p{N}$]+)/gu, ' ')
    .trim();
}

function contains(text: string, phrase: string): boolean {
  const needle = normalize(phrase);
  return Boolean(needle) && ` ${normalize(text)} `.includes(` ${needle} `);
}

export function generationMetrics(
  item: EvaluationCase,
  response: RagAnswer | undefined,
  evidence: readonly VectorMatch[],
  sourceKeys: ReadonlyMap<string, SourceKey>,
) {
  const expectedAbstention = item.expected === 'insufficient_context';
  const answered = response?.status === 'answered';
  const abstained = response?.status === 'insufficient_context';
  const byId = new Map(evidence.map((chunk) => [chunk.chunkId, chunk]));
  const evidenceSupports = (criterion: Fact) =>
    evidence.some(
      (chunk) =>
        sourceKeys.get(chunk.chunkId) === criterion.source &&
        contains(chunk.text, criterion.supportingQuote),
    );
  const correct = expectedAbstention
    ? abstained
    : answered &&
      item.facts.every((criterion) =>
        criterion.answerPhrases.some((phrase) =>
          contains(response.answer, phrase),
        ),
      ) &&
      !item.forbidden?.some((phrase) => contains(response.answer, phrase));
  const citations = answered ? response.citations : [];
  const valid = citations.filter((citation) => {
    const source = byId.get(citation.chunkId);
    return (
      source &&
      citation.documentId === source.documentId &&
      citation.documentTitle === source.documentTitle &&
      citation.pageNumber === source.pageNumber &&
      citation.excerpt.trim() &&
      source.text.includes(citation.excerpt)
    );
  });
  const supports = (criterion: Fact, citation: (typeof citations)[number]) =>
    sourceKeys.get(citation.chunkId) === criterion.source &&
    contains(citation.excerpt, criterion.supportingQuote);
  return {
    correct,
    correctAbstention: expectedAbstention ? abstained : null,
    faithfulness: answered
      ? correct && item.facts.every(evidenceSupports)
      : null,
    citationValidity: citations.length ? valid.length / citations.length : null,
    citationSupport: citations.length
      ? valid.filter((citation) =>
          item.facts.some((criterion) => supports(criterion, citation)),
        ).length / citations.length
      : null,
    citedFactCoverage:
      answered && item.facts.length
        ? item.facts.filter((criterion) =>
            valid.some((citation) => supports(criterion, citation)),
          ).length / item.facts.length
        : null,
  };
}
