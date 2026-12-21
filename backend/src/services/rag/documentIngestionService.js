import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env, isGeminiConfigured } from '../../config/env.js';
import { AUDIT_ACTIONS } from '../../models/AuditLog.js';
import { DocumentChunk } from '../../models/DocumentChunk.js';
import { DOCUMENT_STATUSES, KnowledgeDocument } from '../../models/KnowledgeDocument.js';
import { USER_ROLES } from '../../models/User.js';
import { ApiError } from '../../utils/ApiError.js';
import { generateDocumentId } from '../../utils/documentId.js';
import { logger } from '../../utils/logger.js';
import { assertValidObjectId } from '../../utils/validators.js';
import { recordAuditEvent } from '../auditService.js';
import { chunkExtractedPages } from './chunkingService.js';
import { defaultEmbeddingService } from './embeddingService.js';
import {
  deletePdfFromGridFs,
  openPdfDownloadStream,
  readPdfBufferFromGridFs,
  uploadPdfToGridFs,
} from './gridFsStorage.js';
import { extractPdfPagesWithOcr } from './ocrService.js';
import { extractPdfPages, PdfExtractionError } from './pdfExtractor.js';
import {
  deriveDefaultTitle,
  validateDocumentCategory,
  validateUploadedPdf,
} from './pdfValidation.js';
import {
  checkVectorIndexReadiness,
  getAtlasVectorIndexDefinition,
  searchSimilarChunks,
} from './vectorSearchService.js';

const buildDocumentAccessFilter = (user) => {
  if (user.role === USER_ROLES.ADMIN) {
    return {};
  }
  return { ownerId: user._id };
};

const createProcessingLease = ({ leaseMs = env.ragProcessingLeaseMs, workerId } = {}) => {
  const startedAt = new Date();
  return {
    startedAt,
    leaseUntil: new Date(startedAt.getTime() + leaseMs),
    workerId: workerId || `${process.pid}-${crypto.randomUUID().slice(0, 8)}`,
  };
};

const clearProcessingLeaseUpdate = () => ({
  processingStartedAt: null,
  processingLeaseUntil: null,
  processingWorkerId: null,
  stagingChunkGeneration: null,
});

const buildSupersededGenerationFilter = (documentRef, activeGeneration) => ({
  documentRef,
  $or: [
    { chunkGeneration: { $lt: activeGeneration } },
    { chunkGeneration: null },
    { chunkGeneration: { $exists: false } },
  ],
});

const countActiveGenerationChunks = async (doc) => {
  if (typeof doc?.activeChunkGeneration === 'number' && doc.activeChunkGeneration >= 1) {
    return DocumentChunk.countDocuments({
      documentRef: doc._id,
      chunkGeneration: doc.activeChunkGeneration,
    });
  }
  return DocumentChunk.countDocuments({
    documentRef: doc._id,
    documentStatus: 'ready',
    $or: [
      { chunkGeneration: null },
      { chunkGeneration: { $exists: false } },
      { chunkGeneration: 1 },
    ],
  });
};

export const deriveHeartbeatIntervalMs = (leaseMs = env.ragProcessingLeaseMs) =>
  Math.max(1, Math.floor(leaseMs / 3));

/**
 * Periodically renews `processingLeaseUntil` while a single worker actively processes a document.
 *
 * Guarantees:
 * - Atomic conditional renewal matching `{ _id, status: 'processing', processingWorkerId }`.
 * - Non-overlapping DB writes (`inFlight` guard).
 * - Tolerates transient DB failures without prematurely killing an active job.
 * - Immediately sets `ownershipLost = true` and stops ticking if another worker or recovery claimed the record.
 * - Safe to call `stopAndWait()` in `finally` across all terminal paths.
 */
export const createLeaseHeartbeatController = ({
  documentId,
  workerId,
  leaseMs = env.ragProcessingLeaseMs,
  heartbeatIntervalMs = deriveHeartbeatIntervalMs(leaseMs),
  renewFn = null,
}) => {
  const ownershipFilter = {
    _id: documentId,
    status: DOCUMENT_STATUSES.PROCESSING,
    processingWorkerId: workerId,
  };

  let timer = null;
  let stopped = false;
  let inFlight = false;
  let ownershipLost = false;
  let renewalCount = 0;
  let lastTransientError = null;
  let activePromise = null;

  const executeRenew = async () => {
    const nextLeaseUntil = new Date(Date.now() + leaseMs);
    if (renewFn) {
      return renewFn({ filter: ownershipFilter, nextLeaseUntil });
    }
    return KnowledgeDocument.findOneAndUpdate(
      ownershipFilter,
      { $set: { processingLeaseUntil: nextLeaseUntil } },
      { new: true }
    );
  };

  const stop = () => {
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const beat = async () => {
    if (stopped || ownershipLost || inFlight) {
      return { executed: false, skipped: true, ownershipLost };
    }

    inFlight = true;
    activePromise = (async () => {
      try {
        const renewed = await executeRenew();
        if (stopped) {
          return { executed: true, skipped: false, ownershipLost };
        }
        if (!renewed) {
          ownershipLost = true;
          stop();
          return { executed: true, skipped: false, ownershipLost: true };
        }
        renewalCount += 1;
        lastTransientError = null;
        return { executed: true, skipped: false, ownershipLost: false, renewed };
      } catch (error) {
        lastTransientError = error;
        logger.warn('rag_processing_heartbeat_failed', {
          documentId: String(documentId),
          errorName: error?.name || 'Error',
          errorMessage: error?.message || '',
        });
        return { executed: true, skipped: false, ownershipLost: false, error };
      } finally {
        inFlight = false;
        activePromise = null;
      }
    })();

    return activePromise;
  };

  const start = () => {
    if (timer || stopped || ownershipLost) {
      return;
    }
    timer = setInterval(() => {
      void beat();
    }, heartbeatIntervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  };

  const stopAndWait = async () => {
    stop();
    if (activePromise) {
      await activePromise.catch(() => {});
    }
  };

  return {
    start,
    beat,
    stop,
    stopAndWait,
    isOwnershipLost: () => ownershipLost,
    isRunning: () => timer !== null && !stopped,
    getRenewalCount: () => renewalCount,
    getLastTransientError: () => lastTransientError,
    getIntervalMs: () => heartbeatIntervalMs,
  };
};

const runProcessingPipeline = async ({
  doc,
  pdfBuffer,
  actorId,
  embeddingService = defaultEmbeddingService,
  alreadyLocked = false,
  lease = null,
  stagingGeneration = null,
  leaseMs = env.ragProcessingLeaseMs,
  heartbeatIntervalMs = deriveHeartbeatIntervalMs(leaseMs),
  heartbeat = null,
  onHeartbeatCreated = null,
  insertChunksFn = (docs) => DocumentChunk.insertMany(docs, { ordered: true }),
  beforeActivateFn = null,
  afterActivateFn = null,
  ocrEnabled = env.ragOcrEnabled,
  ocrServiceFn = extractPdfPagesWithOcr,
}) => {
  let activeLease = lease;
  let activeStagingGen = stagingGeneration;

  if (!alreadyLocked) {
    activeLease = createProcessingLease({ leaseMs });
    const locked = await KnowledgeDocument.findOneAndUpdate(
      {
        _id: doc._id,
        status: { $nin: [DOCUMENT_STATUSES.PROCESSING, DOCUMENT_STATUSES.DELETING] },
      },
      {
        $set: {
          status: DOCUMENT_STATUSES.PROCESSING,
          failureReason: '',
          processingStartedAt: activeLease.startedAt,
          processingLeaseUntil: activeLease.leaseUntil,
          processingWorkerId: activeLease.workerId,
        },
        $inc: {
          lastChunkGeneration: 1,
        },
      },
      { new: true }
    );
    if (!locked) {
      throw new ApiError(409, 'Document is already being processed or deleted.');
    }
    activeStagingGen = locked.lastChunkGeneration;
    await KnowledgeDocument.updateOne(
      {
        _id: doc._id,
        status: DOCUMENT_STATUSES.PROCESSING,
        processingWorkerId: activeLease.workerId,
      },
      { $set: { stagingChunkGeneration: activeStagingGen } }
    );
    doc.status = locked.status;
    doc.failureReason = locked.failureReason;
    doc.processingStartedAt = locked.processingStartedAt;
    doc.processingLeaseUntil = locked.processingLeaseUntil;
    doc.processingWorkerId = locked.processingWorkerId;
    doc.lastChunkGeneration = locked.lastChunkGeneration;
    doc.stagingChunkGeneration = activeStagingGen;
  }

  const ownershipFilter = {
    _id: doc._id,
    status: DOCUMENT_STATUSES.PROCESSING,
    ...(activeLease?.workerId ? { processingWorkerId: activeLease.workerId } : {}),
  };

  const activeHeartbeat =
    heartbeat ||
    (activeLease?.workerId
      ? createLeaseHeartbeatController({
          documentId: doc._id,
          workerId: activeLease.workerId,
          leaseMs,
          heartbeatIntervalMs,
        })
      : null);

  if (activeHeartbeat) {
    activeHeartbeat.start();
    if (typeof onHeartbeatCreated === 'function') {
      onHeartbeatCreated(activeHeartbeat);
    }
  }

  const assertLeaseOwned = (stage) => {
    if (activeHeartbeat?.isOwnershipLost()) {
      throw new ApiError(409, `Processing lease was lost before ${stage}.`);
    }
  };

  let pageCount = doc.pageCount || 0;
  let extractedCharCount = doc.extractedCharCount || 0;
  let ocrUsed = false;
  let ocrEngine = null;
  let stagingStarted = false;

  try {
    // 1. Extract text page-by-page (native pdfjs first, offline Tesseract 5 OCR fallback for scanned/outlined PDFs)
    let extracted;
    try {
      extracted = await extractPdfPages(pdfBuffer);
    } catch (extractError) {
      if (extractError instanceof PdfExtractionError && extractError.isScannedPdf && ocrEnabled) {
        assertLeaseOwned('OCR extraction');
        extracted = await ocrServiceFn(pdfBuffer, {
          maxPages: env.ragMaxOcrPages,
          onBeforePage: () => assertLeaseOwned('OCR extraction'),
        });
        ocrUsed = Boolean(extracted.ocrUsed);
        ocrEngine = extracted.ocrEngine || null;
      } else {
        throw extractError;
      }
    }
    assertLeaseOwned('chunking');
    pageCount = extracted.pageCount;
    extractedCharCount = extracted.totalCharCount;

    // 2. Chunk with page awareness using a strictly unique generation identifier
    const chunks = chunkExtractedPages({
      pages: extracted.pages,
      documentId: doc.documentId,
      generation: activeStagingGen,
      chunkSize: doc.chunkConfig.chunkSize,
      chunkOverlap: doc.chunkConfig.chunkOverlap,
    });

    if (chunks.length === 0) {
      throw new PdfExtractionError('No chunkable text could be extracted from this PDF.', {
        code: 'NO_CHUNKS',
        statusCode: 422,
      });
    }

    // 3. Generate real Gemini embeddings (fails explicitly if GEMINI_API_KEY missing)
    const embeddings = await embeddingService.embedDocumentChunks(chunks, {
      documentTitle: doc.title,
    });

    assertLeaseOwned('chunks could be staged');

    // Renew lease and verify we still own the processing lock before staging new chunks
    const renewed = await KnowledgeDocument.findOneAndUpdate(
      ownershipFilter,
      {
        $set: {
          processingLeaseUntil: new Date(Date.now() + leaseMs),
          stagingChunkGeneration: activeStagingGen,
        },
      },
      { new: true }
    );
    if (!renewed) {
      throw new ApiError(409, 'Processing lease was lost before chunks could be staged.');
    }

    // 4. Write newly generated chunks under the isolated STAGING generation
    //    (previous active generation stays `ready` and retrievable until atomic switch!)
    const chunkDocs = chunks.map((chunk, index) => ({
      chunkId: chunk.chunkId,
      documentRef: doc._id,
      documentId: doc.documentId,
      ownerId: doc.ownerId,
      documentStatus: 'staging',
      chunkGeneration: activeStagingGen,
      sourceFilename: doc.originalFilename,
      documentTitle: doc.title,
      category: doc.category,
      text: chunk.text,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      chunkIndex: chunk.chunkIndex,
      sectionTitle: chunk.sectionTitle,
      embedding: embeddings[index],
      embeddingModel: embeddingService.model,
      embeddingDimension: embeddingService.dimension,
    }));

    assertLeaseOwned('staging chunk insertion');
    stagingStarted = true;
    await insertChunksFn(chunkDocs);

    // Validate complete staging generation before switching active pointer
    const stagedCount = await DocumentChunk.countDocuments({
      documentRef: doc._id,
      chunkGeneration: activeStagingGen,
    });
    if (stagedCount !== chunkDocs.length) {
      throw new ApiError(
        500,
        `Incomplete staging chunk generation (${stagedCount}/${chunkDocs.length}). Active generation preserved.`
      );
    }

    if (typeof beforeActivateFn === 'function') {
      await beforeActivateFn({ doc, stagingGeneration: activeStagingGen, stagedCount });
    }

    assertLeaseOwned('generation activation');

    // 5. Atomically switch activeChunkGeneration and mark ready ONLY if we still hold this lease
    const activated = await KnowledgeDocument.findOneAndUpdate(
      ownershipFilter,
      {
        $set: {
          activeChunkGeneration: activeStagingGen,
          pageCount,
          extractedCharCount,
          isScannedPdf: ocrUsed,
          ocrUsed,
          ocrEngine,
          chunkCount: chunkDocs.length,
          embeddingModel: embeddingService.model,
          embeddingDimension: embeddingService.dimension,
          status: DOCUMENT_STATUSES.READY,
          failureReason: '',
          processedAt: new Date(),
          ...clearProcessingLeaseUpdate(),
        },
      },
      { new: true }
    );

    if (!activated) {
      throw new ApiError(409, 'Processing lease expired or changed before generation activation.');
    }

    // 6. Promote the newly activated generation to `ready` so Atlas `$vectorSearch` pre-filter includes it
    await DocumentChunk.updateMany(
      { documentRef: doc._id, chunkGeneration: activeStagingGen },
      { $set: { documentStatus: 'ready' } }
    );

    if (typeof afterActivateFn === 'function') {
      await afterActivateFn({ doc: activated, activeGeneration: activeStagingGen });
    }

    // 7. Mark strictly older generations superseded and delete them safely
    //    (using `$lt: activeStagingGen` so this cleanup can never touch active or newer generations!)
    const supersededFilter = buildSupersededGenerationFilter(doc._id, activeStagingGen);
    await DocumentChunk.updateMany(supersededFilter, {
      $set: { documentStatus: 'superseded' },
    }).catch(() => {});
    await DocumentChunk.deleteMany(supersededFilter).catch(() => {});

    await recordAuditEvent({
      actorId,
      action: AUDIT_ACTIONS.DOCUMENT_PROCESSED,
      targetType: 'KnowledgeDocument',
      targetId: activated._id,
      targetApplicationId: activated.documentId,
      metadata: {
        pageCount: activated.pageCount,
        chunkCount: activated.chunkCount,
        chunkGeneration: activeStagingGen,
        ocrUsed,
        ocrEngine,
        embeddingModel: activated.embeddingModel,
        embeddingDimension: activated.embeddingDimension,
      },
    });

    return activated;
  } catch (error) {
    // Only clean up our uncommitted staging generation and write failed state if we still hold our lease
    const leaseLost =
      Boolean(activeHeartbeat?.isOwnershipLost()) ||
      (error instanceof ApiError &&
        error.statusCode === 409 &&
        /processing lease/i.test(error.message));

    if (leaseLost) {
      throw error;
    }

    const stillOwned = await KnowledgeDocument.findOne(ownershipFilter)
      .select('_id activeChunkGeneration')
      .lean();
    if (!stillOwned) {
      throw new ApiError(409, 'Processing lease expired or changed during failure handling.');
    }

    // Delete ONLY the failed worker's uncommitted staging generation — never the active generation!
    if (stagingStarted && activeStagingGen && stillOwned.activeChunkGeneration !== activeStagingGen) {
      await DocumentChunk.deleteMany({
        documentRef: doc._id,
        chunkGeneration: activeStagingGen,
        documentStatus: 'staging',
      }).catch(() => {});
    }

    const preservedChunkCount = await countActiveGenerationChunks(stillOwned).catch(() => 0);
    const isScannedPdf = ocrUsed || Boolean(error?.isScannedPdf);
    const failureReason =
      error instanceof PdfExtractionError || error instanceof ApiError
        ? error.message
        : 'Document processing failed unexpectedly.';

    const failedDoc = await KnowledgeDocument.findOneAndUpdate(
      ownershipFilter,
      {
        $set: {
          pageCount,
          extractedCharCount,
          status: DOCUMENT_STATUSES.FAILED,
          chunkCount: preservedChunkCount,
          isScannedPdf,
          ocrUsed,
          ocrEngine,
          failureReason,
          ...clearProcessingLeaseUpdate(),
        },
      },
      { new: true }
    );

    if (!failedDoc) {
      throw new ApiError(409, 'Processing lease expired or changed before failure state was saved.');
    }

    await recordAuditEvent({
      actorId,
      action: AUDIT_ACTIONS.DOCUMENT_FAILED,
      targetType: 'KnowledgeDocument',
      targetId: failedDoc._id,
      targetApplicationId: failedDoc.documentId,
      metadata: {
        isScannedPdf,
        reasonCode: error?.code || error?.statusCode || 'PROCESSING_ERROR',
      },
    }).catch(() => {});

    return failedDoc;
  } finally {
    if (activeHeartbeat) {
      await activeHeartbeat.stopAndWait().catch(() => {});
    }
  }
};

export const uploadAndIngestDocument = async ({
  file,
  title,
  category,
  user,
  embeddingService = defaultEmbeddingService,
  uploadPdfFn = uploadPdfToGridFs,
  deletePdfFn = deletePdfFromGridFs,
  createDocumentFn = (data) => KnowledgeDocument.create(data),
}) => {
  const { safeFilename, fileSizeBytes, sha256Hash } = validateUploadedPdf(file);
  const validCategory = validateDocumentCategory(category);
  const safeTitle =
    typeof title === 'string' && title.trim().length > 0
      ? title.trim().slice(0, 200)
      : deriveDefaultTitle(safeFilename);

  const chunkConfig = {
    chunkSize: env.ragChunkSize,
    chunkOverlap: env.ragChunkOverlap,
  };

  // Duplicate detection per owner: skip re-embedding when same hash + config + model already ready
  const existing = await KnowledgeDocument.findOne({
    ownerId: user._id,
    sha256Hash,
    status: { $ne: DOCUMENT_STATUSES.DELETING },
  });

  if (existing) {
    const sameConfig =
      existing.status === DOCUMENT_STATUSES.READY &&
      existing.embeddingModel === embeddingService.model &&
      existing.embeddingDimension === embeddingService.dimension &&
      existing.chunkConfig?.chunkSize === chunkConfig.chunkSize &&
      existing.chunkConfig?.chunkOverlap === chunkConfig.chunkOverlap;

    if (sameConfig) {
      return {
        duplicate: true,
        document: existing.toSafeJSON(),
      };
    }

    throw new ApiError(
      409,
      `A document with identical content already exists (${existing.documentId}, status: ${existing.status}). Use reprocess or delete it first.`,
      { existingDocumentId: existing.documentId, status: existing.status }
    );
  }

  const documentId = await generateDocumentId();
  const gridFsFileId = await uploadPdfFn({
    buffer: file.buffer,
    documentId,
    ownerId: user._id,
    safeFilename,
  });

  let doc;
  try {
    doc = await createDocumentFn({
      documentId,
      ownerId: user._id,
      title: safeTitle,
      originalFilename: safeFilename,
      category: validCategory,
      mimeType: 'application/pdf',
      fileSizeBytes,
      sha256Hash,
      gridFsFileId,
      status: DOCUMENT_STATUSES.UPLOADED,
      chunkConfig,
    });
  } catch (createError) {
    try {
      await deletePdfFn(gridFsFileId);
    } catch (cleanupError) {
      logger.error('gridfs_orphan_cleanup_failed', {
        bucket: env.ragGridFsBucket,
        documentId,
        gridFsFileId: gridFsFileId ? String(gridFsFileId) : null,
        cleanupErrorName: cleanupError?.name || 'Error',
        cleanupErrorMessage: cleanupError?.message || '',
      });
    }
    throw createError;
  }

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.DOCUMENT_UPLOADED,
    targetType: 'KnowledgeDocument',
    targetId: doc._id,
    targetApplicationId: doc.documentId,
    metadata: {
      category: doc.category,
      fileSizeBytes: doc.fileSizeBytes,
    },
  });

  const processedDoc = await runProcessingPipeline({
    doc,
    pdfBuffer: file.buffer,
    actorId: user._id,
    embeddingService,
  });

  await processedDoc.populate('ownerId', 'fullName email');

  return {
    duplicate: false,
    document: processedDoc.toSafeJSON(),
  };
};

export const reprocessDocument = async ({
  id,
  user,
  embeddingService = defaultEmbeddingService,
  readPdfFn = readPdfBufferFromGridFs,
  leaseMs = env.ragProcessingLeaseMs,
  heartbeatIntervalMs = deriveHeartbeatIntervalMs(leaseMs),
  onHeartbeatCreated = null,
  insertChunksFn = (docs) => DocumentChunk.insertMany(docs, { ordered: true }),
  beforeActivateFn = null,
  afterActivateFn = null,
  ocrEnabled = env.ragOcrEnabled,
  ocrServiceFn = extractPdfPagesWithOcr,
}) => {
  assertValidObjectId(id, 'document');

  const accessFilter = buildDocumentAccessFilter(user);
  const nextChunkConfig = {
    chunkSize: env.ragChunkSize,
    chunkOverlap: env.ragChunkOverlap,
  };

  // Atomically acquire processing lock and allocate a monotonically increasing chunk generation
  const lease = createProcessingLease({ leaseMs });
  const doc = await KnowledgeDocument.findOneAndUpdate(
    {
      _id: id,
      ...accessFilter,
      status: { $nin: [DOCUMENT_STATUSES.PROCESSING, DOCUMENT_STATUSES.DELETING] },
    },
    {
      $set: {
        status: DOCUMENT_STATUSES.PROCESSING,
        failureReason: '',
        chunkConfig: nextChunkConfig,
        processingStartedAt: lease.startedAt,
        processingLeaseUntil: lease.leaseUntil,
        processingWorkerId: lease.workerId,
      },
      $inc: {
        lastChunkGeneration: 1,
      },
    },
    { new: true }
  );

  if (!doc) {
    const current = await KnowledgeDocument.findOne({ _id: id, ...accessFilter })
      .select('status')
      .lean();
    if (!current) {
      throw new ApiError(404, 'Knowledge document not found.');
    }
    if (current.status === DOCUMENT_STATUSES.DELETING) {
      throw new ApiError(409, 'Document is currently being deleted.');
    }
    if (current.status === DOCUMENT_STATUSES.PROCESSING) {
      throw new ApiError(409, 'Document is already being processed.');
    }
    throw new ApiError(409, 'Document cannot be reprocessed in its current state.');
  }

  const stagingGeneration = doc.lastChunkGeneration;
  await KnowledgeDocument.updateOne(
    {
      _id: doc._id,
      status: DOCUMENT_STATUSES.PROCESSING,
      processingWorkerId: lease.workerId,
    },
    { $set: { stagingChunkGeneration: stagingGeneration } }
  );
  doc.stagingChunkGeneration = stagingGeneration;

  const heartbeat = createLeaseHeartbeatController({
    documentId: doc._id,
    workerId: lease.workerId,
    leaseMs,
    heartbeatIntervalMs,
  });
  heartbeat.start();
  if (typeof onHeartbeatCreated === 'function') {
    onHeartbeatCreated(heartbeat);
  }

  let pdfBuffer;
  try {
    pdfBuffer = await readPdfFn(doc.gridFsFileId);
  } catch (error) {
    await heartbeat.stopAndWait().catch(() => {});
    if (!heartbeat.isOwnershipLost()) {
      // Ensure a GridFS read failure never leaves the document permanently stuck in processing
      await KnowledgeDocument.updateOne(
        {
          _id: doc._id,
          status: DOCUMENT_STATUSES.PROCESSING,
          processingWorkerId: lease.workerId,
        },
        {
          $set: {
            status: DOCUMENT_STATUSES.FAILED,
            failureReason: 'Stored PDF file could not be read for reprocessing.',
            ...clearProcessingLeaseUpdate(),
          },
        }
      ).catch(() => {});
    }
    throw error;
  }

  const processedDoc = await runProcessingPipeline({
    doc,
    pdfBuffer,
    actorId: user._id,
    embeddingService,
    alreadyLocked: true,
    lease,
    stagingGeneration,
    leaseMs,
    heartbeatIntervalMs,
    heartbeat,
    insertChunksFn,
    beforeActivateFn,
    afterActivateFn,
    ocrEnabled,
    ocrServiceFn,
  });

  await processedDoc.populate('ownerId', 'fullName email');
  return processedDoc.toSafeJSON();
};

export const listDocuments = async ({ query = {}, user }) => {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '10'), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 50) : 10;

  const filter = {
    ...buildDocumentAccessFilter(user),
    status: { $ne: DOCUMENT_STATUSES.DELETING },
  };

  if (query.status && typeof query.status === 'string') {
    filter.status = query.status;
  }
  if (query.category && typeof query.category === 'string') {
    filter.category = query.category;
  }

  const skip = (page - 1) * limit;
  const [items, totalRecords] = await Promise.all([
    KnowledgeDocument.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('ownerId', 'fullName email'),
    KnowledgeDocument.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalRecords / limit));

  return {
    documents: items.map((doc) => doc.toSafeJSON()),
    pagination: {
      totalRecords,
      currentPage: page,
      totalPages,
      limit,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
};

export const getDocumentById = async ({ id, user }) => {
  assertValidObjectId(id, 'document');

  const doc = await KnowledgeDocument.findOne({
    _id: id,
    ...buildDocumentAccessFilter(user),
    status: { $ne: DOCUMENT_STATUSES.DELETING },
  }).populate('ownerId', 'fullName email');

  if (!doc) {
    throw new ApiError(404, 'Knowledge document not found.');
  }

  return doc.toSafeJSON();
};

export const getDocumentDownloadInfo = async ({ id, user }) => {
  assertValidObjectId(id, 'document');

  const doc = await KnowledgeDocument.findOne({
    _id: id,
    ...buildDocumentAccessFilter(user),
    status: { $ne: DOCUMENT_STATUSES.DELETING },
  });

  if (!doc) {
    throw new ApiError(404, 'Knowledge document not found.');
  }

  return {
    filename: doc.originalFilename,
    stream: openPdfDownloadStream(doc.gridFsFileId),
  };
};

export const deleteDocument = async ({
  id,
  user,
  deletePdfFn = deletePdfFromGridFs,
}) => {
  assertValidObjectId(id, 'document');

  const accessFilter = buildDocumentAccessFilter(user);

  // Atomically acquire deleting lock so concurrent deletes or reprocessing cannot race
  const doc = await KnowledgeDocument.findOneAndUpdate(
    {
      _id: id,
      ...accessFilter,
      status: { $nin: [DOCUMENT_STATUSES.PROCESSING, DOCUMENT_STATUSES.DELETING] },
    },
    {
      $set: { status: DOCUMENT_STATUSES.DELETING },
    },
    { new: true }
  );

  if (!doc) {
    const current = await KnowledgeDocument.findOne({ _id: id, ...accessFilter })
      .select('status')
      .lean();
    if (!current) {
      throw new ApiError(404, 'Knowledge document not found.');
    }
    if (current.status === DOCUMENT_STATUSES.DELETING) {
      throw new ApiError(409, 'Document is already being deleted.');
    }
    if (current.status === DOCUMENT_STATUSES.PROCESSING) {
      throw new ApiError(409, 'Document cannot be deleted while processing is in progress.');
    }
    throw new ApiError(409, 'Document cannot be deleted in its current state.');
  }

  await DocumentChunk.updateMany({ documentRef: doc._id }, { $set: { documentStatus: 'deleting' } });
  const chunkDeleteResult = await DocumentChunk.deleteMany({ documentRef: doc._id });
  await deletePdfFn(doc.gridFsFileId);
  await KnowledgeDocument.deleteOne({ _id: doc._id });

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.DOCUMENT_DELETED,
    targetType: 'KnowledgeDocument',
    targetId: doc._id,
    targetApplicationId: doc.documentId,
    metadata: {
      deletedChunks: chunkDeleteResult.deletedCount || 0,
    },
  });

  return {
    id: doc._id.toString(),
    documentId: doc.documentId,
    deletedChunks: chunkDeleteResult.deletedCount || 0,
  };
};

export const searchKnowledgeBase = async ({
  query,
  topK,
  documentId,
  user,
  embeddingService = defaultEmbeddingService,
  vectorSearchFn = searchSimilarChunks,
}) => {
  const cleanQuery = typeof query === 'string' ? query.trim() : '';
  if (cleanQuery.length < 3) {
    throw new ApiError(400, 'Search query must be at least 3 characters long.');
  }
  if (cleanQuery.length > 1000) {
    throw new ApiError(400, 'Search query must not exceed 1,000 characters.');
  }

  const parsedTopK =
    topK === undefined || topK === null || topK === ''
      ? env.ragTopK
      : Number.parseInt(String(topK), 10);

  if (!Number.isFinite(parsedTopK) || parsedTopK < 1 || parsedTopK > 20) {
    throw new ApiError(400, 'topK must be an integer between 1 and 20.');
  }

  // Prevent cross-user documentId probing
  let scopedDocumentRef = null;
  if (documentId !== undefined && documentId !== null && documentId !== '') {
    assertValidObjectId(String(documentId), 'document');
    const doc = await KnowledgeDocument.findOne({
      _id: documentId,
      ...buildDocumentAccessFilter(user),
      status: DOCUMENT_STATUSES.READY,
    })
      .select('_id')
      .lean();

    if (!doc) {
      throw new ApiError(404, 'Specified document was not found or is not ready for retrieval.');
    }
    scopedDocumentRef = doc._id;
  }

  const queryVector = await embeddingService.embedQuery(cleanQuery);

  // Never accept client-supplied ownerId; enforce authenticated ownership inside $vectorSearch
  const ownerId = user.role === USER_ROLES.ADMIN ? null : user._id;

  const matches = await vectorSearchFn({
    queryVector,
    ownerId,
    documentRef: scopedDocumentRef,
    topK: parsedTopK,
    indexName: env.mongoVectorIndexName,
    embeddingModel: embeddingService.model,
  });

  if (!matches || matches.length === 0) {
    throw new ApiError(404, 'No matching document passages were found for your query.');
  }

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.KNOWLEDGE_SEARCHED,
    targetType: 'KnowledgeDocument',
    targetId: scopedDocumentRef || new mongoose.Types.ObjectId('000000000000000000000000'),
    targetApplicationId: scopedDocumentRef ? String(scopedDocumentRef) : 'all_authorized',
    metadata: {
      topK: parsedTopK,
      resultCount: matches.length,
      embeddingModel: embeddingService.model,
    },
  }).catch(() => {});

  return {
    query: cleanQuery,
    topK: parsedTopK,
    embeddingModel: embeddingService.model,
    embeddingDimension: embeddingService.dimension,
    indexName: env.mongoVectorIndexName,
    results: matches.map((item) => ({
      chunkId: item.chunkId,
      documentRef: item.documentRef,
      documentId: item.documentId,
      documentTitle: item.documentTitle,
      sourceFilename: item.sourceFilename,
      category: item.category,
      pageStart: item.pageStart,
      pageEnd: item.pageEnd,
      chunkIndex: item.chunkIndex,
      sectionTitle: item.sectionTitle || '',
      text: item.text,
      score: typeof item.score === 'number' ? Number(item.score.toFixed(6)) : null,
    })),
  };
};

export const getRagSystemStatus = async () => {
  const vectorIndex = await checkVectorIndexReadiness();
  return {
    geminiConfigured: isGeminiConfigured(),
    embeddingModel: env.geminiEmbeddingModel,
    embeddingDimension: env.geminiEmbeddingDimension,
    chunkConfig: {
      chunkSize: env.ragChunkSize,
      chunkOverlap: env.ragChunkOverlap,
      defaultTopK: env.ragTopK,
    },
    limits: {
      maxPdfMb: env.ragMaxPdfMb,
      maxPdfPages: env.ragMaxPdfPages,
    },
    vectorIndex,
    requiredIndexDefinition: getAtlasVectorIndexDefinition(),
  };
};

/**
 * Safely recovers KnowledgeDocument records left in `processing` after a hard crash
 * (SIGKILL, OOM, restart) once their processing lease has expired.
 *
 * Guarantees:
 * - Never resets active, unexpired processing leases.
 * - Never modifies `deleting`, `ready`, `failed`, or `uploaded` documents.
 * - Uses atomic conditional `findOneAndUpdate` matching exact status + lease/timestamp,
 *   so multiple concurrent backend instances/workers safely recover each record at most once.
 * - Never deletes original GridFS PDFs or existing valid chunks.
 */
export const recoverStaleProcessingDocuments = async ({
  now = new Date(),
  leaseMs = env.ragProcessingLeaseMs,
  limit = 100,
} = {}) => {
  const safeLimit = Math.min(Math.max(Number.parseInt(String(limit), 10) || 100, 1), 500);
  const staleBefore = new Date(now.getTime() - leaseMs);

  const candidates = await KnowledgeDocument.find({
    status: DOCUMENT_STATUSES.PROCESSING,
    $or: [
      { processingLeaseUntil: { $type: 'date', $lte: now } },
      {
        processingLeaseUntil: null,
        processingStartedAt: { $type: 'date', $lte: staleBefore },
      },
      {
        processingLeaseUntil: null,
        processingStartedAt: null,
        updatedAt: { $lte: staleBefore },
      },
    ],
  })
    .select('_id documentId ownerId processingLeaseUntil processingStartedAt processingWorkerId updatedAt')
    .sort({ processingLeaseUntil: 1, processingStartedAt: 1, updatedAt: 1 })
    .limit(safeLimit)
    .lean();

  const recoveredDocumentIds = [];
  let skippedCount = 0;

  for (const candidate of candidates) {
    const expectedFilter = {
      _id: candidate._id,
      status: DOCUMENT_STATUSES.PROCESSING,
    };

    if (candidate.processingLeaseUntil instanceof Date) {
      expectedFilter.processingLeaseUntil = candidate.processingLeaseUntil;
    } else if (candidate.processingStartedAt instanceof Date) {
      expectedFilter.processingLeaseUntil = null;
      expectedFilter.processingStartedAt = candidate.processingStartedAt;
    } else {
      expectedFilter.processingLeaseUntil = null;
      expectedFilter.processingStartedAt = null;
      expectedFilter.updatedAt = candidate.updatedAt;
    }

    if (candidate.processingWorkerId) {
      expectedFilter.processingWorkerId = candidate.processingWorkerId;
    }

    const recovered = await KnowledgeDocument.findOneAndUpdate(
      expectedFilter,
      {
        $set: {
          status: DOCUMENT_STATUSES.FAILED,
          failureReason:
            'Processing was interrupted before completion (stale processing lease expired). Safe to reprocess.',
          ...clearProcessingLeaseUpdate(),
        },
      },
      { new: true }
    );

    if (!recovered) {
      skippedCount += 1;
      continue;
    }

    recoveredDocumentIds.push(recovered.documentId);

    await recordAuditEvent({
      actorId: recovered.ownerId,
      action: AUDIT_ACTIONS.DOCUMENT_FAILED,
      targetType: 'KnowledgeDocument',
      targetId: recovered._id,
      targetApplicationId: recovered.documentId,
      metadata: {
        reasonCode: 'STALE_PROCESSING_RECOVERED',
        leaseMs,
      },
    }).catch(() => {});
  }

  if (recoveredDocumentIds.length > 0) {
    logger.warn('rag_stale_processing_recovered', {
      recoveredCount: recoveredDocumentIds.length,
      skippedCount,
      recoveredDocumentIds,
    });
  }

  return {
    scannedCount: candidates.length,
    recoveredCount: recoveredDocumentIds.length,
    skippedCount,
    recoveredDocumentIds,
  };
};

let recoveryTimer = null;
let recoverySweepInFlight = false;

/**
 * Safely reconciles chunk generations after crashes across single or multiple backend instances:
 * 1. Promotes any active-generation chunks still stuck in `staging` (crash after activation).
 * 2. Deletes strictly superseded chunks (`< activeChunkGeneration` or legacy missing gen when activated).
 * 3. Deletes orphaned `staging` chunks that are neither `activeChunkGeneration` nor an active
 *    worker's `stagingChunkGeneration`.
 * Never deletes an active generation or an in-flight worker's staging generation.
 */
export const cleanupOrphanChunkGenerations = async ({ limit = 100 } = {}) => {
  const safeLimit = Math.min(Math.max(Number.parseInt(String(limit), 10) || 100, 1), 500);

  const docs = await KnowledgeDocument.find({
    status: { $ne: DOCUMENT_STATUSES.DELETING },
  })
    .select('_id documentId status activeChunkGeneration stagingChunkGeneration')
    .limit(safeLimit)
    .lean();

  let promotedChunks = 0;
  let deletedChunks = 0;
  let cleanedDocuments = 0;

  for (const doc of docs) {
    const activeGen =
      typeof doc.activeChunkGeneration === 'number' && doc.activeChunkGeneration >= 1
        ? doc.activeChunkGeneration
        : null;
    const protectedGens = [];
    if (activeGen) protectedGens.push(activeGen);
    if (
      doc.status === DOCUMENT_STATUSES.PROCESSING &&
      typeof doc.stagingChunkGeneration === 'number' &&
      doc.stagingChunkGeneration >= 1
    ) {
      protectedGens.push(doc.stagingChunkGeneration);
    }

    let docModified = false;

    // 1. Heal crash between atomic activation and promoting active generation to `ready`
    if (activeGen && doc.status === DOCUMENT_STATUSES.READY) {
      const promoteRes = await DocumentChunk.updateMany(
        {
          documentRef: doc._id,
          chunkGeneration: activeGen,
          documentStatus: 'staging',
        },
        { $set: { documentStatus: 'ready' } }
      );
      if (promoteRes.modifiedCount > 0) {
        promotedChunks += promoteRes.modifiedCount;
        docModified = true;
      }
    }

    // 2. Delete strictly superseded generations (only when a newer activeGeneration exists)
    if (activeGen) {
      const supersededRes = await DocumentChunk.deleteMany(
        buildSupersededGenerationFilter(doc._id, activeGen)
      );
      if (supersededRes.deletedCount > 0) {
        deletedChunks += supersededRes.deletedCount;
        docModified = true;
      }
    }

    // 3. Delete orphaned staging/superseded chunks outside protected generations
    const orphanStagingFilter = {
      documentRef: doc._id,
      documentStatus: { $in: ['staging', 'superseded'] },
      ...(protectedGens.length > 0 ? { chunkGeneration: { $nin: protectedGens } } : {}),
    };
    const orphanRes = await DocumentChunk.deleteMany(orphanStagingFilter);
    if (orphanRes.deletedCount > 0) {
      deletedChunks += orphanRes.deletedCount;
      docModified = true;
    }

    if (docModified) {
      cleanedDocuments += 1;
    }
  }

  return {
    scannedDocuments: docs.length,
    cleanedDocuments,
    promotedChunks,
    deletedChunks,
  };
};

export const startStaleDocumentRecoveryScheduler = ({
  intervalMs = env.ragRecoveryIntervalMs,
} = {}) => {
  if (recoveryTimer) {
    return;
  }

  recoveryTimer = setInterval(async () => {
    if (recoverySweepInFlight) {
      return;
    }
    recoverySweepInFlight = true;
    try {
      await recoverStaleProcessingDocuments();
      await cleanupOrphanChunkGenerations();
    } catch (error) {
      logger.error('rag_stale_recovery_sweep_failed', {
        errorName: error?.name || 'Error',
        errorMessage: error?.message || '',
      });
    } finally {
      recoverySweepInFlight = false;
    }
  }, intervalMs);

  // Allow Node.js process to exit cleanly without being kept alive solely by this timer
  recoveryTimer.unref();
};

export const stopStaleDocumentRecoveryScheduler = () => {
  if (recoveryTimer) {
    clearInterval(recoveryTimer);
    recoveryTimer = null;
  }
};
