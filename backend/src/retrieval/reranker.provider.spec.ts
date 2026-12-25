import { LexicalReranker } from './reranker.provider';

describe('LexicalReranker', () => {
  it('promotes full coverage and adjacent query terms, preserving original order on ties', async () => {
    const reranker = new LexicalReranker();
    await expect(
      reranker.rerank('written notice', [
        { chunkId: 'partial', text: 'Give notice before departure.' },
        {
          chunkId: 'separate',
          text: 'Written or oral, the notice is required.',
        },
        { chunkId: 'exact-1', text: 'Send written notice by mail.' },
        { chunkId: 'exact-2', text: 'Written notice is due on Monday.' },
      ]),
    ).resolves.toEqual(['exact-1', 'exact-2', 'separate', 'partial']);
  });

  it('preserves ranking when none of the query terms occurs in the candidates', async () => {
    const reranker = new LexicalReranker();
    await expect(
      reranker.rerank('How can I exit early?', [
        { chunkId: 'termination', text: 'Termination for convenience.' },
        { chunkId: 'renewal', text: 'Renewal occurs annually.' },
      ]),
    ).resolves.toEqual(['termination', 'renewal']);
  });
});
