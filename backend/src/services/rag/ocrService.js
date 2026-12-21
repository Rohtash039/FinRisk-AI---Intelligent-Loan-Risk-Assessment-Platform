/**
 * Offline Local OCR Service for Scanned & Vector-Outlined PDFs.
 *
 * Uses:
 * - `pdfjs-dist` + `@napi-rs/canvas` to rasterize PDF pages to crisp PNG images.
 * - `tesseract.js` + `@tesseract.js-data/eng` (bundled offline Tesseract 5 LSTM model)
 *   for verbatim OCR extraction with zero external API/CDN calls and zero recitation blocks.
 */

import { createCanvas } from '@napi-rs/canvas';
import engLangData from '@tesseract.js-data/eng';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import {
  looksLikeHeading,
  normalizeWhitespace,
  PdfExtractionError,
  stripRepeatedHeadersFooters,
} from './pdfExtractor.js';

const DEFAULT_RENDER_SCALE = 2.0;

class NodeCanvasFactory {
  create(width, height) {
    const safeW = Math.max(1, Math.ceil(width));
    const safeH = Math.max(1, Math.ceil(height));
    const canvas = createCanvas(safeW, safeH);
    const context = canvas.getContext('2d');
    return { canvas, context };
  }

  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }

  destroy(canvasAndContext) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

const renderPageToPngBuffer = async (pdfPage, { scale = DEFAULT_RENDER_SCALE } = {}) => {
  const viewport = pdfPage.getViewport({ scale });
  const factory = new NodeCanvasFactory();
  const canvasAndContext = factory.create(viewport.width, viewport.height);

  try {
    // Fill white background so transparent vector/outlined PDF glyphs stay sharp for OCR
    canvasAndContext.context.fillStyle = '#FFFFFF';
    canvasAndContext.context.fillRect(0, 0, canvasAndContext.canvas.width, canvasAndContext.canvas.height);

    await pdfPage.render({
      canvasContext: canvasAndContext.context,
      viewport,
      canvasFactory: factory,
    }).promise;

    return canvasAndContext.canvas.toBuffer('image/png');
  } finally {
    factory.destroy(canvasAndContext);
  }
};

/**
 * Extracts text page-by-page from a scanned or vector-outlined PDF using offline Tesseract 5 OCR.
 */
export const extractPdfPagesWithOcr = async (
  buffer,
  {
    maxPages = env.ragMaxOcrPages,
    scale = DEFAULT_RENDER_SCALE,
    onBeforePage = null,
    onProgress = null,
    createWorkerFn = createWorker,
  } = {}
) => {
  let pdfDoc = null;
  let ocrWorker = null;

  try {
    // Copy bytes so pdfjs worker transfer never detaches the caller's Buffer
    const uint8Data = new Uint8Array(buffer);
    const loadingTask = pdfjsLib.getDocument({
      data: uint8Data,
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });

    pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;

    if (!pageCount || pageCount < 1) {
      throw new PdfExtractionError('PDF contains no pages.', {
        code: 'EMPTY_PDF',
        statusCode: 400,
      });
    }

    if (pageCount > maxPages) {
      throw new PdfExtractionError(
        `Scanned/image-only PDF exceeds maximum OCR page limit of ${maxPages} pages (received ${pageCount}).`,
        { code: 'OCR_PAGE_LIMIT_EXCEEDED', isScannedPdf: true, statusCode: 422 }
      );
    }

    ocrWorker = await createWorkerFn('eng', 1, {
      langPath: engLangData.langPath,
      gzip: true,
      cacheMethod: 'none',
      logger: () => {},
    });

    const rawPagesLines = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      if (typeof onBeforePage === 'function') {
        await onBeforePage(pageNumber, pageCount);
      }

      const page = await pdfDoc.getPage(pageNumber);
      let pngBuffer = null;
      try {
        pngBuffer = await renderPageToPngBuffer(page, { scale });
      } finally {
        page.cleanup();
      }

      const result = await ocrWorker.recognize(pngBuffer);
      const text = String(result?.data?.text || '');
      const lines = text
        .split(/\r?\n/)
        .map((line) => line.replace(/\s{2,}/g, ' ').trim())
        .filter(Boolean);
      rawPagesLines.push(lines);

      if (typeof onProgress === 'function') {
        onProgress({ pageNumber, pageCount, chars: text.trim().length });
      }
    }

    const cleanedPagesLines = stripRepeatedHeadersFooters(rawPagesLines);

    let lastHeading = '';
    let totalCharCount = 0;
    const pages = [];

    for (let i = 0; i < cleanedPagesLines.length; i += 1) {
      const lines = cleanedPagesLines[i];
      let pageHeading = lastHeading;

      for (const line of lines.slice(0, 6)) {
        if (looksLikeHeading(line)) {
          pageHeading = line;
          lastHeading = line;
          break;
        }
      }

      const text = normalizeWhitespace(lines.join('\n'));
      totalCharCount += text.length;

      pages.push({
        pageNumber: i + 1,
        text,
        sectionTitle: pageHeading,
        isEmpty: text.length === 0,
      });
    }

    const nonEmptyPages = pages.filter((p) => !p.isEmpty).length;
    if (totalCharCount < 20) {
      throw new PdfExtractionError(
        'OCR could not extract sufficient readable text from this scanned PDF. Ensure the scan is legible and English text.',
        { code: 'OCR_NO_TEXT', isScannedPdf: true, statusCode: 422 }
      );
    }

    logger.info('rag_ocr_extraction_completed', {
      pageCount,
      nonEmptyPages,
      totalCharCount,
      ocrEngine: 'tesseract.js',
    });

    return {
      pageCount,
      totalCharCount,
      nonEmptyPages,
      pages,
      ocrUsed: true,
      ocrEngine: 'tesseract.js',
    };
  } catch (error) {
    if (error instanceof PdfExtractionError) {
      throw error;
    }
    // Preserve lease-loss ApiErrors from onBeforePage without wrapping
    if (error?.statusCode === 409) {
      throw error;
    }
    logger.error('rag_ocr_extraction_failed', {
      errorName: error?.name || 'Error',
      errorMessage: error?.message || '',
    });
    throw new PdfExtractionError(
      'Unable to run OCR on the uploaded scanned PDF.',
      { code: 'OCR_FAILED', isScannedPdf: true, statusCode: 422 }
    );
  } finally {
    if (ocrWorker) {
      await ocrWorker.terminate().catch(() => {});
    }
    if (pdfDoc) {
      await pdfDoc.destroy?.().catch(() => {});
    }
  }
};
