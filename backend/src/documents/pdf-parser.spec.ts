import {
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

  it.each([
    ['damaged', Buffer.from('%PDF-1.4\ninvalid')],
    ['empty', makePdf('', '  ')],
  ])('rejects a %s PDF', async (_kind, file) => {
    await expect(parser.parse(file)).rejects.toThrow(
      UnprocessableEntityException,
    );
  });
});
