import { DocumentChunker } from './document-chunker';

describe('DocumentChunker', () => {
  it('splits oversized text with the configured size and overlap', async () => {
    const chunker = new DocumentChunker(6, 2);

    const chunks = await chunker.split([{ text: 'abcdefghijklmno' }]);

    expect(chunks.map(({ text }) => text)).toEqual([
      'abcdef',
      'efghij',
      'ijklmn',
      'mno',
    ]);
  });

  it('prefers paragraph boundaries and preserves the page for each chunk', async () => {
    const chunker = new DocumentChunker(16, 0);

    await expect(
      chunker.split([
        { pageNumber: 1, text: 'Payment due.\n\nRenew yearly.' },
        { pageNumber: 2, text: '' },
        { pageNumber: 3, text: 'Confidential.' },
      ]),
    ).resolves.toEqual([
      { pageNumber: 1, text: 'Payment due.' },
      { pageNumber: 1, text: 'Renew yearly.' },
      { pageNumber: 3, text: 'Confidential.' },
    ]);
  });

  it.each([
    [0, 0],
    [1.5, 0],
    [Number.NaN, 0],
    [100, -1],
    [100, 100],
    [100, 101],
  ])('rejects invalid chunk settings (%s, %s)', (size, overlap) => {
    expect(() => new DocumentChunker(size, overlap)).toThrow(/DOCUMENT_CHUNK/);
  });
});
