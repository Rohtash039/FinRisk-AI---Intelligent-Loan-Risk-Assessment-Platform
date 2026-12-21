import {
  deleteDocument,
  getDocumentById,
  getDocumentDownloadInfo,
  getRagSystemStatus,
  listDocuments,
  reprocessDocument,
  searchKnowledgeBase,
  uploadAndIngestDocument,
} from '../services/rag/documentIngestionService.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getStatus = asyncHandler(async (_req, res) => {
  const status = await getRagSystemStatus();
  res.status(200).json({
    success: true,
    data: status,
  });
});

export const uploadDocument = asyncHandler(async (req, res) => {
  const { duplicate, document } = await uploadAndIngestDocument({
    file: req.file,
    title: req.body?.title,
    category: req.body?.category,
    user: req.user,
  });

  const statusCode = duplicate ? 200 : document.status === 'failed' ? 422 : 201;
  const message = duplicate
    ? 'Duplicate document already processed with identical configuration; skipped re-embedding.'
    : document.status === 'failed'
      ? `Document uploaded but processing failed: ${document.failureReason}`
      : 'Document uploaded, chunked, embedded, and indexed successfully.';

  res.status(statusCode).json({
    success: document.status !== 'failed',
    message,
    data: {
      duplicate,
      document,
    },
  });
});

export const list = asyncHandler(async (req, res) => {
  const result = await listDocuments({
    query: req.query,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getById = asyncHandler(async (req, res) => {
  const document = await getDocumentById({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: { document },
  });
});

export const download = asyncHandler(async (req, res, next) => {
  const { filename, stream } = await getDocumentDownloadInfo({
    id: req.params.id,
    user: req.user,
  });

  const safeHeaderName = filename.replace(/["\\\r\n]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeHeaderName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');

  stream.on('error', (error) => {
    if (!res.headersSent) {
      return next(error);
    }
    res.destroy(error);
  });

  stream.pipe(res);
});

export const reprocess = asyncHandler(async (req, res) => {
  const document = await reprocessDocument({
    id: req.params.id,
    user: req.user,
  });

  res.status(document.status === 'failed' ? 422 : 200).json({
    success: document.status !== 'failed',
    message:
      document.status === 'failed'
        ? `Reprocessing failed: ${document.failureReason}`
        : 'Document reprocessed successfully.',
    data: { document },
  });
});

export const remove = asyncHandler(async (req, res) => {
  const deleted = await deleteDocument({
    id: req.params.id,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    message: 'Document and associated chunks deleted successfully.',
    data: { deleted },
  });
});

export const search = asyncHandler(async (req, res) => {
  const result = await searchKnowledgeBase({
    query: req.body?.query,
    topK: req.body?.topK,
    documentId: req.body?.documentId,
    user: req.user,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});
