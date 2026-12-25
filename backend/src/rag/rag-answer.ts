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
