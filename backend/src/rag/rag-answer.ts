import { z } from 'zod';

export const generatedAnswerSchema = z.strictObject({
  status: z.enum(['answered', 'insufficient_context']),
  answer: z.string().nullable(),
  citations: z.array(
    z.strictObject({
      sourceId: z.string(),
      excerpt: z.string(),
    }),
  ),
});

export interface VerifiedCitation {
  readonly documentId: string;
  readonly documentTitle: string;
  readonly chunkId: string;
  readonly pageNumber?: number;
  readonly excerpt: string;
}

export type RagAnswer =
  | { status: 'answered'; answer: string; citations: VerifiedCitation[] }
  | { status: 'insufficient_context'; answer: null; citations: [] };

function foldTypography(text: string): string {
  return text
    .replace(/[\u2010\u2011]/gu, '-')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u201c\u201d]/gu, '"');
}

export function verifiedExcerpt(
  sourceText: string,
  proposedExcerpt: string,
): string | undefined {
  const excerpt = proposedExcerpt.trim();
  if (!excerpt) return undefined;
  if (sourceText.includes(excerpt)) return excerpt;

  // Match the same wording across PDF line wraps and equivalent punctuation.
  const pattern = foldTypography(excerpt)
    .split(/\s+/u)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  const match = new RegExp(pattern, 'u').exec(foldTypography(sourceText));
  if (!match) return undefined;

  // Each typography substitution preserves string offsets.
  return sourceText.slice(match.index, match.index + match[0].length);
}
