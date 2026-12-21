import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PDFDocument, StandardFonts } from 'pdf-lib';

process.env.NODE_ENV = 'test';
process.env.MONGODB_DB_NAME = 'finrisk_ai_test_rag_concurrency';

const buildValidPdf = async (label = 'Concurrency Policy') => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([612, 792]);
  page.drawText(`${label} - Institutional Underwriting Guidelines 2026.`, { x: 50, y: 740, size: 12, font });
  page.drawText('Minimum credit score is 660 and maximum debt-to-income ratio is 42 percent for salaried borrowers.', { x: 50, y: 710, size: 10, font });
  page.drawText('Borrowers requesting amounts above $25,000 must keep six months of verified liquidity reserves.', { x: 50, y: 690, size: 10, font });
  return Buffer.from(await pdf.save());
};

const makeStubEmbeddingService = ({ fail = false, gate = null } = {}) => ({
  model: 'stub-embedding-concurrency',
  dimension: 768,
  embedDocumentChunks: async (chunks) => {
    if (gate) {
      await gate();
    }
    if (fail) {
      throw new Error('Simulated embedding outage');
    }
    return chunks.map(() => new Array(768).fill(0.02));
  },
  embedQuery: async () => new Array(768).fill(0.02),
});

describe('RAG Knowledge Base — Atomic Concurrency & State Locking', () => {
  let connectDatabase;
  let disconnectDatabase;
  let User;
  let KnowledgeDocument;
  let DocumentChunk;
  let AuditLog;
  let uploadAndIngestDocument;
  let reprocessDocument;
  let deleteDocument;
  let recoverStaleProcessingDocuments;
  let cleanupOrphanChunkGenerations;
  let createLeaseHeartbeatController;
  let deriveHeartbeatIntervalMs;
  let searchSimilarChunks;
  let deletePdfFromGridFs;

  let ownerUser;
  let otherUser;

  before(async () => {
    const dbMod = await import('../src/config/database.js');
    connectDatabase = dbMod.connectDatabase;
    disconnectDatabase = dbMod.disconnectDatabase;

    const modelsMod = await import('../src/models/index.js');
    User = modelsMod.User;
    KnowledgeDocument = modelsMod.KnowledgeDocument;
    DocumentChunk = modelsMod.DocumentChunk;
    AuditLog = modelsMod.AuditLog;

    const ragMod = await import('../src/services/rag/documentIngestionService.js');
    uploadAndIngestDocument = ragMod.uploadAndIngestDocument;
    reprocessDocument = ragMod.reprocessDocument;
    deleteDocument = ragMod.deleteDocument;
    recoverStaleProcessingDocuments = ragMod.recoverStaleProcessingDocuments;
    cleanupOrphanChunkGenerations = ragMod.cleanupOrphanChunkGenerations;
    createLeaseHeartbeatController = ragMod.createLeaseHeartbeatController;
    deriveHeartbeatIntervalMs = ragMod.deriveHeartbeatIntervalMs;

    const vsMod = await import('../src/services/rag/vectorSearchService.js');
    searchSimilarChunks = vsMod.searchSimilarChunks;

    const ragStorage = await import('../src/services/rag/gridFsStorage.js');
    deletePdfFromGridFs = ragStorage.deletePdfFromGridFs;

    await connectDatabase();
    await mongoose.connection.db.dropDatabase();

    ownerUser = await User.create({
      fullName: 'RAG Owner Analyst',
      email: 'rag.owner@finrisk.test',
      password: 'StrongPassword123!',
      role: 'analyst',
    });

    otherUser = await User.create({
      fullName: 'RAG Other Analyst',
      email: 'rag.other@finrisk.test',
      password: 'StrongPassword123!',
      role: 'analyst',
    });
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  const seedReadyDoc = async (label) => {
    const buf = await buildValidPdf(label);
    const { document } = await uploadAndIngestDocument({
      file: {
        originalname: `${label.toLowerCase().replace(/\s+/g, '_')}.pdf`,
        mimetype: 'application/pdf',
        buffer: buf,
        size: buf.length,
      },
      title: label,
      category: 'credit_risk_policy',
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
    });
    assert.equal(document.status, 'ready');
    return document;
  };

  it('allows only one of two simultaneous reprocess requests and preserves metadata + chunk counts', async () => {
    const seeded = await seedReadyDoc('Double Reprocess Doc');
    let embedCalls = 0;

    const outcomes = await Promise.allSettled([
      reprocessDocument({
        id: seeded.id,
        user: ownerUser,
        embeddingService: {
          model: 'stub-embedding-concurrency',
          dimension: 768,
          embedDocumentChunks: async (chunks) => {
            embedCalls += 1;
            return chunks.map(() => new Array(768).fill(0.03));
          },
        },
      }),
      reprocessDocument({
        id: seeded.id,
        user: ownerUser,
        embeddingService: {
          model: 'stub-embedding-concurrency',
          dimension: 768,
          embedDocumentChunks: async (chunks) => {
            embedCalls += 1;
            return chunks.map(() => new Array(768).fill(0.03));
          },
        },
      }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');

    assert.equal(fulfilled.length, 1, 'Exactly one reprocess request must win the atomic lock');
    assert.equal(rejected.length, 1, 'Second concurrent reprocess must be rejected');
    assert.equal(rejected[0].reason.statusCode, 409);
    assert.equal(embedCalls, 1, 'Embedding pipeline must execute exactly once');

    const stored = await KnowledgeDocument.findById(seeded.id).lean();
    const chunkCount = await DocumentChunk.countDocuments({ documentRef: seeded.id });
    assert.equal(stored.status, 'ready');
    assert.equal(stored.documentId, seeded.documentId);
    assert.equal(stored.title, 'Double Reprocess Doc');
    assert.equal(stored.chunkCount, chunkCount);
    assert.ok(chunkCount >= 1);
  });

  it('allows only one of two simultaneous delete requests to execute deletion', async () => {
    const seeded = await seedReadyDoc('Double Delete Doc');
    let gridFsDeletes = 0;

    const wrappedDelete = async (fileId) => {
      gridFsDeletes += 1;
      return deletePdfFromGridFs(fileId);
    };

    const outcomes = await Promise.allSettled([
      deleteDocument({ id: seeded.id, user: ownerUser, deletePdfFn: wrappedDelete }),
      deleteDocument({ id: seeded.id, user: ownerUser, deletePdfFn: wrappedDelete }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');

    assert.equal(fulfilled.length, 1, 'Exactly one delete request must execute');
    assert.equal(rejected.length, 1, 'Second concurrent delete must be rejected');
    assert.ok([404, 409].includes(rejected[0].reason.statusCode));
    assert.equal(gridFsDeletes, 1, 'GridFS deletion must execute exactly once');

    const stored = await KnowledgeDocument.findById(seeded.id).lean();
    const chunksLeft = await DocumentChunk.countDocuments({ documentRef: seeded.id });
    assert.equal(stored, null);
    assert.equal(chunksLeft, 0);
  });

  it('rejects delete while reprocessing holds the atomic processing lock', async () => {
    const seeded = await seedReadyDoc('Reprocess Vs Delete Doc');

    let signalEnteredProcessing;
    let releaseProcessing;
    const enteredProcessing = new Promise((resolve) => { signalEnteredProcessing = resolve; });
    const allowFinish = new Promise((resolve) => { releaseProcessing = resolve; });

    const reprocessPromise = reprocessDocument({
      id: seeded.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService({
        gate: async () => {
          signalEnteredProcessing();
          await allowFinish;
        },
      }),
    });

    await enteredProcessing;

    await assert.rejects(
      () => deleteDocument({ id: seeded.id, user: ownerUser }),
      (err) => err.statusCode === 409 && /processing/i.test(err.message)
    );

    releaseProcessing();
    const finished = await reprocessPromise;
    assert.equal(finished.status, 'ready');
    assert.ok(finished.chunkCount >= 1);
  });

  it('rejects reprocess when document is atomically marked deleting', async () => {
    const seeded = await seedReadyDoc('Deleting Vs Reprocess Doc');
    await KnowledgeDocument.updateOne({ _id: seeded.id }, { $set: { status: 'deleting' } });

    await assert.rejects(
      () => reprocessDocument({ id: seeded.id, user: ownerUser, embeddingService: makeStubEmbeddingService() }),
      (err) => err.statusCode === 409 && /deleted|deleting/i.test(err.message)
    );

    // Clean up test doc
    await KnowledgeDocument.updateOne({ _id: seeded.id }, { $set: { status: 'ready' } });
    await deleteDocument({ id: seeded.id, user: ownerUser });
  });

  it('transitions failed reprocess (embedding failure and GridFS read failure) to failed so it never sticks in processing', async () => {
    const seeded = await seedReadyDoc('Failed Reprocess Recovery Doc');

    // Case 1: GridFS read failure
    await assert.rejects(
      () =>
        reprocessDocument({
          id: seeded.id,
          user: ownerUser,
          readPdfFn: async () => {
            throw new Error('Simulated GridFS read failure');
          },
        }),
      /Simulated GridFS read failure/
    );

    let afterReadFail = await KnowledgeDocument.findById(seeded.id).lean();
    assert.equal(afterReadFail.status, 'failed');
    assert.match(afterReadFail.failureReason, /could not be read/i);

    // Case 2: Embedding pipeline failure preserves previous active generation chunks (Fix 10)
    const activeChunksBeforeFail = await DocumentChunk.countDocuments({
      documentRef: seeded.id,
      chunkGeneration: 1,
      documentStatus: 'ready',
    });
    assert.ok(activeChunksBeforeFail >= 1);

    const failedDoc = await reprocessDocument({
      id: seeded.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService({ fail: true }),
    });
    assert.equal(failedDoc.status, 'failed');
    assert.equal(failedDoc.activeChunkGeneration, 1);
    assert.equal(
      await DocumentChunk.countDocuments({ documentRef: seeded.id, chunkGeneration: 1, documentStatus: 'ready' }),
      activeChunksBeforeFail
    );
    assert.equal(
      await DocumentChunk.countDocuments({ documentRef: seeded.id, documentStatus: 'staging' }),
      0
    );

    // Case 3: Retry succeeds cleanly
    const recovered = await reprocessDocument({
      id: seeded.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
    });
    assert.equal(recovered.status, 'ready');
    assert.ok(recovered.chunkCount >= 1);
  });

  it('preserves ownership isolation on reprocess and delete (returns 404 without mutating status)', async () => {
    const seeded = await seedReadyDoc('Ownership Lock Doc');

    await assert.rejects(
      () => reprocessDocument({ id: seeded.id, user: otherUser, embeddingService: makeStubEmbeddingService() }),
      (err) => err.statusCode === 404
    );
    await assert.rejects(
      () => deleteDocument({ id: seeded.id, user: otherUser }),
      (err) => err.statusCode === 404
    );

    const stored = await KnowledgeDocument.findById(seeded.id).lean();
    assert.equal(stored.status, 'ready');
  });

  // ------------------------------------------------------------------
  // Stale processing recovery & distributed lease tests
  // ------------------------------------------------------------------

  it('recovers stale processing records (expired lease and legacy record) without deleting PDF or existing chunks', async () => {
    const expiredDoc = await seedReadyDoc('Stale Expired Lease Doc');
    const legacyDoc = await seedReadyDoc('Stale Legacy Processing Doc');
    const expiredChunksBefore = await DocumentChunk.countDocuments({ documentRef: expiredDoc.id });
    assert.ok(expiredChunksBefore >= 1);

    const pastStart = new Date(Date.now() - 20 * 60 * 1000);
    const pastLease = new Date(Date.now() - 5 * 60 * 1000);

    await KnowledgeDocument.updateOne(
      { _id: expiredDoc.id },
      {
        $set: {
          status: 'processing',
          processingStartedAt: pastStart,
          processingLeaseUntil: pastLease,
          processingWorkerId: 'crashed-pid-1234',
        },
      }
    );

    // Simulate a legacy processing doc created before lease fields existed
    await KnowledgeDocument.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(legacyDoc.id) },
      {
        $set: {
          status: 'processing',
          processingStartedAt: null,
          processingLeaseUntil: null,
          processingWorkerId: null,
          updatedAt: pastStart,
        },
      }
    );

    const summary = await recoverStaleProcessingDocuments({
      now: new Date(),
      leaseMs: 10 * 60 * 1000,
    });

    assert.ok(summary.recoveredCount >= 2);
    assert.ok(summary.recoveredDocumentIds.includes(expiredDoc.documentId));
    assert.ok(summary.recoveredDocumentIds.includes(legacyDoc.documentId));

    const recoveredExpired = await KnowledgeDocument.findById(expiredDoc.id).lean();
    assert.equal(recoveredExpired.status, 'failed');
    assert.equal(recoveredExpired.processingStartedAt, null);
    assert.equal(recoveredExpired.processingLeaseUntil, null);
    assert.equal(recoveredExpired.processingWorkerId, null);
    assert.match(recoveredExpired.failureReason, /stale processing lease/i);

    // Existing valid chunks and GridFS PDF reference must be preserved during recovery
    assert.equal(
      await DocumentChunk.countDocuments({ documentRef: expiredDoc.id }),
      expiredChunksBefore
    );
    assert.ok(recoveredExpired.gridFsFileId);

    // Recovered document can be reprocessed cleanly back to ready
    const reprocessed = await reprocessDocument({
      id: expiredDoc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
    });
    assert.equal(reprocessed.status, 'ready');
    assert.equal(reprocessed.processingStartedAt, null);
    assert.ok(reprocessed.chunkCount >= 1);
  });

  it('does not reset recently started or actively running processing jobs', async () => {
    const activeDoc = await seedReadyDoc('Active Processing Lease Doc');

    let signalEntered;
    let release;
    const entered = new Promise((resolve) => { signalEntered = resolve; });
    const allowFinish = new Promise((resolve) => { release = resolve; });

    const reprocessPromise = reprocessDocument({
      id: activeDoc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService({
        gate: async () => {
          signalEntered();
          await allowFinish;
        },
      }),
    });

    await entered;

    const midFlight = await KnowledgeDocument.findById(activeDoc.id).lean();
    assert.equal(midFlight.status, 'processing');
    assert.ok(midFlight.processingStartedAt instanceof Date);
    assert.ok(midFlight.processingLeaseUntil instanceof Date);
    assert.ok(midFlight.processingLeaseUntil.getTime() > Date.now());
    assert.ok(midFlight.processingWorkerId);

    const summary = await recoverStaleProcessingDocuments({
      now: new Date(),
      leaseMs: 10 * 60 * 1000,
    });
    assert.ok(!summary.recoveredDocumentIds.includes(activeDoc.documentId));

    const stillActive = await KnowledgeDocument.findById(activeDoc.id).lean();
    assert.equal(stillActive.status, 'processing');

    release();
    const completed = await reprocessPromise;
    assert.equal(completed.status, 'ready');
    assert.equal(completed.processingStartedAt, null);
    const afterDone = await KnowledgeDocument.findById(activeDoc.id).lean();
    assert.equal(afterDone.processingLeaseUntil, null);
    assert.equal(afterDone.processingWorkerId, null);
  });

  it('never recovers a document whose status is deleting', async () => {
    const deletingDoc = await seedReadyDoc('Deleting Not Recovered Doc');
    const pastStart = new Date(Date.now() - 30 * 60 * 1000);
    const pastLease = new Date(Date.now() - 20 * 60 * 1000);

    await KnowledgeDocument.updateOne(
      { _id: deletingDoc.id },
      {
        $set: {
          status: 'deleting',
          processingStartedAt: pastStart,
          processingLeaseUntil: pastLease,
          processingWorkerId: 'old-worker',
        },
      }
    );

    const summary = await recoverStaleProcessingDocuments({
      now: new Date(),
      leaseMs: 10 * 60 * 1000,
    });
    assert.ok(!summary.recoveredDocumentIds.includes(deletingDoc.documentId));

    const stored = await KnowledgeDocument.findById(deletingDoc.id).lean();
    assert.equal(stored.status, 'deleting');

    // Clean up test doc
    await KnowledgeDocument.updateOne({ _id: deletingDoc.id }, { $set: { status: 'ready' } });
    await deleteDocument({ id: deletingDoc.id, user: ownerUser });
  });

  it('ensures two simultaneous recovery workers recover the same stale record exactly once', async () => {
    const raceDoc = await seedReadyDoc('Dual Recovery Worker Doc');
    const pastStart = new Date(Date.now() - 25 * 60 * 1000);
    const pastLease = new Date(Date.now() - 10 * 60 * 1000);

    await KnowledgeDocument.updateOne(
      { _id: raceDoc.id },
      {
        $set: {
          status: 'processing',
          processingStartedAt: pastStart,
          processingLeaseUntil: pastLease,
          processingWorkerId: 'crashed-pid-9999',
        },
      }
    );

    const now = new Date();
    const [w1, w2] = await Promise.all([
      recoverStaleProcessingDocuments({ now, leaseMs: 10 * 60 * 1000 }),
      recoverStaleProcessingDocuments({ now, leaseMs: 10 * 60 * 1000 }),
    ]);

    const recoveredMatches = [
      ...w1.recoveredDocumentIds,
      ...w2.recoveredDocumentIds,
    ].filter((docId) => docId === raceDoc.documentId);

    assert.equal(recoveredMatches.length, 1, 'Exactly one recovery worker must transition the record');

    const stored = await KnowledgeDocument.findById(raceDoc.id).lean();
    assert.equal(stored.status, 'failed');
    assert.equal(stored.processingLeaseUntil, null);
    assert.equal(stored.processingWorkerId, null);

    const recoveryAudits = await AuditLog.countDocuments({
      targetId: new mongoose.Types.ObjectId(raceDoc.id),
      'metadata.reasonCode': 'STALE_PROCESSING_RECOVERED',
    });
    assert.equal(recoveryAudits, 1, 'Exactly one recovery audit event must be written');
  });

  it('prevents a stale worker that lost its lease from overwriting a recovered and reprocessed document', async () => {
    const fencedDoc = await seedReadyDoc('Lease Fencing Doc');

    let signalEntered;
    let releaseStaleWorker;
    const entered = new Promise((resolve) => { signalEntered = resolve; });
    const allowStaleFinish = new Promise((resolve) => { releaseStaleWorker = resolve; });

    const staleWorkerPromise = reprocessDocument({
      id: fencedDoc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService({
        gate: async () => {
          signalEntered();
          await allowStaleFinish;
        },
      }),
    });

    await entered;

    // Force-expire the stalled worker's lease, recover it, and reprocess with a fresh worker
    await KnowledgeDocument.updateOne(
      { _id: fencedDoc.id },
      { $set: { processingLeaseUntil: new Date(Date.now() - 1000) } }
    );
    const recovery = await recoverStaleProcessingDocuments({ now: new Date() });
    assert.ok(recovery.recoveredDocumentIds.includes(fencedDoc.documentId));

    const freshWinner = await reprocessDocument({
      id: fencedDoc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
    });
    assert.equal(freshWinner.status, 'ready');
    const chunksAfterWinner = await DocumentChunk.countDocuments({ documentRef: fencedDoc.id });
    assert.ok(chunksAfterWinner >= 1);

    // Now wake up the stale worker — it must fail with 409 without wiping winner's chunks or status
    releaseStaleWorker();
    await assert.rejects(
      () => staleWorkerPromise,
      (err) => err.statusCode === 409 && /lease/i.test(err.message)
    );

    const finalDoc = await KnowledgeDocument.findById(fencedDoc.id).lean();
    assert.equal(finalDoc.status, 'ready');
    assert.equal(
      await DocumentChunk.countDocuments({ documentRef: fencedDoc.id }),
      chunksAfterWinner
    );
  });

  // ------------------------------------------------------------------
  // Processing lease heartbeat & non-overlapping renewal tests
  // ------------------------------------------------------------------

  it('renews lease while actively processing, blocks stale recovery, and stops heartbeat on success', async () => {
    assert.equal(deriveHeartbeatIntervalMs(600000), 200000);

    const doc = await seedReadyDoc('Heartbeat Active Renewal Doc');
    let capturedHeartbeat = null;
    let signalEntered;
    let releaseJob;
    const entered = new Promise((resolve) => { signalEntered = resolve; });
    const allowFinish = new Promise((resolve) => { releaseJob = resolve; });

    const jobPromise = reprocessDocument({
      id: doc.id,
      user: ownerUser,
      leaseMs: 60000,
      heartbeatIntervalMs: 60000, // manual deterministic beat() calls; no flaky timer sleep
      onHeartbeatCreated: (hb) => {
        capturedHeartbeat = hb;
      },
      embeddingService: makeStubEmbeddingService({
        gate: async () => {
          signalEntered();
          await allowFinish;
        },
      }),
    });

    await entered;
    assert.ok(capturedHeartbeat);
    assert.equal(capturedHeartbeat.isRunning(), true);

    // Backdate lease slightly inside DB (still unexpired relative to now? simulate near-expiry)
    const initialLease = new Date(Date.now() + 1000);
    await KnowledgeDocument.updateOne(
      { _id: doc.id },
      { $set: { processingLeaseUntil: initialLease } }
    );

    // Trigger deterministic heartbeat renewal before expiry
    const beatResult = await capturedHeartbeat.beat();
    assert.equal(beatResult.executed, true);
    assert.equal(beatResult.ownershipLost, false);
    assert.equal(capturedHeartbeat.getRenewalCount(), 1);

    const renewedDoc = await KnowledgeDocument.findById(doc.id).lean();
    assert.ok(renewedDoc.processingLeaseUntil.getTime() > initialLease.getTime() + 30000);

    // Stale recovery must NOT mark the actively heartbeating job as failed
    const recoverySummary = await recoverStaleProcessingDocuments({
      now: new Date(Date.now() + 5000),
      leaseMs: 60000,
    });
    assert.ok(!recoverySummary.recoveredDocumentIds.includes(doc.documentId));
    assert.equal((await KnowledgeDocument.findById(doc.id).lean()).status, 'processing');

    releaseJob();
    const completed = await jobPromise;
    assert.equal(completed.status, 'ready');
    assert.equal(capturedHeartbeat.isRunning(), false);

    // Calling beat() after completion must be a no-op
    const postBeat = await capturedHeartbeat.beat();
    assert.equal(postBeat.executed, false);
    assert.equal(postBeat.skipped, true);
    assert.equal(capturedHeartbeat.getRenewalCount(), 1);
  });

  it('prevents a worker whose heartbeat detected ownership loss from modifying chunks or terminal state', async () => {
    const doc = await seedReadyDoc('Heartbeat Ownership Loss Doc');
    let capturedHeartbeat = null;
    let signalEntered;
    let releaseStale;
    const entered = new Promise((resolve) => { signalEntered = resolve; });
    const allowStale = new Promise((resolve) => { releaseStale = resolve; });

    const stalePromise = reprocessDocument({
      id: doc.id,
      user: ownerUser,
      leaseMs: 60000,
      heartbeatIntervalMs: 60000,
      onHeartbeatCreated: (hb) => {
        capturedHeartbeat = hb;
      },
      embeddingService: makeStubEmbeddingService({
        gate: async () => {
          signalEntered();
          await allowStale;
        },
      }),
    });

    await entered;
    assert.ok(capturedHeartbeat);

    // Simulate another worker claiming ownership after expiry + recovery
    await KnowledgeDocument.updateOne(
      { _id: doc.id },
      { $set: { processingLeaseUntil: new Date(Date.now() - 1000) } }
    );
    await recoverStaleProcessingDocuments({ now: new Date() });
    const winner = await reprocessDocument({
      id: doc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
    });
    assert.equal(winner.status, 'ready');
    const winnerChunkIds = (
      await DocumentChunk.find({ documentRef: doc.id }).select('chunkId _id').lean()
    ).map((c) => c._id.toString());

    // Heartbeat must detect ownership loss immediately and stop itself
    const lostBeat = await capturedHeartbeat.beat();
    assert.equal(lostBeat.ownershipLost, true);
    assert.equal(capturedHeartbeat.isOwnershipLost(), true);
    assert.equal(capturedHeartbeat.isRunning(), false);

    // Waking up the stale worker must abort with 409 without touching winner's chunks
    releaseStale();
    await assert.rejects(
      () => stalePromise,
      (err) => err.statusCode === 409 && /lease/i.test(err.message)
    );

    const finalDoc = await KnowledgeDocument.findById(doc.id).lean();
    assert.equal(finalDoc.status, 'ready');
    const afterChunkIds = (
      await DocumentChunk.find({ documentRef: doc.id }).select('chunkId _id').lean()
    ).map((c) => c._id.toString());
    assert.deepEqual(afterChunkIds, winnerChunkIds);
  });

  it('stops heartbeat cleanly after embedding failure and after GridFS read failure', async () => {
    const doc = await seedReadyDoc('Heartbeat Failure Stop Doc');

    // Case 1: Embedding failure
    let embedHeartbeat = null;
    const failed = await reprocessDocument({
      id: doc.id,
      user: ownerUser,
      leaseMs: 60000,
      heartbeatIntervalMs: 60000,
      onHeartbeatCreated: (hb) => {
        embedHeartbeat = hb;
      },
      embeddingService: makeStubEmbeddingService({ fail: true }),
    });
    assert.equal(failed.status, 'failed');
    assert.ok(embedHeartbeat);
    assert.equal(embedHeartbeat.isRunning(), false);

    // Case 2: GridFS read failure preserves original error and stops heartbeat
    let readHeartbeat = null;
    await assert.rejects(
      () =>
        reprocessDocument({
          id: doc.id,
          user: ownerUser,
          leaseMs: 60000,
          heartbeatIntervalMs: 60000,
          onHeartbeatCreated: (hb) => {
            readHeartbeat = hb;
          },
          readPdfFn: async () => {
            throw new Error('GridFS read boom');
          },
        }),
      /GridFS read boom/
    );
    assert.ok(readHeartbeat);
    assert.equal(readHeartbeat.isRunning(), false);
    assert.equal((await KnowledgeDocument.findById(doc.id).lean()).status, 'failed');
  });

  it('prevents overlapping heartbeat DB calls and tolerates transient DB errors', async () => {
    let inFlightCount = 0;
    let maxConcurrent = 0;
    let renewCalls = 0;
    let releaseFirstBeat;
    const firstBeatGate = new Promise((resolve) => { releaseFirstBeat = resolve; });

    const hb = createLeaseHeartbeatController({
      documentId: new mongoose.Types.ObjectId(),
      workerId: 'worker-overlap-test',
      leaseMs: 60000,
      heartbeatIntervalMs: 60000,
      renewFn: async () => {
        renewCalls += 1;
        inFlightCount += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlightCount);
        try {
          if (renewCalls === 1) {
            await firstBeatGate;
            return { ok: true };
          }
          if (renewCalls === 2) {
            throw new Error('Transient network blip');
          }
          return { ok: true };
        } finally {
          inFlightCount -= 1;
        }
      },
    });

    // Fire 3 concurrent beats while the 1st is blocked in flight
    const p1 = hb.beat();
    const p2 = hb.beat();
    const p3 = hb.beat();
    releaseFirstBeat();

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(maxConcurrent, 1);
    assert.equal(renewCalls, 1);
    assert.equal(r1.executed, true);
    assert.equal(r2.skipped, true);
    assert.equal(r3.skipped, true);
    assert.equal(hb.getRenewalCount(), 1);

    // Transient failure must NOT mark ownership lost
    const transient = await hb.beat();
    assert.equal(transient.executed, true);
    assert.equal(transient.ownershipLost, false);
    assert.equal(hb.isOwnershipLost(), false);
    assert.match(hb.getLastTransientError().message, /Transient network blip/);

    // Subsequent beat succeeds cleanly
    const recovered = await hb.beat();
    assert.equal(recovered.executed, true);
    assert.equal(recovered.ownershipLost, false);
    assert.equal(hb.getRenewalCount(), 2);
    assert.equal(hb.getLastTransientError(), null);
  });

  // ------------------------------------------------------------------
  // Fix 10: Crash-safe generation-versioned atomic chunk replacement
  // ------------------------------------------------------------------

  it('replaces chunks atomically using monotonically increasing generations and cleans superseded gen', async () => {
    const doc = await seedReadyDoc('Generation Replacement Doc');
    assert.equal(doc.activeChunkGeneration, 1);
    const gen1Chunks = await DocumentChunk.find({ documentRef: doc.id }).lean();
    assert.ok(gen1Chunks.length >= 1);
    assert.ok(gen1Chunks.every((c) => c.chunkGeneration === 1 && c.documentStatus === 'ready'));
    assert.ok(gen1Chunks[0].chunkId.includes('-G1-'));

    const updated = await reprocessDocument({
      id: doc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
    });
    assert.equal(updated.status, 'ready');
    assert.equal(updated.activeChunkGeneration, 2);

    const allChunks = await DocumentChunk.find({ documentRef: doc.id }).lean();
    assert.equal(allChunks.length, updated.chunkCount);
    assert.ok(allChunks.every((c) => c.chunkGeneration === 2 && c.documentStatus === 'ready'));
    assert.ok(allChunks[0].chunkId.includes('-G2-'));
    assert.equal(await DocumentChunk.countDocuments({ documentRef: doc.id, chunkGeneration: 1 }), 0);
  });

  it('preserves old active generation when staging chunk insertion fails', async () => {
    const doc = await seedReadyDoc('Failed Insert Preserves Active Doc');
    const gen1Ids = (await DocumentChunk.find({ documentRef: doc.id }).select('_id').lean()).map(
      (c) => c._id.toString()
    );
    assert.ok(gen1Ids.length >= 1);

    const result = await reprocessDocument({
      id: doc.id,
      user: ownerUser,
      embeddingService: makeStubEmbeddingService(),
      insertChunksFn: async () => {
        throw new Error('Simulated insertMany failure');
      },
    });
    assert.equal(result.status, 'failed');
    assert.equal(result.activeChunkGeneration, 1);
    assert.equal(result.chunkCount, gen1Ids.length);

    const remaining = await DocumentChunk.find({ documentRef: doc.id }).lean();
    assert.deepEqual(
      remaining.map((c) => c._id.toString()),
      gen1Ids
    );
    assert.ok(remaining.every((c) => c.documentStatus === 'ready' && c.chunkGeneration === 1));
  });

  it('keeps old active generation intact on crash after staging insert but before activation', async () => {
    const doc = await seedReadyDoc('Crash Before Activation Doc');
    const gen1Count = await DocumentChunk.countDocuments({ documentRef: doc.id, chunkGeneration: 1 });

    let capturedStagedCount = 0;
    await assert.rejects(
      () =>
        reprocessDocument({
          id: doc.id,
          user: ownerUser,
          embeddingService: makeStubEmbeddingService(),
          beforeActivateFn: async ({ stagingGeneration, stagedCount }) => {
            capturedStagedCount = stagedCount;
            const liveDoc = await KnowledgeDocument.findById(doc.id).lean();
            assert.equal(liveDoc.activeChunkGeneration, 1);
            assert.equal(liveDoc.stagingChunkGeneration, stagingGeneration);
            assert.equal(
              await DocumentChunk.countDocuments({
                documentRef: doc.id,
                chunkGeneration: stagingGeneration,
                documentStatus: 'staging',
              }),
              stagedCount
            );
            assert.equal(
              await DocumentChunk.countDocuments({
                documentRef: doc.id,
                chunkGeneration: 1,
                documentStatus: 'ready',
              }),
              gen1Count
            );
            await KnowledgeDocument.updateOne(
              { _id: doc.id },
              { $set: { processingLeaseUntil: new Date(Date.now() - 1000) } }
            );
            await recoverStaleProcessingDocuments({ now: new Date() });
            throw new Error('Simulated SIGKILL before activation');
          },
        }),
      /lease expired/i
    );

    assert.ok(capturedStagedCount >= 1);
    const cleanup = await cleanupOrphanChunkGenerations();
    assert.ok(cleanup.deletedChunks >= capturedStagedCount);

    const finalDoc = await KnowledgeDocument.findById(doc.id).lean();
    assert.equal(finalDoc.activeChunkGeneration, 1);
    assert.equal(
      await DocumentChunk.countDocuments({ documentRef: doc.id, chunkGeneration: 1, documentStatus: 'ready' }),
      gen1Count
    );
    assert.equal(await DocumentChunk.countDocuments({ documentRef: doc.id, chunkGeneration: 2 }), 0);
  });

  it('recovers cleanly after crash following activation but before old-generation cleanup', async () => {
    const doc = await seedReadyDoc('Crash After Activation Doc');
    const objId = new mongoose.Types.ObjectId(doc.id);

    const gen1Sample = await DocumentChunk.findOne({ documentRef: objId, chunkGeneration: 1 }).lean();
    await DocumentChunk.create({
      ...gen1Sample,
      _id: new mongoose.Types.ObjectId(),
      chunkId: `${doc.documentId}-G2-C0001`,
      chunkGeneration: 2,
      documentStatus: 'staging',
      text: 'Generation 2 activated content',
    });
    await KnowledgeDocument.updateOne(
      { _id: objId },
      { $set: { activeChunkGeneration: 2, status: 'ready', stagingChunkGeneration: null, chunkCount: 1 } }
    );

    const cleanup = await cleanupOrphanChunkGenerations();
    assert.ok(cleanup.promotedChunks >= 1);
    assert.ok(cleanup.deletedChunks >= 1);

    const remaining = await DocumentChunk.find({ documentRef: objId }).lean();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].chunkGeneration, 2);
    assert.equal(remaining[0].documentStatus, 'ready');

    const secondRun = await cleanupOrphanChunkGenerations();
    assert.equal(secondRun.deletedChunks, 0);
    assert.equal(await DocumentChunk.countDocuments({ documentRef: objId, chunkGeneration: 2 }), 1);
  });

  it('never allows a stale worker to activate its generation or overwrite active chunks', async () => {
    const doc = await seedReadyDoc('Stale Activate Fence Doc');
    let winnerGen = null;

    await assert.rejects(
      () =>
        reprocessDocument({
          id: doc.id,
          user: ownerUser,
          embeddingService: makeStubEmbeddingService(),
          beforeActivateFn: async () => {
            await KnowledgeDocument.updateOne(
              { _id: doc.id },
              { $set: { processingLeaseUntil: new Date(Date.now() - 1000) } }
            );
            await recoverStaleProcessingDocuments({ now: new Date() });
            const winner = await reprocessDocument({
              id: doc.id,
              user: ownerUser,
              embeddingService: makeStubEmbeddingService(),
            });
            winnerGen = winner.activeChunkGeneration;
            assert.equal(winnerGen, 3);
          },
        }),
      (err) => err.statusCode === 409 && /lease/i.test(err.message)
    );

    const live = await KnowledgeDocument.findById(doc.id).lean();
    assert.equal(live.status, 'ready');
    assert.equal(live.activeChunkGeneration, 3);

    await cleanupOrphanChunkGenerations();
    const chunks = await DocumentChunk.find({ documentRef: doc.id }).lean();
    assert.ok(chunks.length >= 1);
    assert.ok(chunks.every((c) => c.chunkGeneration === 3 && c.documentStatus === 'ready'));
  });

  it('filters retrieval pipeline to active generation only while preserving pre-filters and legacy compatibility', async () => {
    let capturedPipeline = null;
    const origAggregate = DocumentChunk.aggregate;
    DocumentChunk.aggregate = async (pipeline) => {
      capturedPipeline = pipeline;
      return [{ chunkId: 'KD-2026-000001-G2-C0001', chunkGeneration: 2, score: 0.91 }];
    };

    try {
      const fakeOwner = new mongoose.Types.ObjectId();
      const fakeDoc = new mongoose.Types.ObjectId();
      const results = await searchSimilarChunks({
        queryVector: new Array(768).fill(0.01),
        ownerId: fakeOwner,
        documentRef: fakeDoc,
        topK: 5,
        embeddingModel: 'stub-embedding-concurrency',
      });
      assert.equal(results.length, 1);
      assert.ok(Array.isArray(capturedPipeline));

      const vsStage = capturedPipeline[0].$vectorSearch;
      assert.equal(vsStage.filter.documentStatus, 'ready');
      assert.equal(vsStage.filter.ownerId.toString(), fakeOwner.toString());
      assert.equal(vsStage.filter.documentRef.toString(), fakeDoc.toString());

      const lookupStage = capturedPipeline.find((s) => s.$lookup);
      assert.equal(lookupStage.$lookup.from, 'knowledge_documents');

      const matchStage = capturedPipeline.find((s) => s.$match && s.$match.$expr);
      assert.ok(matchStage, 'Pipeline must filter chunks to activeChunkGeneration via $expr');
      assert.deepEqual(matchStage.$match['_docMeta.status'], { $ne: 'deleting' });
      const exprJson = JSON.stringify(matchStage.$match.$expr);
      assert.ok(exprJson.includes('activeChunkGeneration'));
      assert.ok(exprJson.includes('missing'));
    } finally {
      DocumentChunk.aggregate = origAggregate;
    }
  });

  it('protects in-flight staging chunks and active chunks during orphan cleanup', async () => {
    const activeDoc = await seedReadyDoc('Cleanup Protects Active Staging Doc');
    const objId = new mongoose.Types.ObjectId(activeDoc.id);
    const sample = await DocumentChunk.findOne({ documentRef: objId }).lean();

    await KnowledgeDocument.updateOne(
      { _id: objId },
      { $set: { status: 'processing', stagingChunkGeneration: 2, lastChunkGeneration: 2 } }
    );
    await DocumentChunk.create({
      ...sample,
      _id: new mongoose.Types.ObjectId(),
      chunkId: `${activeDoc.documentId}-G2-C0001`,
      chunkGeneration: 2,
      documentStatus: 'staging',
    });

    await cleanupOrphanChunkGenerations();

    assert.ok((await DocumentChunk.countDocuments({ documentRef: objId, chunkGeneration: 1 })) >= 1);
    assert.equal(await DocumentChunk.countDocuments({ documentRef: objId, chunkGeneration: 2 }), 1);

    await KnowledgeDocument.updateOne(
      { _id: objId },
      { $set: { status: 'ready', stagingChunkGeneration: null } }
    );
    await cleanupOrphanChunkGenerations();
    assert.equal(await DocumentChunk.countDocuments({ documentRef: objId, chunkGeneration: 2 }), 0);
    assert.ok((await DocumentChunk.countDocuments({ documentRef: objId, chunkGeneration: 1 })) >= 1);
  });
});
