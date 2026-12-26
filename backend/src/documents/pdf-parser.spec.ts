import {
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { makePdf } from '../../test/fixtures/pdf';
import { PdfParser } from './pdf-parser';

describe('PdfParser', () => {
  const parser = new PdfParser();

  it('extracts text by physical page number, including the gap for a blank page', async () => {
    await expect(
      parser.parse(makePdf('Payment terms', '', 'Renewal terms')),
    ).resolves.toEqual([
      { pageNumber: 1, text: 'Payment terms' },
      { pageNumber: 2, text: '' },
      { pageNumber: 3, text: 'Renewal terms' },
    ]);
  });

  it('rejects input without a PDF signature', async () => {
    await expect(parser.parse(Buffer.from('plain text'))).rejects.toThrow(
      UnsupportedMediaTypeException,
    );
  });

  it('extracts pages across multiple batches in order', async () => {
    const pages = Array.from(
      { length: 17 },
      (_, index) => `Clause ${index + 1}`,
    );
    await expect(parser.parse(makePdf(...pages))).resolves.toEqual(
      pages.map((text, index) => ({ pageNumber: index + 1, text })),
    );
  });

  it('bounds concurrent extraction and releases slots when workers finish', async () => {
    const file = makePdf('Payment terms');
    const active = Promise.all([parser.parse(file), parser.parse(file)]);
    await expect(parser.parse(file)).rejects.toThrow(
      ServiceUnavailableException,
    );
    await active;
    await expect(parser.parse(file)).resolves.toHaveLength(1);
  });

  it.each([
    ['damaged', Buffer.from('%PDF-1.4\ninvalid')],
    ['empty', makePdf('', '  ')],
  ])('rejects a %s PDF', async (_kind, file) => {
    await expect(parser.parse(file)).rejects.toThrow(
      UnprocessableEntityException,
    );
  });
});
