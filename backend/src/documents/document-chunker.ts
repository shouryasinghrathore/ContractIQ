import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import type { DocumentSection } from './document';

export class DocumentChunker {
  private readonly splitter: RecursiveCharacterTextSplitter;

  constructor(chunkSize = 1_000, chunkOverlap = 200) {
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) {
      throw new Error('DOCUMENT_CHUNK_SIZE must be a positive integer');
    }
    if (
      !Number.isSafeInteger(chunkOverlap) ||
      chunkOverlap < 0 ||
      chunkOverlap >= chunkSize
    ) {
      throw new Error(
        'DOCUMENT_CHUNK_OVERLAP must be a non-negative integer smaller than DOCUMENT_CHUNK_SIZE',
      );
    }
    this.splitter = new RecursiveCharacterTextSplitter({
      chunkSize,
      chunkOverlap,
    });
  }

  async split(
    sections: readonly DocumentSection[],
  ): Promise<DocumentSection[]> {
    const chunks: DocumentSection[] = [];
    for (const section of sections) {
      const texts = await this.splitter.splitText(section.text);
      for (const text of texts) {
        chunks.push({ ...section, text });
      }
    }
    return chunks;
  }
}
