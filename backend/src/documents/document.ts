export interface DocumentSummary {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
}

export interface Document extends DocumentSummary {
  readonly content: string;
}

export interface DocumentSection {
  readonly text: string;
  readonly pageNumber?: number;
}

export interface DocumentChunk extends DocumentSection {
  readonly chunkId: string;
  readonly documentId: string;
  readonly chunkIndex: number;
  readonly createdAt: string;
}
