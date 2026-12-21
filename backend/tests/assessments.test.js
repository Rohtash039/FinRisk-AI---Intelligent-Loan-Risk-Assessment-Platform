import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';

const TEST_DB_NAME = 'finrisk_ai_test_phase4';
process.env.MONGODB_DB_NAME = TEST_DB_NAME;

// Spin up a controlled stub ML server strictly for unit/contract testing error modes
let mlMode = 'ok';
let lastReceivedBodies = [];

const stubMlServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const rawBody = Buffer.concat(chunks).toString('utf8');
  if (rawBody) {
    lastReceivedBodies.push({ path: req.url, body: JSON.parse(rawBody) });
  }

  if (mlMode === 'timeout') {
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (mlMode === 'not_ready') {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ detail: { modelStatus: 'not_loaded', message: 'Model not loaded.' } }));
  }

  if (mlMode === 'invalid_response') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ defaultProbability: 5.0 })); // invalid > 1
  }

  if (mlMode === 'version_mismatch' && req.url === '/explainability/local') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({
        modelName: 'xgboost',
        modelVersion: 'v9.9.9',
        explanationMethod: 'TreeSHAP',
        explanationSpace: 'log_odds_uncalibrated_xgboost',
        calibrationApplied: true,
        calibrationNote: 'stub note',
        baseValue: 0.01,
        shapSum: 0.2,
        uncalibratedMargin: 0.21,
        uncalibratedProbability: 0.55,
        defaultProbability: 0.31,
        classificationThreshold: 0.2252,
        prediction: 1,
        riskLabel: 'high_risk',
        additivityError: 0,
        rawEncodedFeatureCount: 14,
        contributions: [],
        topRiskIncreasing: [],
        topRiskDecreasing: [],
      })
    );
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  if (req.url === '/predict') {
    return res.end(
      JSON.stringify({
        applicationId: 'FR-2026-000001',
        defaultProbability: 0.3125,
        prediction: 1,
        riskLabel: 'high_risk',
        classificationThreshold: 0.2252,
        modelName: 'xgboost',
        modelVersion: 'v1.0.0',
        modelStatus: 'ready',
        predictedAt: new Date().toISOString(),
      })
    );
  }

  if (req.url === '/explainability/local') {
    return res.end(
      JSON.stringify({
        applicationId: 'FR-2026-000001',
        modelName: 'xgboost',
        modelVersion: 'v1.0.0',
        explanationMethod: 'TreeSHAP',
        explanationSpace: 'log_odds_uncalibrated_xgboost',
        calibrationApplied: true,
        calibrationNote: 'TreeSHAP explains uncalibrated log-odds.',
        baseValue: 0.00188,
        shapSum: 0.45,
        uncalibratedMargin: 0.45188,
        uncalibratedProbability: 0.611,
        defaultProbability: 0.3125,
        classificationThreshold: 0.2252,
        prediction: 1,
        riskLabel: 'high_risk',
        additivityError: 0.0,
        rawEncodedFeatureCount: 14,
        contributions: [
          {
            featureName: 'loan_term_months',
            displayName: 'Loan Term (Months)',
            featureValue: 60,
            shapValue: 0.32,
            absShapValue: 0.32,
            direction: 'increases_risk',
          },
          {
            featureName: 'credit_score',
            displayName: 'Credit Score',
            featureValue: 740,
            shapValue: -0.18,
            absShapValue: 0.18,
            direction: 'decreases_risk',
          },
        ],
        topRiskIncreasing: [
          {
            featureName: 'loan_term_months',
            displayName: 'Loan Term (Months)',
            featureValue: 60,
            shapValue: 0.32,
            absShapValue: 0.32,
            direction: 'increases_risk',
          },
        ],
        topRiskDecreasing: [
          {
            featureName: 'credit_score',
            displayName: 'Credit Score',
            featureValue: 740,
            shapValue: -0.18,
            absShapValue: 0.18,
            direction: 'decreases_risk',
          },
        ],
      })
    );
  }

  if (req.url === '/explainability/global') {
    return res.end(
      JSON.stringify({
        modelName: 'xgboost',
        modelVersion: 'v1.0.0',
        method: 'TreeSHAP',
        explanationSpace: 'log_odds_uncalibrated_xgboost',
        baseValue: 0.00188,
        sampleSize: 5000,
        sampleDescription: 'Held-out LendingClub test loans',
        computedAt: new Date().toISOString(),
        features: [
          {
            featureName: 'loan_term_months',
            displayName: 'Loan Term (Months)',
            meanAbsShap: 0.407,
            meanShap: 0.02,
            importancePct: 28.1,
          },
        ],
      })
    );
  }

  return res.end(JSON.stringify({ ready: true }));
});

await new Promise((resolve) => stubMlServer.listen(0, '127.0.0.1', resolve));
const { port: stubPort } = stubMlServer.address();
process.env.ML_SERVICE_URL = `http://127.0.0.1:${stubPort}`;
process.env.ML_SERVICE_TIMEOUT_MS = '600';

const { default: app } = await import('../src/app.js');
const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { validateAuthEnv } = await import('../src/config/env.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { LoanApplication } = await import('../src/models/LoanApplication.js');
const { RiskAssessment } = await import('../src/models/RiskAssessment.js');
const { AuditLog, AUDIT_ACTIONS } = await import('../src/models/AuditLog.js');
const { Counter } = await import('../src/models/Counter.js');

const PASSWORD = 'Str0ng!Password#2026';

const validAppPayload = (overrides = {}) => ({
  applicant: {
    fullName: 'Sensitive Name PII',
    email: 'private.pii@example.com',
    phoneNumber: '+1 555-999-8888',
  },
  employment: {
    employmentType: 'salaried',
    employerName: 'Private Employer Corp',
    employmentYears: 4,
  },
  financial: {
    annualIncome: 84000,
    monthlyIncome: 7000,
    existingDebt: 15000,
    monthlyDebtPayment: 1400,
    ...(overrides.financial || {}),
  },
  loan: {
    requestedLoanAmount: 28000,
    loanPurpose: 'business',
    loanTermMonths: 60,
  },
  credit: {
    creditScore: 740,
    creditHistoryYears: 9,
    previousDefaults: 0,
    latePayments: 1,
  },
  status: overrides.status ?? 'pending_review',
});

describe('FinRisk AI Phase 4 — Risk Assessments, ML Client & SHAP Persistence', () => {
  let analyst1Agent;
  let analyst2Agent;
  let adminAgent;
  let appId;
  let withdrawnAppId;
  let zeroIncomeAppId;
  let assessment1Id;

  before(async () => {
    validateAuthEnv();
    await connectDatabase();
    assert.equal(mongoose.connection.name, TEST_DB_NAME);

    await Promise.all([
      User.deleteMany({}),
      LoanApplication.deleteMany({}),
      RiskAssessment.deleteMany({}),
      AuditLog.deleteMany({}),
      Counter.deleteMany({}),
    ]);

    await User.create({
      fullName: 'Analyst One',
      email: 'a1@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ANALYST,
    });
    await User.create({
      fullName: 'Analyst Two',
      email: 'a2@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ANALYST,
    });
    await User.create({
      fullName: 'Admin One',
      email: 'admin@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ADMIN,
    });

    analyst1Agent = request.agent(app);
    analyst2Agent = request.agent(app);
    adminAgent = request.agent(app);

    await analyst1Agent.post('/api/v1/auth/login').send({ email: 'a1@finrisk.local', password: PASSWORD }).expect(200);
    await analyst2Agent.post('/api/v1/auth/login').send({ email: 'a2@finrisk.local', password: PASSWORD }).expect(200);
    await adminAgent.post('/api/v1/auth/login').send({ email: 'admin@finrisk.local', password: PASSWORD }).expect(200);

    const r1 = await analyst1Agent.post('/api/v1/applications').send(validAppPayload());
    appId = r1.body.data.application.id;

    const r2 = await analyst1Agent.post('/api/v1/applications').send(validAppPayload({ status: 'draft' }));
    withdrawnAppId = r2.body.data.application.id;
    await analyst1Agent.patch(`/api/v1/applications/${withdrawnAppId}`).send({ status: 'withdrawn' });

    const r3 = await analyst1Agent
      .post('/api/v1/applications')
      .send(validAppPayload({ financial: { annualIncome: 0, monthlyIncome: 0, existingDebt: 0, monthlyDebtPayment: 0 } }));
    zeroIncomeAppId = r3.body.data.application.id;
  });

  after(async () => {
    await new Promise((resolve) => stubMlServer.close(resolve));
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('creates an immutable risk assessment, sends ZERO PII to ML service, derives DTI, and logs audit event', async () => {
    lastReceivedBodies = [];
    mlMode = 'ok';

    const res = await analyst1Agent.post(`/api/v1/applications/${appId}/assessments`);
    assert.equal(res.status, 201);
    const assessment = res.body.data.assessment;

    assert.equal(assessment.assessmentNumber, 1);
    assert.equal(assessment.modelName, 'xgboost');
    assert.equal(assessment.modelVersion, 'v1.0.0');
    assert.equal(assessment.defaultProbability, 0.3125);
    assert.equal(assessment.riskLabel, 'high_risk');
    assert.equal(assessment.featureSnapshot.debtToIncomeRatio, 20);
    assert.equal(assessment.explanation.contributions.length, 2);
    assessment1Id = assessment.id;

    // Verify strictly NO PII was transmitted to the ML microservice
    assert.ok(lastReceivedBodies.length >= 2);
    for (const reqItem of lastReceivedBodies) {
      assert.equal('fullName' in reqItem.body, false);
      assert.equal('email' in reqItem.body, false);
      assert.equal('phoneNumber' in reqItem.body, false);
      assert.equal('employerName' in reqItem.body, false);
    }

    const audit = await AuditLog.findOne({
      targetId: assessment.id,
      action: AUDIT_ACTIONS.ASSESSMENT_CREATED,
    });
    assert.ok(audit);
    assert.equal(audit.metadata.modelVersion, 'v1.0.0');
  });

  it('preserves immutable assessment history across multiple runs', async () => {
    const res = await analyst1Agent.post(`/api/v1/applications/${appId}/assessments`);
    assert.equal(res.status, 201);
    assert.equal(res.body.data.assessment.assessmentNumber, 2);

    const hist = await analyst1Agent.get(`/api/v1/applications/${appId}/assessments`);
    assert.equal(hist.status, 200);
    assert.equal(hist.body.data.assessments.length, 2);
    assert.equal(hist.body.data.assessments[0].assessmentNumber, 2);
    assert.equal(hist.body.data.assessments[1].assessmentNumber, 1);
  });

  it('updates live dashboard highRiskApplications from persisted assessments', async () => {
    const dash = await analyst1Agent.get('/api/v1/dashboard/overview');
    assert.equal(dash.status, 200);
    assert.equal(dash.body.data.highRiskApplications, 1);
    assert.equal(dash.body.data.highRiskState.available, true);
  });

  it('enforces analyst ownership and allows admin cross-user access', async () => {
    const crossList = await analyst2Agent.get('/api/v1/assessments');
    assert.equal(crossList.status, 200);
    assert.equal(crossList.body.data.assessments.length, 0);

    const crossDetail = await analyst2Agent.get(`/api/v1/assessments/${assessment1Id}`);
    assert.equal(crossDetail.status, 404);

    const crossExp = await analyst2Agent.get(`/api/v1/assessments/${assessment1Id}/explanation`);
    assert.equal(crossExp.status, 404);

    const crossCreate = await analyst2Agent.post(`/api/v1/applications/${appId}/assessments`);
    assert.equal(crossCreate.status, 404);

    const adminDetail = await adminAgent.get(`/api/v1/assessments/${assessment1Id}`);
    assert.equal(adminDetail.status, 200);
    assert.equal(adminDetail.body.data.assessment.id, assessment1Id);
  });

  it('returns global explainability proxied from FastAPI', async () => {
    const res = await analyst1Agent.get('/api/v1/assessments/explainability/global');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.modelVersion, 'v1.0.0');
    assert.equal(res.body.data.features.length, 1);
  });

  it('rejects withdrawn applications and zero monthly income cleanly', async () => {
    const withdrawnRes = await analyst1Agent.post(`/api/v1/applications/${withdrawnAppId}/assessments`);
    assert.equal(withdrawnRes.status, 400);

    const zeroIncRes = await analyst1Agent.post(`/api/v1/applications/${zeroIncomeAppId}/assessments`);
    assert.equal(zeroIncRes.status, 400);
  });

  it('handles ML model-not-ready (503), invalid response (502), version mismatch (502), and timeout (504)', async () => {
    mlMode = 'not_ready';
    const rNotReady = await analyst1Agent.post(`/api/v1/applications/${appId}/assessments`);
    assert.equal(rNotReady.status, 503);

    mlMode = 'invalid_response';
    const rInvalid = await analyst1Agent.post(`/api/v1/applications/${appId}/assessments`);
    assert.equal(rInvalid.status, 502);

    mlMode = 'version_mismatch';
    const rMismatch = await analyst1Agent.post(`/api/v1/applications/${appId}/assessments`);
    assert.equal(rMismatch.status, 502);

    mlMode = 'timeout';
    const rTimeout = await analyst1Agent.post(`/api/v1/applications/${appId}/assessments`);
    assert.equal(rTimeout.status, 504);

    // Ensure no bogus assessment rows were persisted during any error case
    const count = await RiskAssessment.countDocuments({ applicationRef: appId });
    assert.equal(count, 2);
  });
});
