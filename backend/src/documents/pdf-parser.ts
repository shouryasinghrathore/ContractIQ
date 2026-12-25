import {
  Injectable,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { InvalidPDFException, PasswordException, PDFParse } from 'pdf-parse';
import type { DocumentSection } from './document';

@Injectable()
export class PdfParser {
  async parse(data: Buffer): Promise<DocumentSection[]> {
    if (data.toString('latin1', 0, 5) !== '%PDF-') {
      throw new UnsupportedMediaTypeException(
        'The uploaded file must be a PDF',
      );
    }

    const parser = new PDFParse({
      data: new Uint8Array(data),
      isEvalSupported: false,
      verbosity: 0,
    });
    try {
      const { pages } = await parser.getText();
      const sections = pages.map(({ num, text }) => ({
        pageNumber: num,
        text: text.trim(),
      }));
      if (!sections.some(({ text }) => text.length > 0)) {
        throw new UnprocessableEntityException(
          'The PDF contains no extractable text',
        );
      }
      return sections;
    } catch (error) {
      if (
        error instanceof InvalidPDFException ||
        error instanceof PasswordException
      ) {
        throw new UnprocessableEntityException(
          'The PDF is invalid or password-protected',
          {
            cause: error,
          },
        );
      }
      throw error;
    } finally {
      await parser.destroy();
    }
  }
}
