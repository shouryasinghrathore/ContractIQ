const stopWords = new Set([
  'a',
  'an',
  'and',
  'are',
  'does',
  'for',
  'how',
  'in',
  'is',
  'of',
  'on',
  'or',
  'the',
  'to',
  'what',
  'when',
  'where',
  'which',
  'who',
  'with',
]);

export function keywordTokens(text: string): string[] {
  // Keep complete identifiers such as SLA-17 and clause numbers such as 12.4.
  const terms = text
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{N}\p{M}]+(?:[._/-][\p{L}\p{N}\p{M}]+)*/gu);
  return terms?.filter((term) => !stopWords.has(term)) ?? [];
}
