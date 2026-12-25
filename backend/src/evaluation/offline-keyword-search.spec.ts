import {
  InMemoryDocumentRepository,
  OFFLINE_OWNER,
} from '../documents/in-memory-document.repository';
import { OfflineKeywordSearch } from './offline-keyword-search';

describe('OfflineKeywordSearch', () => {
  const createdAt = '2026-01-01T00:00:00.000Z';
  let documents: InMemoryDocumentRepository;
  let keyword: OfflineKeywordSearch;

  function save(id: string, content: string, pageNumber?: number) {
    return documents.save(
      { id, title: `Contract ${id}`, content, createdAt },
      [
        {
          chunkId: `chunk-${id}`,
          documentId: id,
          text: content,
          chunkIndex: 0,
          createdAt,
          pageNumber,
        },
      ],
      OFFLINE_OWNER,
    );
  }

  beforeEach(() => {
    documents = new InMemoryDocumentRepository();
    keyword = new OfflineKeywordSearch(documents);
  });

  it('matches whole normalized identifiers without prefix or fuzzy matches', async () => {
    await save('a', 'Credits apply under SLA-17 and section 12.4.', 3);
    await save('b', 'Credits apply under SLA-170 and section 12.41.');

    const matches = await keyword.search(
      'sla-17 12.4',
      10,
      undefined,
      OFFLINE_OWNER,
    );

    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      chunkId: 'chunk-a',
      documentId: 'a',
      pageNumber: 3,
      documentTitle: 'Contract a',
    });
    await expect(
      keyword.search('SLA-1', 10, undefined, OFFLINE_OWNER),
    ).resolves.toEqual([]);
  });

  it('filters by document before truncation and picks up subsequently saved chunks', async () => {
    await expect(
      keyword.search('termination', 5, undefined, OFFLINE_OWNER),
    ).resolves.toEqual([]);
    await save('a', 'Termination requires written notice.');
    await save('b', 'Termination notice must be delivered by post.');
    await expect(
      keyword.search('termination', 1, 'b', OFFLINE_OWNER),
    ).resolves.toMatchObject([{ chunkId: 'chunk-b' }]);
    await expect(
      keyword.search('termination', 1, 'unknown', OFFLINE_OWNER),
    ).resolves.toEqual([]);
  });

  it('does not add duplicates when searches overlap', async () => {
    await save('a', 'Liquidated damages accrue daily.');
    const [first, second] = await Promise.all([
      keyword.search('damages', 5, undefined, OFFLINE_OWNER),
      keyword.search('damages', 5, undefined, OFFLINE_OWNER),
    ]);
    expect(first).toEqual(second);
    expect(first).toHaveLength(1);
  });
});
