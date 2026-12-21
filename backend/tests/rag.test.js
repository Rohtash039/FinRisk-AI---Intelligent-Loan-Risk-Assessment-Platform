import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';

process.env.NODE_ENV = 'test';

const TEST_DB_NAME = 'finrisk_ai_test_phase5';
process.env.MONGODB_DB_NAME = TEST_DB_NAME;

const { default: app } = await import('../src/app.js');
const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { validateAuthEnv } = await import('../src/config/env.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { KnowledgeDocument } = await import('../src/models/KnowledgeDocument.js');
const { DocumentChunk } = await import('../src/models/DocumentChunk.js');
const { Counter } = await import('../src/models/Counter.js');
const { AuditLog } = await import('../src/models/AuditLog.js');
const {
  sanitizeOriginalFilename,
  validateUploadedPdf,
} = await import('../src/services/rag/pdfValidation.js');
const { extractPdfPages, PdfExtractionError } = await import('../src/services/rag/pdfExtractor.js');
const { chunkExtractedPages } = await import('../src/services/rag/chunkingService.js');
const {
  createEmbeddingService,
  validateEmbeddingVector,
} = await import('../src/services/rag/embeddingService.js');
const {
  checkVectorIndexReadiness,
  searchSimilarChunks,
} = await import('../src/services/rag/vectorSearchService.js');
const {
  deleteDocument,
  getDocumentById,
  searchKnowledgeBase,
  uploadAndIngestDocument,
} = await import('../src/services/rag/documentIngestionService.js');

const PASSWORD = 'Str0ng!Password#2026';

const createRealPdfBuffer = async (pagesText) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const lines of pagesText) {
    const page = doc.addPage([600, 800]);
    let y = 740;
    for (const line of lines) {
      page.drawText(line, { x: 50, y, size: 11, font });
      y -= 18;
    }
  }

  return Buffer.from(await doc.save());
};

const makeStubEmbeddingService = (dimension = 768) => {
  let embedCalls = 0;
  return {
    getCalls: () => embedCalls,
    ...createEmbeddingService({
      model: 'gemini-embedding-001',
      dimension,
      maxRetries: 1,
      retryBaseDelayMs: 5,
      client: {
        models: {
          embedContent: async ({ contents }) => {
            embedCalls += 1;
            const seed = contents.length % 17;
            const values = Array.from({ length: dimension }, (_, i) =>
              Number(((Math.sin(i + seed) + 1) / 100).toFixed(6))
            );
            return { embeddings: [{ values }] };
          },
        },
      },
    }),
  };
};

describe('FinRisk AI Phase 5 — RAG Foundation (PDF, Chunking, Embeddings, Vector Search)', () => {
  let analyst1;
  let analyst2;
  let adminUser;
  let analyst1Agent;
  let analyst2Agent;
  let adminAgent;

  before(async () => {
    validateAuthEnv();
    await connectDatabase();
    assert.equal(mongoose.connection.name, TEST_DB_NAME);

    await Promise.all([
      User.deleteMany({}),
      KnowledgeDocument.deleteMany({}),
      DocumentChunk.deleteMany({}),
      Counter.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);

    analyst1 = await User.create({
      fullName: 'RAG Analyst One',
      email: 'rag1@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ANALYST,
    });
    analyst2 = await User.create({
      fullName: 'RAG Analyst Two',
      email: 'rag2@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ANALYST,
    });
    adminUser = await User.create({
      fullName: 'RAG Admin',
      email: 'ragadmin@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ADMIN,
    });

    analyst1Agent = request.agent(app);
    analyst2Agent = request.agent(app);
    adminAgent = request.agent(app);

    await analyst1Agent.post('/api/v1/auth/login').send({ email: analyst1.email, password: PASSWORD }).expect(200);
    await analyst2Agent.post('/api/v1/auth/login').send({ email: analyst2.email, password: PASSWORD }).expect(200);
    await adminAgent.post('/api/v1/auth/login').send({ email: adminUser.email, password: PASSWORD }).expect(200);
  });

  after(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('validates PDF MIME, extension, magic bytes, empty buffer, and path traversal filenames', () => {
    assert.equal(sanitizeOriginalFilename('../../etc/../../secret policy.pdf'), 'secret policy.pdf');

    assert.throws(() => validateUploadedPdf(null), /attach a PDF/i);
    assert.throws(
      () => validateUploadedPdf({ originalname: 'empty.pdf', mimetype: 'application/pdf', buffer: Buffer.alloc(0) }),
      /empty/i
    );
    assert.throws(
      () => validateUploadedPdf({ originalname: 'bad.txt', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-1.7') }),
      /extension/i
    );
    assert.throws(
      () => validateUploadedPdf({ originalname: 'bad.pdf', mimetype: 'text/plain', buffer: Buffer.from('%PDF-1.7') }),
      /MIME/i
    );
    assert.throws(
      () => validateUploadedPdf({ originalname: 'fake.pdf', mimetype: 'application/pdf', buffer: Buffer.from('NOT_A_PDF') }),
      /signature/i
    );

    const valid = validateUploadedPdf({
      originalname: 'policy.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7 content'),
    });
    assert.equal(valid.safeFilename, 'policy.pdf');
    assert.equal(valid.sha256Hash.length, 64);
  });

  it('extracts multi-page text with page numbers, strips repeated headers/footers, and rejects malformed/scanned PDFs', async () => {
    const validPdf = await createRealPdfBuffer([
      [
        'FinRisk Internal Credit Header',
        '1. UNDERWRITING POLICY',
        'Borrowers seeking unsecured business loans must maintain a minimum credit score of 680.',
        'Debt-to-income ratio should not exceed 40 percent without senior committee approval.',
        'Confidential Footer',
      ],
      [
        'FinRisk Internal Credit Header',
        '2. COLLATERAL GUIDELINES',
        'Secured term facilities above 100000 USD require documented asset valuation reports.',
        'Loan terms may span between 6 and 120 months depending on repayment capacity.',
        'Confidential Footer',
      ],
      [
        'FinRisk Internal Credit Header',
        '3. DELINQUENCY ESCALATION',
        'Accounts with two or more recent 30-day delinquencies require manual analyst review.',
        'All underwriting exceptions must be recorded with supporting policy references.',
        'Confidential Footer',
      ],
    ]);

    const extracted = await extractPdfPages(validPdf);
    assert.equal(extracted.pageCount, 3);
    assert.equal(extracted.pages[0].pageNumber, 1);
    assert.match(extracted.pages[0].text, /minimum credit score of 680/i);
    assert.equal(extracted.pages[0].text.includes('FinRisk Internal Credit Header'), false);
    assert.equal(extracted.pages[1].pageNumber, 2);
    assert.match(extracted.pages[1].sectionTitle, /COLLATERAL GUIDELINES/i);

    // Malformed PDF rejected
    await assert.rejects(
      () => extractPdfPages(Buffer.from('%PDF-1.7 corrupted garbage data')),
      (err) => err instanceof PdfExtractionError && err.code === 'MALFORMED_PDF'
    );

    // Scanned/empty PDF (valid structure, blank page) rejected with OCR message
    const blankPdf = await createRealPdfBuffer([['']]);
    await assert.rejects(
      () => extractPdfPages(blankPdf),
      (err) => err instanceof PdfExtractionError && err.isScannedPdf === true && /OCR/i.test(err.message)
    );
  });

  it('chunks extracted pages with overlap, boundaries, metadata, and empty-text safety', () => {
    assert.deepEqual(chunkExtractedPages({ pages: [], documentId: 'KD-2026-000001' }), []);

    const chunks = chunkExtractedPages({
      documentId: 'KD-2026-000001',
      chunkSize: 220,
      chunkOverlap: 40,
      pages: [
        {
          pageNumber: 1,
          sectionTitle: '1. Credit Criteria',
          text: 'Borrowers must submit audited income statements for the last two fiscal years. Debt service coverage ratio must exceed 1.25 for commercial credit facilities. Collateral haircuts apply based on asset liquidity class.',
        },
        {
          pageNumber: 2,
          sectionTitle: '2. Exceptions Policy',
          text: 'Any policy exception requires written sign-off from the Chief Credit Officer and documented compensating risk factors.',
        },
      ],
    });

    assert.ok(chunks.length >= 2);
    assert.equal(chunks[0].chunkId, 'KD-2026-000001-C0001');
    assert.equal(chunks[0].pageStart, 1);
    assert.ok(chunks.every((c) => c.text.length <= 220));
    assert.ok(chunks.some((c) => c.pageEnd === 2));
  });

  it('validates embedding vectors, retries transient 429s, times out cleanly, and does not retry permanent 401 errors', async () => {
    assert.throws(() => validateEmbeddingVector([], 4), /empty/i);
    assert.throws(() => validateEmbeddingVector([0.1, 0.2], 4), /dimension mismatch/i);
    assert.throws(() => validateEmbeddingVector([0.1, NaN, 0.3, 0.4], 4), /non-finite/i);

    // Retry succeeds on transient 429
    let transientAttempts = 0;
    const retrySvc = createEmbeddingService({
      dimension: 3,
      maxRetries: 2,
      retryBaseDelayMs: 5,
      client: {
        models: {
          embedContent: async () => {
            transientAttempts += 1;
            if (transientAttempts === 1) {
              const err = new Error('429 Resource Exhausted');
              err.status = 429;
              throw err;
            }
            return { embeddings: [{ values: [0.1, 0.2, 0.3] }] };
          },
        },
      },
    });
    const vec = await retrySvc.embedQuery('credit limit policy');
    assert.deepEqual(vec, [0.1, 0.2, 0.3]);
    assert.equal(transientAttempts, 2);

    // Permanent 401 must NOT retry
    let authAttempts = 0;
    const authFailSvc = createEmbeddingService({
      dimension: 3,
      maxRetries: 3,
      retryBaseDelayMs: 5,
      client: {
        models: {
          embedContent: async () => {
            authAttempts += 1;
            const err = new Error('API key not valid');
            err.status = 401;
            throw err;
          },
        },
      },
    });
    await assert.rejects(() => authFailSvc.embedQuery('test'), /authentication failed/i);
    assert.equal(authAttempts, 1);

    // Timeout
    const timeoutSvc = createEmbeddingService({
      dimension: 3,
      timeoutMs: 30,
      maxRetries: 0,
      client: {
        models: {
          embedContent: async () => new Promise((r) => setTimeout(() => r({ embeddings: [{ values: [1, 2, 3] }] }), 200)),
        },
      },
    });
    await assert.rejects(() => timeoutSvc.embedQuery('slow call'), /timed out/i);
  });

  it('ingests PDF into GridFS + MongoDB chunks, detects duplicates, enforces ownership/admin RBAC, and cleans up on delete', async () => {
    const pdfBuffer = await createRealPdfBuffer([
      [
        '1. RBI CAPITAL GUIDELINE',
        'Non-banking financial institutions must maintain minimum capital adequacy ratios per regulatory circulars.',
        'Quarterly stress testing of loan portfolios must evaluate default rate sensitivity.',
      ],
    ]);

    const stubEmbed = makeStubEmbeddingService(768);
    const fileObj = {
      originalname: 'rbi_policy.pdf',
      mimetype: 'application/pdf',
      buffer: pdfBuffer,
    };

    // Upload & ingest (using injected test embedding client ONLY inside unit test)
    const first = await uploadAndIngestDocument({
      file: fileObj,
      title: 'RBI Policy Test',
      category: 'rbi_circular',
      user: analyst1,
      embeddingService: stubEmbed,
    });

    assert.equal(first.duplicate, false);
    assert.equal(first.document.status, 'ready');
    assert.equal(first.document.pageCount, 1);
    assert.ok(first.document.chunkCount >= 1);
    const callsAfterFirst = stubEmbed.getCalls();
    assert.ok(callsAfterFirst >= 1);

    const storedChunks = await DocumentChunk.find({ documentRef: first.document.id });
    assert.equal(storedChunks.length, first.document.chunkCount);
    assert.equal(storedChunks[0].embedding.length, 768);

    // Duplicate upload skips re-embedding completely
    const second = await uploadAndIngestDocument({
      file: fileObj,
      title: 'RBI Policy Test',
      category: 'rbi_circular',
      user: analyst1,
      embeddingService: stubEmbed,
    });
    assert.equal(second.duplicate, true);
    assert.equal(second.document.id, first.document.id);
    assert.equal(stubEmbed.getCalls(), callsAfterFirst);

    // Ownership isolation: analyst2 cannot view, download, or search analyst1's guessed documentId
    await assert.rejects(() => getDocumentById({ id: first.document.id, user: analyst2 }), /not found/i);
    await assert.rejects(
      () =>
        searchKnowledgeBase({
          query: 'capital adequacy ratio',
          documentId: first.document.id,
          user: analyst2,
          embeddingService: stubEmbed,
          vectorSearchFn: async () => [],
        }),
      /not found/i
    );

    // Admin can access analyst1's document
    const adminView = await getDocumentById({ id: first.document.id, user: adminUser });
    assert.equal(adminView.documentId, first.document.documentId);

    // Private PDF download endpoint returns exact PDF bytes with nosniff header
    const dlRes = await analyst1Agent
      .get(`/api/v1/knowledge/documents/${first.document.id}/download`)
      .buffer(true)
      .parse((res, cb) => {
        const parts = [];
        res.on('data', (chunk) => parts.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(dlRes.body.subarray(0, 5).toString('latin1'), '%PDF-');

    const crossDl = await analyst2Agent.get(`/api/v1/knowledge/documents/${first.document.id}/download`);
    assert.equal(crossDl.status, 404);

    // Delete cleans up document, all chunks, and GridFS file
    const deleted = await deleteDocument({ id: first.document.id, user: analyst1 });
    assert.equal(deleted.deletedChunks, first.document.chunkCount);
    assert.equal(await DocumentChunk.countDocuments({ documentRef: first.document.id }), 0);
    assert.equal(await KnowledgeDocument.countDocuments({ _id: first.document.id }), 0);
  });

  it('reports real Atlas vector search readiness and returns explicit 503 when index is missing (no local fallback)', async () => {
    const statusRes = await analyst1Agent.get('/api/v1/knowledge/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.vectorIndex.queryable, false);

    const readiness = await checkVectorIndexReadiness();
    assert.equal(readiness.queryable, false);

    await assert.rejects(
      () =>
        searchSimilarChunks({
          queryVector: Array.from({ length: 768 }, () => 0.01),
          ownerId: analyst1._id,
          topK: 3,
        }),
      (err) => err.statusCode === 503 && /Atlas Vector Search index/i.test(err.message)
    );
  });

  it('marks unconfigured live search/upload cleanly without fake embeddings', async () => {
    // Only test real missing-key path when GEMINI_API_KEY is not set in env
    const pdfBuffer = await createRealPdfBuffer([['Valid text for missing key boundary test.']]);
    const res = await analyst1Agent
      .post('/api/v1/knowledge/documents')
      .field('title', 'Boundary Test')
      .field('category', 'loan_policy')
      .attach('file', pdfBuffer, { filename: 'boundary.pdf', contentType: 'application/pdf' });

    if (!process.env.GEMINI_API_KEY || /<.*>/.test(process.env.GEMINI_API_KEY)) {
      assert.equal(res.status, 422);
      assert.equal(res.body.data.document.status, 'failed');
      assert.match(res.body.data.document.failureReason, /GEMINI_API_KEY/i);
      assert.equal(res.body.data.document.chunkCount, 0);
    }

    const unauthRes = await request(app).get('/api/v1/knowledge/documents');
    assert.equal(unauthRes.status, 401);
  });
});
