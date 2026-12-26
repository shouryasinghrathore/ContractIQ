const { parentPort, workerData } = require('node:worker_threads');
const { PasswordException, PDFParse } = require('pdf-parse');

async function extract({ data, maxPages, maxTextLength }) {
  const parser = new PDFParse({
    data,
    isEvalSupported: false,
    stopAtErrors: true,
    verbosity: 0,
  });
  try {
    // Keep the intermediate extraction bounded and check the total on the first batch.
    const batchSize = 8;
    let batch = await parser.getText({
      first: batchSize,
      parseHyperlinks: false,
    });
    if (batch.total > maxPages) return { error: 'pages' };

    const sections = [];
    let textLength = 0;
    let hasText = false;
    for (let last = batchSize; ; last += batchSize) {
      for (const { num, text } of batch.pages) {
        textLength += text.length;
        if (textLength > maxTextLength) return { error: 'text' };
        if (!hasText) hasText = /[\p{L}\p{N}]/u.test(text);
        sections.push({ pageNumber: num, text: text.trim() });
      }
      if (last >= batch.total) break;
      batch = await parser.getText({
        first: last + 1,
        last: last + batchSize,
        parseHyperlinks: false,
      });
    }
    return hasText ? { sections } : { error: 'blank' };
  } catch (error) {
    return {
      error: error instanceof PasswordException ? 'password' : 'invalid',
    };
  } finally {
    await parser.destroy();
  }
}

extract(workerData).then(
  (result) => parentPort.postMessage(result),
  () => parentPort.postMessage({ error: 'invalid' }),
);
