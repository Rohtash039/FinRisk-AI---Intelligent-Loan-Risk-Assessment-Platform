import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.MONGODB_DB_NAME = 'finrisk_ai_test_phase7';

describe('Phase 7 — Compliance PDF Reports, CSV Exports, Correlation IDs & Readiness', () => {
  let app;
  let connectDatabase;
  let disconnectDatabase;
  let sanitizeCsvCell;
  let User;
  let LoanApplication;
  let RiskAssessment;
  let Report;

  let analyst1Agent;
  let analyst2Agent;
  let adminAgent;
  let analyst1User;
  let analyst1App;
  let analyst1Assessment;
  let generatedReportId;

  before(async () => {
    const dbMod = await import('../src/config/database.js');
    connectDatabase = dbMod.connectDatabase;
    disconnectDatabase = dbMod.disconnectDatabase;

    const csvMod = await import('../src/services/reports/csvSanitizer.js');
    sanitizeCsvCell = csvMod.sanitizeCsvCell;

    const appMod = await import('../src/app.js');
    app = appMod.default;

    const modelsMod = await import('../src/models/index.js');
    User = modelsMod.User;
    LoanApplication = modelsMod.LoanApplication;
    RiskAssessment = modelsMod.RiskAssessment;
    Report = modelsMod.Report;

    await connectDatabase();
    await mongoose.connection.db.dropDatabase();

    analyst1Agent = request.agent(app);
    analyst2Agent = request.agent(app);
    adminAgent = request.agent(app);

    const r1 = await analyst1Agent.post('/api/v1/auth/register').send({
      fullName: 'Phase7 Analyst One',
      email: 'analyst1.p7@finrisk.test',
      password: 'StrongPassword123!',
    });
    assert.equal(r1.status, 201);
    analyst1User = r1.body.data.user;
    await analyst1Agent.post('/api/v1/auth/login').send({
      email: 'analyst1.p7@finrisk.test',
      password: 'StrongPassword123!',
    });

    await analyst2Agent.post('/api/v1/auth/register').send({
      fullName: 'Phase7 Analyst Two',
      email: 'analyst2.p7@finrisk.test',
      password: 'StrongPassword123!',
    });
    await analyst2Agent.post('/api/v1/auth/login').send({
      email: 'analyst2.p7@finrisk.test',
      password: 'StrongPassword123!',
    });

    await User.create({
      fullName: 'Phase7 Admin',
      email: 'admin.p7@finrisk.test',
      password: 'StrongPassword123!',
      role: 'admin',
      isActive: true,
    });
    await adminAgent.post('/api/v1/auth/login').send({
      email: 'admin.p7@finrisk.test',
      password: 'StrongPassword123!',
    });

    // Include formula-like value in employerName/notes to test CSV injection neutralization
    analyst1App = await LoanApplication.create({
      applicationId: 'FR-2026-000701',
      applicant: {
        fullName: 'Test Report Borrower',
        email: 'secret.borrower.p7@example.com',
        phoneNumber: '+15551112222',
      },
      employment: {
        employmentType: 'salaried',
        employerName: '=CMD|"/C calc"!A0',
        employmentYears: 5,
      },
      financial: {
        annualIncome: 92000,
        monthlyIncome: 7666,
        existingDebt: 12000,
        monthlyDebtPayment: 550,
      },
      loan: {
        requestedLoanAmount: 28000,
        loanPurpose: 'home',
        loanTermMonths: 60,
      },
      credit: {
        creditScore: 675,
        creditHistoryYears: 8,
        previousDefaults: 0,
        latePayments: 1,
      },
      analystNotes: 'Verified pay stubs; conservative repayment capacity noted.',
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
      defaultProbability: 0.2845,
      prediction: 1,
      riskLabel: 'high_risk',
      decisionThreshold: 0.2252,
      featureSnapshot: {
        requestedLoanAmount: 28000,
        loanTermMonths: 60,
        annualIncome: 92000,
        debtToIncomeRatio: 0.0717,
        employmentYears: 5,
        creditScore: 675,
        creditHistoryYears: 8,
        latePayments: 1,
        loanPurpose: 'home',
      },
      explanation: {
        method: 'TreeSHAP',
        explanationSpace: 'log_odds_uncalibrated_xgboost',
        calibrationApplied: true,
        calibrationNote: 'TreeSHAP explains uncalibrated XGBoost log-odds margin.',
        baseValue: 0.001883,
        shapSum: 0.29,
        uncalibratedMargin: 0.291883,
        uncalibratedProbability: 0.5725,
        additivityError: 1.1e-7,
        rawEncodedFeatureCount: 14,
        contributions: [
          {
            featureName: 'latePayments',
            displayName: 'Late Payments',
            featureValue: 1,
            shapValue: 0.21,
            absShapValue: 0.21,
            direction: 'increases_risk',
          },
          {
            featureName: 'creditScore',
            displayName: 'Credit Score',
            featureValue: 675,
            shapValue: -0.11,
            absShapValue: 0.11,
            direction: 'decreases_risk',
          },
        ],
        topRiskIncreasing: [
          {
            featureName: 'latePayments',
            displayName: 'Late Payments',
            featureValue: 1,
            shapValue: 0.21,
            absShapValue: 0.21,
            direction: 'increases_risk',
          },
        ],
        topRiskDecreasing: [
          {
            featureName: 'creditScore',
            displayName: 'Credit Score',
            featureValue: 675,
            shapValue: -0.11,
            absShapValue: 0.11,
            direction: 'decreases_risk',
          },
        ],
      },
      status: 'completed',
      assessedAt: new Date(),
    });
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('propagates X-Request-ID correlation headers and serves /health/live + /health/ready', async () => {
    const live = await request(app)
      .get('/api/v1/health/live')
      .set('X-Request-ID', 'trace-phase7-001');
    assert.equal(live.status, 200);
    assert.equal(live.headers['x-request-id'], 'trace-phase7-001');
    assert.equal(live.body.status, 'alive');

    const ready = await request(app).get('/api/v1/health/ready');
    assert.equal(ready.status, 200);
    assert.ok(ready.headers['x-request-id']);
    assert.equal(ready.body.dependencies.database.status, 'connected');
    assert.ok(['ready', 'degraded'].includes(ready.body.overallStatus));
  });

  it('neutralizes CSV spreadsheet formula injection patterns', () => {
    assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(sanitizeCsvCell('+1+2'), "'+1+2");
    assert.equal(sanitizeCsvCell('-5+10'), "'-5+10");
    assert.equal(sanitizeCsvCell('@cmd'), "'@cmd");
    assert.equal(sanitizeCsvCell('  =1+1'), "'  =1+1");
    assert.equal(sanitizeCsvCell('Normal text, ok'), '"Normal text, ok"');
    assert.equal(sanitizeCsvCell(42.5), '42.5');
  });

  it('rejects unauthenticated report generation and CSV exports', async () => {
    const r1 = await request(app)
      .post('/api/v1/reports/risk-assessment')
      .send({ assessmentId: analyst1Assessment._id.toString() });
    assert.equal(r1.status, 401);

    const r2 = await request(app).get('/api/v1/reports/exports/assessments.csv');
    assert.equal(r2.status, 401);
  });

  it('generates a real Risk Assessment PDF stored in private GridFS and downloads valid %PDF bytes', async () => {
    const createRes = await analyst1Agent
      .post('/api/v1/reports/risk-assessment')
      .send({ assessmentId: analyst1Assessment._id.toString() });

    assert.equal(createRes.status, 201);
    const report = createRes.body.data.report;
    assert.match(report.reportId, /^RP-\d{4}-\d{6}$/);
    assert.equal(report.reportType, 'risk_assessment_pdf');
    assert.ok(report.sizeBytes > 1000);
    assert.equal(report.metadata.modelVersion, 'v1.0.0');
    generatedReportId = report.id;

    const dlRes = await analyst1Agent
      .get(`/api/v1/reports/${generatedReportId}/download`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers['content-type'], 'application/pdf');
    assert.equal(dlRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(dlRes.body.subarray(0, 5).toString('utf8'), '%PDF-');
  });

  it('generates a structured Financial Credit Memo PDF cleanly without fabricating policy citations', async () => {
    const res = await analyst1Agent.post('/api/v1/reports/credit-memo').send({
      applicationId: analyst1App._id.toString(),
      includePolicyEvidence: false,
    });
    assert.equal(res.status, 201);
    const memo = res.body.data.report;
    assert.equal(memo.reportType, 'credit_memo_pdf');
    assert.equal(memo.metadata.hasAssessment, true);
    assert.equal(memo.metadata.citationCount, 0);
    assert.ok(memo.sizeBytes > 1000);
  });

  it('enforces ownership isolation on reports and permits admin access', async () => {
    const crossGet = await analyst2Agent.get(`/api/v1/reports/${generatedReportId}`);
    assert.equal(crossGet.status, 404);

    const crossDl = await analyst2Agent.get(`/api/v1/reports/${generatedReportId}/download`);
    assert.equal(crossDl.status, 404);

    const crossDel = await analyst2Agent.delete(`/api/v1/reports/${generatedReportId}`);
    assert.equal(crossDel.status, 404);

    const adminGet = await adminAgent.get(`/api/v1/reports/${generatedReportId}`);
    assert.equal(adminGet.status, 200);
  });

  it('exports sanitized, PII-minimized CSVs for assessments, applications, and portfolio summary', async () => {
    const assessCsv = await analyst1Agent.get('/api/v1/reports/exports/assessments.csv');
    assert.equal(assessCsv.status, 200);
    assert.match(assessCsv.headers['content-type'], /text\/csv/);
    assert.ok(assessCsv.text.includes('FR-2026-000701'));
    assert.ok(!assessCsv.text.includes('secret.borrower.p7@example.com'));
    assert.ok(!assessCsv.text.includes('+15551112222'));

    const appsCsv = await analyst1Agent.get('/api/v1/reports/exports/applications.csv');
    assert.equal(appsCsv.status, 200);
    assert.ok(appsCsv.text.includes('FR-2026-000701'));
    assert.ok(!appsCsv.text.includes('secret.borrower.p7@example.com'));

    const portfolioCsv = await analyst1Agent.get('/api/v1/reports/exports/portfolio.csv');
    assert.equal(portfolioCsv.status, 200);
    assert.ok(portfolioCsv.text.includes('application_status'));
    assert.ok(portfolioCsv.text.includes('latest_risk_classification'));

    // Analyst 2 sees zero of Analyst 1's exported rows
    const otherAssessCsv = await analyst2Agent.get('/api/v1/reports/exports/assessments.csv');
    assert.equal(otherAssessCsv.status, 200);
    assert.ok(!otherAssessCsv.text.includes('FR-2026-000701'));
  });

  it('deletes a report cleanly and removes its GridFS reference', async () => {
    const delRes = await analyst1Agent.delete(`/api/v1/reports/${generatedReportId}`);
    assert.equal(delRes.status, 200);

    const afterGet = await analyst1Agent.get(`/api/v1/reports/${generatedReportId}`);
    assert.equal(afterGet.status, 404);

    const doc = await Report.findById(generatedReportId).lean();
    assert.equal(doc.isDeleted, true);
    assert.equal(doc.gridFsFileId, null);
  });
});
