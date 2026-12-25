export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const strategies = ['keyword', 'semantic', 'hybrid'] as const;
export type Strategy = (typeof strategies)[number];

export interface ContractDocument {
  id: string;
  title: string;
  createdAt: string;
}

export interface IndexStatus {
  documentId: string;
  status: 'pending' | 'indexed' | 'failed';
  totalChunks: number;
  indexedChunks: number;
  error?: string;
}

export interface Citation {
  documentId: string;
  documentTitle: string;
  chunkId: string;
  pageNumber?: number;
  excerpt: string;
}

export type Answer =
  | { status: 'answered'; answer: string; citations: Citation[] }
  | { status: 'insufficient_context'; answer: null; citations: [] };

export interface Question {
  question: string;
  documentId?: string;
  strategy: Strategy;
  rerank: boolean;
}
