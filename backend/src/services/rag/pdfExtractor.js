import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { env } from '../../config/env.js';

export class PdfExtractionError extends Error {
  constructor(message, { code = 'EXTRACTION_FAILED', isScannedPdf = false, statusCode = 400 } = {}) {
    super(message);
    this.name = 'PdfExtractionError';
    this.code = code;
    this.isScannedPdf = isScannedPdf;
    this.statusCode = statusCode;
  }
}

export const normalizeWhitespace = (text) =>
  String(text || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export const looksLikeHeading = (line) => {
  const trimmed = line.trim();
  if (trimmed.length < 3 || trimmed.length > 90) return false;
  if (/^(chapter|section|annex|part|clause)\s+[\divx.]+/i.test(trimmed)) return true;
  if (/^\d+(\.\d+){0,3}\.?\s+[A-Z][A-Za-z0-9 ,/&()-]{2,}$/.test(trimmed)) return true;
  if (/^[A-Z][A-Z0-9\s,&:/()-]{4,}$/.test(trimmed) && /[A-Z]{2}/.test(trimmed)) return true;
  return false;
};

/**
 * Reconstructs readable line/paragraph breaks from pdfjs text items using Y coordinates.
 */
const itemsToPageLines = (items = []) => {
  const lines = [];
  let currentY = null;
  let buffer = [];

  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const text = item.str;
    const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;

    if (currentY !== null && y !== null && Math.abs(y - currentY) > 4) {
      const joined = buffer.join(' ').replace(/\s{2,}/g, ' ').trim();
      if (joined) lines.push(joined);
      buffer = [];
    }

    if (text.trim()) {
      buffer.push(text.trim());
    }
    if (y !== null) {
      currentY = y;
    }

    if (item.hasEOL && buffer.length > 0) {
      const joined = buffer.join(' ').replace(/\s{2,}/g, ' ').trim();
      if (joined) lines.push(joined);
      buffer = [];
      currentY = null;
    }
  }

  if (buffer.length > 0) {
    const joined = buffer.join(' ').replace(/\s{2,}/g, ' ').trim();
    if (joined) lines.push(joined);
  }

  return lines;
};

/**
 * Removes repeated identical header/footer lines appearing across >= 60% of pages (when >= 3 pages).
 */
export const stripRepeatedHeadersFooters = (pagesLines) => {
  if (pagesLines.length < 3) return pagesLines;

  const firstCounts = new Map();
  const lastCounts = new Map();

  for (const lines of pagesLines) {
    if (lines.length === 0) continue;
    const first = lines[0];
    const last = lines[lines.length - 1];
    firstCounts.set(first, (firstCounts.get(first) || 0) + 1);
    if (lines.length > 1) {
      lastCounts.set(last, (lastCounts.get(last) || 0) + 1);
    }
  }

  const threshold = Math.ceil(pagesLines.length * 0.6);
  const repeatedHeaders = new Set(
    [...firstCounts.entries()].filter(([line, count]) => count >= threshold && line.length <= 120).map(([line]) => line)
  );
  const repeatedFooters = new Set(
    [...lastCounts.entries()].filter(([line, count]) => count >= threshold && line.length <= 120).map(([line]) => line)
  );

  return pagesLines.map((lines) => {
    let next = lines;
    if (next.length > 0 && repeatedHeaders.has(next[0])) {
      next = next.slice(1);
    }
    if (next.length > 0 && repeatedFooters.has(next[next.length - 1])) {
      next = next.slice(0, -1);
    }
    return next;
  });
};

/**
 * Extracts text page-by-page from a PDF buffer using pdfjs-dist.
 * Rejects encrypted, malformed, oversized-page-count, empty, and scanned/image-only PDFs explicitly.
 */
export const extractPdfPages = async (buffer, { maxPages = env.ragMaxPdfPages } = {}) => {
  let pdfDoc = null;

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
      throw new PdfExtractionError('PDF contains no pages.', { code: 'EMPTY_PDF', statusCode: 400 });
    }

    if (pageCount > maxPages) {
      throw new PdfExtractionError(
        `PDF exceeds maximum supported page count of ${maxPages} pages (received ${pageCount}).`,
        { code: 'PAGE_LIMIT_EXCEEDED', statusCode: 400 }
      );
    }

    const rawPagesLines = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      const content = await page.getTextContent();
      rawPagesLines.push(itemsToPageLines(content.items));
      page.cleanup();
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
    if (totalCharCount < 20 || (nonEmptyPages > 0 && totalCharCount / pageCount < 15 && totalCharCount < 100)) {
      throw new PdfExtractionError(
        'No sufficient extractable text found. This PDF appears to be scanned or image-only; OCR extraction did not yield readable text.',
        { code: 'SCANNED_PDF_UNSUPPORTED', isScannedPdf: true, statusCode: 422 }
      );
    }

    return {
      pageCount,
      totalCharCount,
      nonEmptyPages,
      pages,
    };
  } catch (error) {
    if (error instanceof PdfExtractionError) {
      throw error;
    }

    const name = error?.name || '';
    const msg = error?.message || '';

    if (name === 'PasswordException' || /password|encrypted/i.test(msg)) {
      throw new PdfExtractionError(
        'Encrypted or password-protected PDFs cannot be processed.',
        { code: 'ENCRYPTED_PDF', statusCode: 422 }
      );
    }

    if (name === 'InvalidPDFException' || /invalid pdf|corrupt|malformed|no pdf header/i.test(msg)) {
      throw new PdfExtractionError(
        'The uploaded PDF file is malformed or corrupted and cannot be read.',
        { code: 'MALFORMED_PDF', statusCode: 400 }
      );
    }

    throw new PdfExtractionError(
      'Unable to extract text from the uploaded PDF file.',
      { code: 'EXTRACTION_FAILED', statusCode: 422 }
    );
  } finally {
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore cleanup failure
      }
    }
  }
};
