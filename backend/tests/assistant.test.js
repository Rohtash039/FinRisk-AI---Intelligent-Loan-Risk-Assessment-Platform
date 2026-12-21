import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';

const TEST_DB_NAME = 'finrisk_ai_test_phase6';
process.env.MONGODB_DB_NAME = TEST_DB_NAME;

const INTERNAL_SECRET = 'phase6-test-internal-service-secret-0123456789abcdef0123456789abcdef';
process.env.INTERNAL_SERVICE_SECRET = INTERNAL_SECRET;
process.env.LANGGRAPH_TIMEOUT_MS = '1500';

// Controlled stub HTTP server strictly for contract & failure-mode testing
let stubMode = 'grounded';
let stubDelayMs = 0;
let stubCallCount = 0;
let lastStubPayload = null;
let lastStubToken = null;
let onStubRequestCallback = null;

const waitForStubRequest = () =>
  new Promise((resolve) => {
    onStubRequestCallback = resolve;
  });

const stubAssistantServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks).toString('utf8');
  const reqPayload = rawBody ? JSON.parse(rawBody) : null;
  lastStubPayload = reqPayload;
  lastStubToken = req.headers['x-internal-service-token'] || null;
  stubCallCount += 1;

  if (onStubRequestCallback) {
    const notify = onStubRequestCallback;
    onStubRequestCallback = null;
    notify(reqPayload);
  }

  if (stubMode === 'timeout') {
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }

  if (stubDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, stubDelayMs));
  }

  if (stubMode === 'malformed') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ answer: '' }));
  }

  if (stubMode === 'upstream_500') {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ detail: { message: 'Upstream LangGraph failure.' } }));
  }

  const answerText =
    stubMode === 'echo'
      ? `Reply to: ${reqPayload?.query || ''}`
      : 'According to Credit Policy 2026 (page 2), the maximum DTI is 45%.';

  res.writeHead(200, { 'Content-Type': 'application/json' });
  return res.end(
    JSON.stringify({
      answer: answerText,
      citations: [
        {
          chunkId: 'KD-2026-000001_c0',
          documentId: 'KD-2026-000001',
          documentTitle: 'Credit Policy 2026',
          sourceFilename: 'credit_policy_2026.pdf',
          pageStart: 2,
          pageEnd: 2,
          sectionTitle: 'DTI Limits',
          score: 0.9142,
          excerpt: 'Maximum allowable debt-to-income ratio for salaried borrowers is 45 percent.',
        },
      ],
      intent: 'financial_policy_question',
      conversationId: reqPayload?.conversationId || 'CV-2026-000001',
      usedRetrieval: true,
      usedRiskTools: false,
      evidenceStatus: 'grounded',
      validationStatus: 'validated',
      suggestedFollowUps: ['What about collateral rules?'],
      riskContextSummary: null,
      model: 'gemini-2.5-flash',
      generatedAt: new Date().toISOString(),
    })
  );
});

let stubUrl;
let app;
let connectDatabase;
let disconnectDatabase;
let User;
let Conversation;
let LoanApplication;
let RiskAssessment;

describe('Phase 6 — AI Financial Assistant Backend Integration', () => {
  let analyst1Agent;
  let analyst2Agent;
  let adminAgent;
  let analyst1User;
  let analyst2User;
  let adminUser;
  let analyst1App;
  let analyst1Assessment;
  let createdConvId;

  before(async () => {
    await new Promise((resolve) => stubAssistantServer.listen(0, '127.0.0.1', resolve));
    const addr = stubAssistantServer.address();
    stubUrl = `http://127.0.0.1:${addr.port}`;
    process.env.LANGGRAPH_SERVICE_URL = stubUrl;

    const dbMod = await import('../src/config/database.js');
    connectDatabase = dbMod.connectDatabase;
    disconnectDatabase = dbMod.disconnectDatabase;

    const appMod = await import('../src/app.js');
    app = appMod.default;

    const modelsMod = await import('../src/models/index.js');
    User = modelsMod.User;
    Conversation = modelsMod.Conversation;
    LoanApplication = modelsMod.LoanApplication;
    RiskAssessment = modelsMod.RiskAssessment;

    await connectDatabase();
    await mongoose.connection.db.dropDatabase();
    await Conversation.syncIndexes();

    analyst1Agent = request.agent(app);
    analyst2Agent = request.agent(app);
    adminAgent = request.agent(app);

    // Register Analyst 1
    const r1 = await analyst1Agent.post('/api/v1/auth/register').send({
      fullName: 'Analyst One',
      email: 'analyst1.p6@finrisk.test',
      password: 'StrongPassword123!',
    });
    assert.equal(r1.status, 201);
    analyst1User = r1.body.data.user;
    await analyst1Agent.post('/api/v1/auth/login').send({
      email: 'analyst1.p6@finrisk.test',
      password: 'StrongPassword123!',
    });

    // Register Analyst 2
    const r2 = await analyst2Agent.post('/api/v1/auth/register').send({
      fullName: 'Analyst Two',
      email: 'analyst2.p6@finrisk.test',
      password: 'StrongPassword123!',
    });
    assert.equal(r2.status, 201);
    analyst2User = r2.body.data.user;
    await analyst2Agent.post('/api/v1/auth/login').send({
      email: 'analyst2.p6@finrisk.test',
      password: 'StrongPassword123!',
    });

    // Seed Admin directly in isolated test DB
    adminUser = await User.create({
      fullName: 'Admin Phase6',
      email: 'admin.p6@finrisk.test',
      password: 'StrongPassword123!',
      role: 'admin',
      isActive: true,
    });
    await adminAgent.post('/api/v1/auth/login').send({
      email: 'admin.p6@finrisk.test',
      password: 'StrongPassword123!',
    });

    // Seed a real LoanApplication + RiskAssessment owned by Analyst 1
    analyst1App = await LoanApplication.create({
      applicationId: 'FR-2026-000101',
      applicant: {
        fullName: 'Private Applicant Name',
        email: 'private.applicant@example.com',
        phoneNumber: '+15550001111',
      },
      employment: {
        employmentType: 'salaried',
        employerName: 'Acme Corp',
        employmentYears: 5,
      },
      financial: {
        annualIncome: 85000,
        monthlyIncome: 7083,
        existingDebt: 15000,
        monthlyDebtPayment: 650,
      },
      loan: {
        requestedLoanAmount: 25000,
        loanPurpose: 'home',
        loanTermMonths: 60,
      },
      credit: {
        creditScore: 685,
        creditHistoryYears: 7,
        previousDefaults: 0,
        latePayments: 1,
      },
      status: 'pending_review',
      createdBy: new mongoose.Types.ObjectId(analyst1User.id),
    });

    analyst1Assessment = await RiskAssessment.create({
      applicationRef: analyst1App._id,
      applicationId: analyst1App.applicationId,
      assessmentNumber: 1,
      assessedBy: new mongoose.Types.ObjectId(analyst1User.id),
      applicationOwnerId: new mongoose.Types.ObjectId(analyst1User.id),
      modelName: 'xgboost',
      modelVersion: 'v1.0.0',
      defaultProbability: 0.2945,
      prediction: 1,
      riskLabel: 'high_risk',
      decisionThreshold: 0.2252,
      featureSnapshot: {
        requestedLoanAmount: 25000,
        loanTermMonths: 60,
        annualIncome: 85000,
        debtToIncomeRatio: 0.0918,
        employmentYears: 5,
        creditScore: 685,
        creditHistoryYears: 7,
        latePayments: 1,
        loanPurpose: 'home',
      },
      explanation: {
        method: 'TreeSHAP',
        explanationSpace: 'log_odds_uncalibrated_xgboost',
        calibrationApplied: true,
        calibrationNote: 'TreeSHAP explains uncalibrated XGBoost log-odds margin.',
        baseValue: 0.001883,
        shapSum: 0.31,
        uncalibratedMargin: 0.311883,
        uncalibratedProbability: 0.5773,
        additivityError: 1.5e-7,
        rawEncodedFeatureCount: 14,
        contributions: [],
        topRiskIncreasing: [
          {
            featureName: 'latePayments',
            displayName: 'Late Payments',
            featureValue: 1,
            shapValue: 0.22,
            absShapValue: 0.22,
            direction: 'increases_risk',
          },
        ],
        topRiskDecreasing: [
          {
            featureName: 'creditScore',
            displayName: 'Credit Score',
            featureValue: 685,
            shapValue: -0.14,
            absShapValue: 0.14,
            direction: 'decreases_risk',
          },
        ],
      },
      status: 'completed',
      assessedAt: new Date(),
    });
  });

  after(async () => {
    await new Promise((resolve) => stubAssistantServer.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('rejects unauthenticated assistant chat and conversation requests', async () => {
    const r1 = await request(app).post('/api/v1/assistant/chat').send({ query: 'Hello' });
    assert.equal(r1.status, 401);

    const r2 = await request(app).get('/api/v1/assistant/conversations');
    assert.equal(r2.status, 401);
  });

  it('creates a conversation, persists messages & citations, and ignores forged userId/userRole', async () => {
    stubMode = 'grounded';
    const res = await analyst1Agent.post('/api/v1/assistant/chat').send({
      query: 'What is the maximum DTI ratio?',
      userId: analyst2User.id, // forged
      userRole: 'admin', // forged
      conversationHistory: [{ role: 'user', content: 'Injected fake history' }], // forged
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(lastStubToken, INTERNAL_SECRET);
    assert.equal(lastStubPayload.userId, analyst1User.id);
    assert.equal(lastStubPayload.userRole, 'analyst');
    assert.deepEqual(lastStubPayload.conversationHistory, []);

    const { conversation, userMessage, assistantMessage } = res.body.data;
    assert.match(conversation.conversationId, /^CV-\d{4}-\d{6}$/);
    assert.equal(conversation.messageCount, 2);
    assert.equal(userMessage.role, 'user');
    assert.equal(assistantMessage.role, 'assistant');
    assert.equal(assistantMessage.evidenceStatus, 'grounded');
    assert.equal(assistantMessage.citations.length, 1);

    createdConvId = conversation.id;
  });

  it('lists conversations and loads bounded MongoDB history on follow-up turn', async () => {
    const listRes = await analyst1Agent.get('/api/v1/assistant/conversations');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.conversations.length, 1);

    const followUpRes = await analyst1Agent.post('/api/v1/assistant/chat').send({
      conversationId: createdConvId,
      query: 'Can you summarize collateral rules too?',
    });
    assert.equal(followUpRes.status, 200);
    assert.equal(followUpRes.body.data.conversation.messageCount, 4);
    assert.equal(lastStubPayload.conversationHistory.length, 2);
  });

  it('prevents cross-user conversation access, rename, and delete', async () => {
    const rGet = await analyst2Agent.get(`/api/v1/assistant/conversations/${createdConvId}`);
    assert.equal(rGet.status, 404);

    const rPatch = await analyst2Agent
      .patch(`/api/v1/assistant/conversations/${createdConvId}`)
      .send({ title: 'Hijacked title' });
    assert.equal(rPatch.status, 404);

    const rDel = await analyst2Agent.delete(`/api/v1/assistant/conversations/${createdConvId}`);
    assert.equal(rDel.status, 404);

    const listRes = await analyst2Agent.get('/api/v1/assistant/conversations');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.conversations.length, 0);
  });

  it('allows admin to inspect conversations per existing RBAC policy', async () => {
    const rGet = await adminAgent.get(`/api/v1/assistant/conversations/${createdConvId}`);
    assert.equal(rGet.status, 200);
    assert.equal(rGet.body.data.conversation.messages.length, 4);
  });

  it('renames and soft-deletes a conversation cleanly', async () => {
    const rRename = await analyst1Agent
      .patch(`/api/v1/assistant/conversations/${createdConvId}`)
      .send({ title: 'DTI & Collateral Policy Review' });
    assert.equal(rRename.status, 200);
    assert.equal(rRename.body.data.conversation.title, 'DTI & Collateral Policy Review');

    const rDelete = await analyst1Agent.delete(`/api/v1/assistant/conversations/${createdConvId}`);
    assert.equal(rDelete.status, 200);

    const rAfter = await analyst1Agent.get(`/api/v1/assistant/conversations/${createdConvId}`);
    assert.equal(rAfter.status, 404);

    const doc = await Conversation.findById(createdConvId).lean();
    assert.equal(doc.isDeleted, true);
  });

  it('enforces X-Internal-Service-Token on internal tool endpoints', async () => {
    const rMissing = await request(app)
      .post('/api/v1/internal/assistant/assessment-context')
      .send({ userId: analyst1User.id, userRole: 'analyst' });
    assert.equal(rMissing.status, 403);

    const rInvalid = await request(app)
      .post('/api/v1/internal/assistant/assessment-context')
      .set('X-Internal-Service-Token', 'invalid-secret')
      .send({ userId: analyst1User.id, userRole: 'analyst' });
    assert.equal(rInvalid.status, 403);
  });

  it('returns non-PII risk assessment context only to owning analyst or admin', async () => {
    const rOwner = await request(app)
      .post('/api/v1/internal/assistant/assessment-context')
      .set('X-Internal-Service-Token', INTERNAL_SECRET)
      .send({
        userId: analyst1User.id,
        userRole: 'analyst',
        applicationId: analyst1App.applicationId,
      });
    assert.equal(rOwner.status, 200);
    const serialized = JSON.stringify(rOwner.body.data.assessment);
    assert.equal(rOwner.body.data.assessment.id, analyst1Assessment._id.toString());
    assert.equal(rOwner.body.data.assessment.explanation.baseValue, 0.001883);
    assert.ok(!serialized.includes('Private Applicant Name'));
    assert.ok(!serialized.includes('private.applicant@example.com'));

    // Cross-user isolation
    const rOther = await request(app)
      .post('/api/v1/internal/assistant/assessment-context')
      .set('X-Internal-Service-Token', INTERNAL_SECRET)
      .send({
        userId: analyst2User.id,
        userRole: 'analyst',
        applicationId: analyst1App.applicationId,
      });
    assert.equal(rOther.status, 404);

    // Admin allowed
    const rAdmin = await request(app)
      .post('/api/v1/internal/assistant/assessment-context')
      .set('X-Internal-Service-Token', INTERNAL_SECRET)
      .send({
        userId: adminUser._id.toString(),
        userRole: 'admin',
        applicationId: analyst1App.applicationId,
      });
    assert.equal(rAdmin.status, 200);
  });

  it('handles LangGraph timeout (504), malformed response (502), and upstream error (500)', async () => {
    stubMode = 'timeout';
    const rTimeout = await analyst1Agent
      .post('/api/v1/assistant/chat')
      .send({ query: 'Trigger timeout test' });
    assert.equal(rTimeout.status, 504);

    stubMode = 'malformed';
    const rMalformed = await analyst1Agent
      .post('/api/v1/assistant/chat')
      .send({ query: 'Trigger malformed test' });
    assert.equal(rMalformed.status, 502);

    stubMode = 'upstream_500';
    const r500 = await analyst1Agent
      .post('/api/v1/assistant/chat')
      .send({ query: 'Trigger 500 test' });
    assert.equal(r500.status, 500);

    stubMode = 'grounded';
  });

  it('validates empty query and invalid applicationIdHint', async () => {
    const rEmpty = await analyst1Agent.post('/api/v1/assistant/chat').send({ query: '   ' });
    assert.equal(rEmpty.status, 400);

    const rBadApp = await analyst1Agent.post('/api/v1/assistant/chat').send({
      query: 'Explain risk',
      applicationIdHint: 'INVALID-ID',
    });
    assert.equal(rBadApp.status, 400);

    const rBadKey = await analyst1Agent
      .post('/api/v1/assistant/chat')
      .set('Idempotency-Key', 'bad key with spaces!')
      .send({ query: 'Valid query' });
    assert.equal(rBadKey.status, 400);
  });

  // ------------------------------------------------------------------
  // Concurrency, atomic persistence & idempotency tests (real MongoDB)
  // ------------------------------------------------------------------

  it('persists two simultaneous messages on the same conversation without lost updates or interleaving', async () => {
    stubMode = 'echo';
    stubDelayMs = 0;

    const initial = await analyst1Agent.post('/api/v1/assistant/chat').send({
      query: 'Initial turn',
    });
    assert.equal(initial.status, 200);
    const convId = initial.body.data.conversation.id;

    // Delay both requests so both read the stale 2-message state before either writes
    stubDelayMs = 250;
    const [rA, rB] = await Promise.all([
      analyst1Agent.post('/api/v1/assistant/chat').send({
        conversationId: convId,
        query: 'Concurrent question A',
      }),
      analyst1Agent.post('/api/v1/assistant/chat').send({
        conversationId: convId,
        query: 'Concurrent question B',
      }),
    ]);
    stubDelayMs = 0;

    assert.equal(rA.status, 200);
    assert.equal(rB.status, 200);

    const saved = await Conversation.findById(convId).lean();
    assert.equal(saved.messageCount, 6);
    assert.equal(saved.messages.length, 6);

    const contents = saved.messages.map((m) => m.content);
    assert.ok(contents.includes('Concurrent question A'));
    assert.ok(contents.includes('Reply to: Concurrent question A'));
    assert.ok(contents.includes('Concurrent question B'));
    assert.ok(contents.includes('Reply to: Concurrent question B'));

    // Every [user, assistant] pair must remain contiguous and properly ordered
    for (let i = 0; i < saved.messages.length; i += 2) {
      const userMsg = saved.messages[i];
      const asstMsg = saved.messages[i + 1];
      assert.equal(userMsg.role, 'user');
      assert.equal(asstMsg.role, 'assistant');
      assert.equal(asstMsg.content, `Reply to: ${userMsg.content}`);
      assert.ok(new Date(asstMsg.createdAt).getTime() > new Date(userMsg.createdAt).getTime());
    }
  });

  it('preserves concurrent rename and concurrent message append', async () => {
    stubMode = 'echo';
    stubDelayMs = 0;

    const initial = await analyst1Agent.post('/api/v1/assistant/chat').send({
      query: 'Seed rename concurrency',
    });
    assert.equal(initial.status, 200);
    const convId = initial.body.data.conversation.id;

    stubDelayMs = 250;
    const chatInFlight = waitForStubRequest();
    const chatPromise = analyst1Agent
      .post('/api/v1/assistant/chat')
      .send({
        conversationId: convId,
        query: 'Append during rename',
      })
      .then((res) => res);
    // Wait until chat request is deterministically inside the LLM stub
    await chatInFlight;
    const renameRes = await analyst1Agent
      .patch(`/api/v1/assistant/conversations/${convId}`)
      .send({ title: 'Renamed While Generating' });
    const chatRes = await chatPromise;
    stubDelayMs = 0;

    assert.equal(renameRes.status, 200);
    assert.equal(chatRes.status, 200);

    const saved = await Conversation.findById(convId).lean();
    assert.equal(saved.title, 'Renamed While Generating');
    assert.equal(saved.messageCount, 4);
    assert.equal(saved.messages.length, 4);
    assert.equal(saved.messages[2].content, 'Append during rename');
  });

  it('prevents a concurrent message append from resurrecting a soft-deleted conversation', async () => {
    stubMode = 'echo';
    stubDelayMs = 0;

    const initial = await analyst1Agent.post('/api/v1/assistant/chat').send({
      query: 'Seed delete concurrency',
    });
    assert.equal(initial.status, 200);
    const convId = initial.body.data.conversation.id;

    stubDelayMs = 250;
    const chatInFlight = waitForStubRequest();
    const chatPromise = analyst1Agent
      .post('/api/v1/assistant/chat')
      .send({
        conversationId: convId,
        query: 'Append during delete',
      })
      .then((res) => res);
    // Wait until chat request is deterministically inside the LLM stub
    await chatInFlight;
    const delRes = await analyst1Agent.delete(`/api/v1/assistant/conversations/${convId}`);
    const chatRes = await chatPromise;
    stubDelayMs = 0;

    assert.equal(delRes.status, 200);
    assert.equal(chatRes.status, 409);

    const saved = await Conversation.findById(convId).lean();
    assert.equal(saved.isDeleted, true);
    assert.ok(saved.deletedAt instanceof Date);
    assert.equal(saved.messageCount, 2);
    assert.equal(saved.messages.length, 2);
  });

  it('rejects cross-user concurrent message append without modifying owner conversation', async () => {
    stubMode = 'echo';
    stubDelayMs = 0;

    const initial = await analyst1Agent.post('/api/v1/assistant/chat').send({
      query: 'Owner private turn',
    });
    assert.equal(initial.status, 200);
    const convId = initial.body.data.conversation.id;

    const rCross = await analyst2Agent.post('/api/v1/assistant/chat').send({
      conversationId: convId,
      query: 'Attempted cross-user injection',
    });
    assert.equal(rCross.status, 404);

    const saved = await Conversation.findById(convId).lean();
    assert.equal(saved.messageCount, 2);
    assert.equal(saved.messages.length, 2);
  });

  it('deduplicates sequential and simultaneous retries with the same Idempotency-Key', async () => {
    stubMode = 'echo';
    stubDelayMs = 0;

    // 1. Concurrent new-conversation retries with the same key
    stubCallCount = 0;
    stubDelayMs = 200;
    const newKey = 'retry-new-conv-001';
    const [n1, n2] = await Promise.all([
      analyst1Agent
        .post('/api/v1/assistant/chat')
        .set('Idempotency-Key', newKey)
        .send({ query: 'First question with retry' }),
      analyst1Agent
        .post('/api/v1/assistant/chat')
        .set('Idempotency-Key', newKey)
        .send({ query: 'First question with retry' }),
    ]);
    stubDelayMs = 0;

    assert.equal(n1.status, 200);
    assert.equal(n2.status, 200);
    assert.equal(n1.body.data.conversation.id, n2.body.data.conversation.id);
    assert.equal(n1.body.data.userMessage.id, n2.body.data.userMessage.id);
    assert.equal(n1.body.data.assistantMessage.id, n2.body.data.assistantMessage.id);

    const convId = n1.body.data.conversation.id;
    const afterNew = await Conversation.findById(convId).lean();
    assert.equal(afterNew.messageCount, 2);
    assert.equal(afterNew.messages.length, 2);

    // 2. Concurrent follow-up retries with the same key
    stubDelayMs = 200;
    const turnKey = 'retry-turn-002';
    const [t1, t2] = await Promise.all([
      analyst1Agent
        .post('/api/v1/assistant/chat')
        .set('Idempotency-Key', turnKey)
        .send({ conversationId: convId, query: 'Follow-up retry' }),
      analyst1Agent
        .post('/api/v1/assistant/chat')
        .set('Idempotency-Key', turnKey)
        .send({ conversationId: convId, query: 'Follow-up retry' }),
    ]);
    stubDelayMs = 0;

    assert.equal(t1.status, 200);
    assert.equal(t2.status, 200);
    assert.equal(t1.body.data.userMessage.id, t2.body.data.userMessage.id);
    assert.equal(t1.body.data.assistantMessage.id, t2.body.data.assistantMessage.id);

    // 3. Sequential retry short-circuits before calling the LLM stub
    const callsBeforeSeq = stubCallCount;
    const t3 = await analyst1Agent
      .post('/api/v1/assistant/chat')
      .set('Idempotency-Key', turnKey)
      .send({ conversationId: convId, query: 'Follow-up retry' });
    assert.equal(t3.status, 200);
    assert.equal(stubCallCount, callsBeforeSeq);
    assert.equal(t3.body.data.assistantMessage.id, t1.body.data.assistantMessage.id);

    const afterRetries = await Conversation.findById(convId).lean();
    assert.equal(afterRetries.messageCount, 4);
    assert.equal(afterRetries.messages.length, 4);
    stubMode = 'grounded';
  });
});
