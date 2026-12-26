import {
  Injectable,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { DocumentSection } from './document';

export const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 250;
const MAX_PDF_TEXT_LENGTH = 500_000;
const PDF_TIMEOUT_MS = 15_000;
const MAX_PDF_WORKERS = 2;

const extractionErrors = {
  pages: `PDF uploads are limited to ${MAX_PDF_PAGES} pages`,
  text: 'The PDF exceeds the extracted text limit of 500,000 characters',
  blank: 'The PDF contains no readable text. Upload a PDF with selectable text',
  password: 'The PDF is password-protected. Upload an unlocked copy',
  invalid: 'The PDF could not be read. Export a new copy and try again',
  processing: 'The PDF exceeded processing limits. Try a smaller PDF',
};

type ExtractionResult =
  { sections: DocumentSection[] } | { error: keyof typeof extractionErrors };

@Injectable()
export class PdfParser {
  private activeWorkers = 0;

  async parse(data: Buffer): Promise<DocumentSection[]> {
    if (data.length > MAX_PDF_BYTES) {
      throw new PayloadTooLargeException('PDF uploads are limited to 10 MiB');
    }
    if (!data.length) {
      throw new UnprocessableEntityException('The uploaded file is empty');
    }
    if (data.toString('latin1', 0, 5) !== '%PDF-') {
      throw new UnsupportedMediaTypeException(
        'The uploaded file must be a PDF',
      );
    }
    if (this.activeWorkers >= MAX_PDF_WORKERS) {
      throw new ServiceUnavailableException(
        'PDF processing is busy. Wait a moment and try again',
      );
    }

    const worker = new Worker(join(__dirname, 'pdf-extraction.cjs'), {
      workerData: {
        data,
        maxPages: MAX_PDF_PAGES,
        maxTextLength: MAX_PDF_TEXT_LENGTH,
      },
      resourceLimits: { maxOldGenerationSizeMb: 96 },
    });
    this.activeWorkers++;

    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await new Promise<ExtractionResult>((resolve) => {
        worker.once('message', resolve);
        worker.once('messageerror', () => resolve({ error: 'processing' }));
        worker.once('error', () => resolve({ error: 'processing' }));
        worker.once('exit', () => resolve({ error: 'processing' }));
        timer = setTimeout(
          () => resolve({ error: 'processing' }),
          PDF_TIMEOUT_MS,
        );
      });
      if ('sections' in result) return result.sections;

      const message = extractionErrors[result.error];
      if (result.error === 'pages' || result.error === 'text') {
        throw new PayloadTooLargeException(message);
      }
      throw new UnprocessableEntityException(message);
    } finally {
      clearTimeout(timer);
      try {
        await worker.terminate();
      } finally {
        this.activeWorkers--;
      }
    }
  }
}
