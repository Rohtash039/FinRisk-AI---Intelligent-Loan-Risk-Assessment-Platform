import crypto from 'node:crypto';
import path from 'node:path';
import { env } from '../../config/env.js';
import { DOCUMENT_CATEGORIES } from '../../models/KnowledgeDocument.js';
import { ApiError } from '../../utils/ApiError.js';

const PDF_MAGIC_HEADER = '%PDF-';

/**
 * Strips path traversal segments, null bytes, and control characters from an uploaded filename.
 * Original filename is retained strictly as metadata — never used as a filesystem path.
 */
export const sanitizeOriginalFilename = (rawName) => {
  const base = path.basename(String(rawName || 'document.pdf'));
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .trim();

  if (!cleaned) {
    return 'document.pdf';
  }
  return cleaned.slice(0, 200);
};

export const deriveDefaultTitle = (safeFilename) => {
  const withoutExt = safeFilename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
  return (withoutExt || 'Financial Document').slice(0, 200);
};

export const computeSha256 = (buffer) =>
  crypto.createHash('sha256').update(buffer).digest('hex');

export const validateDocumentCategory = (rawCategory) => {
  if (!rawCategory) return 'loan_policy';
  const normalized = String(rawCategory).trim().toLowerCase();
  if (!DOCUMENT_CATEGORIES.includes(normalized)) {
    throw new ApiError(
      400,
      `Invalid document category. Allowed values: ${DOCUMENT_CATEGORIES.join(', ')}.`
    );
  }
  return normalized;
};

/**
 * Strictly validates an uploaded PDF file before ingestion or storage:
 * - File present and non-empty
 * - Within max configured byte size
 * - Extension is .pdf
 * - MIME type is application/pdf
 * - Binary magic header starts with %PDF-
 */
export const validateUploadedPdf = (file) => {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new ApiError(400, 'Please attach a PDF file using the "file" form field.');
  }

  if (file.buffer.length === 0) {
    throw new ApiError(400, 'Uploaded PDF file is empty.');
  }

  const maxBytes = env.ragMaxPdfMb * 1024 * 1024;
  if (file.buffer.length > maxBytes) {
    throw new ApiError(413, `PDF exceeds maximum allowed size of ${env.ragMaxPdfMb} MB.`);
  }

  const safeFilename = sanitizeOriginalFilename(file.originalname);
  const ext = path.extname(safeFilename).toLowerCase();
  if (ext !== '.pdf') {
    throw new ApiError(400, 'Only files with a .pdf extension are accepted.');
  }

  if (file.mimetype !== 'application/pdf') {
    throw new ApiError(400, 'Invalid MIME type. Only application/pdf files are accepted.');
  }

  const headerText = file.buffer.subarray(0, 1024).toString('latin1');
  if (!headerText.startsWith(PDF_MAGIC_HEADER)) {
    throw new ApiError(400, 'Invalid PDF file signature. The file does not appear to be a valid PDF.');
  }

  return {
    safeFilename,
    fileSizeBytes: file.buffer.length,
    sha256Hash: computeSha256(file.buffer),
  };
};
