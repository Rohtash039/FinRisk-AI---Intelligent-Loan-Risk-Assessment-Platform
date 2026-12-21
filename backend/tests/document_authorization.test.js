import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';

process.env.NODE_ENV = 'test';
const TEST_DB_NAME = 'finrisk_ai_test_doc_authz';
process.env.MONGODB_DB_NAME = TEST_DB_NAME;

const INTERNAL_SECRET = 'doc-authz-test-internal-service-secret-0123456789abcdef0123456789';
process.env.INTERNAL_SERVICE_SECRET = INTERNAL_SECRET;

const PASSWORD = 'Str0ng!Password#2026';

const buildPrivatePdf = async (secretMarker) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText(`Confidential Credit Policy — ${secretMarker}`, { x: 50, y: 740, size: 12, font });
  page.drawText('Minimum credit score requirement is 710 and maximum DTI is 38 percent.', { x: 50, y: 710, size: 10, font });
  page.drawText('Collateral valuation must be updated every twelve months by an approved appraiser.', { x: 50, y: 690, size: 10, font });
  return Buffer.from(await doc.save());
};

const makeStubEmbeddingService = () => ({
  model: 'gemini-embedding-001',
  dimension: 768,
  embedDocumentChunks: async (chunks) => chunks.map(() => new Array(768).fill(0.025)),
  embedQuery: async () => new Array(768).fill(0.025),
});

describe('Cross-User Document Authorization Audit (User A vs User B vs Admin)', () => {
  let app;
  let connectDatabase;
  let disconnectDatabase;
  let User;
  let KnowledgeDocument;
  let DocumentChunk;
  let uploadAndIngestDocument;
  let searchKnowledgeBase;

  let userA;
  let userB;
  let adminUser;
  let agentA;
  let agentB;
  let adminAgent;
  let docA;
  let docAPdfBuffer;
  const SECRET_TITLE = 'USER-A-PRIVATE-CREDIT-POLICY-ZX9';
  const SECRET_MARKER = 'SECRET-USER-A-CLAUSE-987654';

  before(async () => {
    const dbMod = await import('../src/config/database.js');
    connectDatabase = dbMod.connectDatabase;
    disconnectDatabase = dbMod.disconnectDatabase;

    const appMod = await import('../src/app.js');
    app = appMod.default;

    const modelsMod = await import('../src/models/index.js');
    User = modelsMod.User;
    KnowledgeDocument = modelsMod.KnowledgeDocument;
    DocumentChunk = modelsMod.DocumentChunk;

    const ragMod = await import('../src/services/rag/documentIngestionService.js');
    uploadAndIngestDocument = ragMod.uploadAndIngestDocument;
    searchKnowledgeBase = ragMod.searchKnowledgeBase;

    await connectDatabase();
    assert.equal(mongoose.connection.name, TEST_DB_NAME);
    await mongoose.connection.db.dropDatabase();

    // Create two distinct analysts and one admin
    userA = await User.create({
      fullName: 'Analyst Alpha',
      email: 'usera.docauth@finrisk.test',
      password: PASSWORD,
      role: 'analyst',
      isActive: true,
    });
    userB = await User.create({
      fullName: 'Analyst Beta',
      email: 'userb.docauth@finrisk.test',
      password: PASSWORD,
      role: 'analyst',
      isActive: true,
    });
    adminUser = await User.create({
      fullName: 'Admin DocAuth',
      email: 'admin.docauth@finrisk.test',
      password: PASSWORD,
      role: 'admin',
      isActive: true,
    });

    // Separately authenticated HTTP sessions (HTTP-only JWT cookies)
    agentA = request.agent(app);
    agentB = request.agent(app);
    adminAgent = request.agent(app);

    await agentA.post('/api/v1/auth/login').send({ email: userA.email, password: PASSWORD }).expect(200);
    await agentB.post('/api/v1/auth/login').send({ email: userB.email, password: PASSWORD }).expect(200);
    await adminAgent.post('/api/v1/auth/login').send({ email: adminUser.email, password: PASSWORD }).expect(200);

    // Seed User A's private ready document with real GridFS PDF + chunks
    docAPdfBuffer = await buildPrivatePdf(SECRET_MARKER);
    const created = await uploadAndIngestDocument({
      file: {
        originalname: 'user_a_private_policy.pdf',
        mimetype: 'application/pdf',
        buffer: docAPdfBuffer,
        size: docAPdfBuffer.length,
      },
      title: SECRET_TITLE,
      category: 'credit_risk_policy',
      user: userA,
      embeddingService: makeStubEmbeddingService(),
    });
    assert.equal(created.document.status, 'ready');
    docA = created.document;
    assert.ok((await DocumentChunk.countDocuments({ documentRef: docA.id })) >= 1);
  });

  after(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('rejects unauthenticated access to all knowledge endpoints and direct internal retrieve', async () => {
    assert.equal((await request(app).get('/api/v1/knowledge/documents')).status, 401);
    assert.equal((await request(app).get(`/api/v1/knowledge/documents/${docA.id}`)).status, 401);
    assert.equal((await request(app).get(`/api/v1/knowledge/documents/${docA.id}/download`)).status, 401);
    assert.equal((await request(app).post(`/api/v1/knowledge/documents/${docA.id}/reprocess`)).status, 401);
    assert.equal((await request(app).delete(`/api/v1/knowledge/documents/${docA.id}`)).status, 401);
    assert.equal((await request(app).post('/api/v1/knowledge/search').send({ query: 'credit score' })).status, 401);

    // Direct internal tool endpoint rejects missing and wrong tokens
    assert.equal(
      (
        await request(app)
          .post('/api/v1/internal/assistant/retrieve')
          .send({ userId: userB._id.toString(), userRole: 'analyst', query: 'credit score', documentId: docA.id })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/internal/assistant/retrieve')
          .set('X-Internal-Service-Token', 'wrong-internal-token')
          .send({ userId: userB._id.toString(), userRole: 'analyst', query: 'credit score', documentId: docA.id })
      ).status,
      403
    );
  });

  it('blocks User B from fetching User A document by ID, list, query-param tampering, or human documentId', async () => {
    // 1. Direct GET by Mongo ObjectId -> 404, zero metadata leakage
    const getRes = await agentB.get(`/api/v1/knowledge/documents/${docA.id}`);
    assert.equal(getRes.status, 404);
    const getBody = JSON.stringify(getRes.body);
    assert.ok(!getBody.includes(SECRET_TITLE));
    assert.ok(!getBody.includes('user_a_private_policy.pdf'));
    assert.ok(!getBody.includes(docA.documentId));
    assert.ok(!getBody.includes(docA.sha256Hash));

    // 2. Direct GET by human-readable documentId -> 400 (no lookup/leakage)
    const humanRes = await agentB.get(`/api/v1/knowledge/documents/${docA.documentId}`);
    assert.equal(humanRes.status, 400);
    assert.ok(!JSON.stringify(humanRes.body).includes(SECRET_TITLE));

    // 3. List endpoint with spoofed ownerId / status query params
    const listRes = await agentB.get(
      `/api/v1/knowledge/documents?ownerId=${userA._id.toString()}&status=ready`
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.documents.length, 0);
    assert.ok(!JSON.stringify(listRes.body).includes(SECRET_TITLE));

    // 4. User A can fetch their own document cleanly (never exposes gridFsFileId)
    const ownerRes = await agentA.get(`/api/v1/knowledge/documents/${docA.id}`);
    assert.equal(ownerRes.status, 200);
    assert.equal(ownerRes.body.data.document.documentId, docA.documentId);
    assert.equal('gridFsFileId' in ownerRes.body.data.document, false);
  });

  it('blocks User B from downloading User A original PDF from GridFS while allowing User A', async () => {
    const resB = await agentB.get(`/api/v1/knowledge/documents/${docA.id}/download`);
    assert.equal(resB.status, 404);
    const bodyText = resB.text || JSON.stringify(resB.body);
    assert.ok(!bodyText.includes('%PDF-'));
    assert.ok(!bodyText.includes(SECRET_MARKER));
    assert.ok(!bodyText.includes('user_a_private_policy.pdf'));

    const resA = await agentA
      .get(`/api/v1/knowledge/documents/${docA.id}/download`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(resA.status, 200);
    assert.equal(resA.headers['content-type'], 'application/pdf');
    assert.equal(resA.headers['x-content-type-options'], 'nosniff');
    assert.ok(Buffer.isBuffer(resA.body));
    assert.equal(resA.body.subarray(0, 5).toString('utf8'), '%PDF-');
    assert.equal(resA.body.length, docAPdfBuffer.length);
  });

  it('blocks User B from reprocessing or deleting User A document (including status-oracle protection)', async () => {
    const chunksBefore = await DocumentChunk.countDocuments({ documentRef: docA.id });

    // Reprocess attempt on ready doc -> 404
    const repRes = await agentB.post(`/api/v1/knowledge/documents/${docA.id}/reprocess`);
    assert.equal(repRes.status, 404);
    assert.ok(!JSON.stringify(repRes.body).includes(docA.documentId));

    // Delete attempt on ready doc -> 404
    const delRes = await agentB.delete(`/api/v1/knowledge/documents/${docA.id}`);
    assert.equal(delRes.status, 404);
    assert.ok(!JSON.stringify(delRes.body).includes(docA.documentId));

    // Status-oracle check: even while User A's doc is `processing`, User B must get 404 (never 409)
    await KnowledgeDocument.updateOne({ _id: docA.id }, { $set: { status: 'processing' } });
    try {
      const repProc = await agentB.post(`/api/v1/knowledge/documents/${docA.id}/reprocess`);
      const delProc = await agentB.delete(`/api/v1/knowledge/documents/${docA.id}`);
      const getProc = await agentB.get(`/api/v1/knowledge/documents/${docA.id}`);
      assert.equal(repProc.status, 404);
      assert.equal(delProc.status, 404);
      assert.equal(getProc.status, 404);
    } finally {
      await KnowledgeDocument.updateOne({ _id: docA.id }, { $set: { status: 'ready' } });
    }

    // Confirm User A's document and chunks are completely untouched
    const stillThere = await KnowledgeDocument.findById(docA.id).lean();
    assert.ok(stillThere);
    assert.equal(stillThere.status, 'ready');
    assert.equal(await DocumentChunk.countDocuments({ documentRef: docA.id }), chunksBefore);
  });

  it('blocks User B from retrieving User A chunks via semantic search, forged ownerId, or internal retrieve', async () => {
    // 1. Direct API semantic search scoped to User A's documentId -> 404 before embedding/vector search
    const searchByDoc = await agentB.post('/api/v1/knowledge/search').send({
      query: 'confidential credit policy minimum score',
      documentId: docA.id,
      ownerId: userA._id.toString(), // forged
      topK: 5,
    });
    assert.equal(searchByDoc.status, 404);
    const searchBody = JSON.stringify(searchByDoc.body);
    assert.ok(!searchBody.includes(SECRET_MARKER));
    assert.ok(!searchBody.includes(SECRET_TITLE));

    // 2. Direct internal assistant retrieve endpoint with valid service token but User B identity -> 404
    const internalRes = await request(app)
      .post('/api/v1/internal/assistant/retrieve')
      .set('X-Internal-Service-Token', INTERNAL_SECRET)
      .send({
        userId: userB._id.toString(),
        userRole: 'analyst',
        query: 'minimum credit score',
        documentId: docA.id,
      });
    assert.equal(internalRes.status, 404);
    assert.ok(!JSON.stringify(internalRes.body).includes(SECRET_MARKER));

    // 3. Service-level verification that unscoped search strictly passes User B's ownerId (never User A's)
    let capturedOwnerId = null;
    await assert.rejects(
      () =>
        searchKnowledgeBase({
          query: 'minimum credit score',
          topK: 5,
          user: userB,
          embeddingService: makeStubEmbeddingService(),
          vectorSearchFn: async ({ ownerId }) => {
            capturedOwnerId = ownerId;
            return [];
          },
        }),
      (err) => err.statusCode === 404
    );
    assert.equal(capturedOwnerId?.toString(), userB._id.toString());
    assert.notEqual(capturedOwnerId?.toString(), userA._id.toString());
  });

  it('does not leak User A document existence via SHA-256 duplicate detection on upload', async () => {
    const dupRes = await uploadAndIngestDocument({
      file: {
        originalname: 'identical_copy_by_user_b.pdf',
        mimetype: 'application/pdf',
        buffer: docAPdfBuffer,
        size: docAPdfBuffer.length,
      },
      title: 'User B Own Copy',
      category: 'credit_risk_policy',
      user: userB,
      embeddingService: makeStubEmbeddingService(),
    });

    assert.equal(dupRes.duplicate, false);
    assert.notEqual(dupRes.document.id, docA.id);
    assert.notEqual(dupRes.document.documentId, docA.documentId);
  });

  it('allows Admin access per existing RBAC while keeping User B strictly blocked', async () => {
    const adminGet = await adminAgent.get(`/api/v1/knowledge/documents/${docA.id}`);
    assert.equal(adminGet.status, 200);
    assert.equal(adminGet.body.data.document.documentId, docA.documentId);

    const adminDl = await adminAgent.get(`/api/v1/knowledge/documents/${docA.id}/download`);
    assert.equal(adminDl.status, 200);
    assert.equal(adminDl.headers['content-type'], 'application/pdf');

    const userBStillBlocked = await agentB.get(`/api/v1/knowledge/documents/${docA.id}`);
    assert.equal(userBStillBlocked.status, 404);
  });
});
