import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';

const TEST_DB_NAME = process.env.MONGODB_TEST_DB_NAME?.trim() || 'finrisk_ai_test_phase2c';
const ORIGINAL_DB_NAME = process.env.MONGODB_DB_NAME?.trim() || 'finrisk_ai';

if (TEST_DB_NAME === ORIGINAL_DB_NAME || TEST_DB_NAME === 'test') {
  throw new Error(
    `Safety abort: MONGODB_TEST_DB_NAME ("${TEST_DB_NAME}") must differ from development/default databases.`
  );
}

process.env.MONGODB_DB_NAME = TEST_DB_NAME;

const { default: app } = await import('../src/app.js');
const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { validateAuthEnv } = await import('../src/config/env.js');
const { User, USER_ROLES } = await import('../src/models/User.js');
const { LoanApplication } = await import('../src/models/LoanApplication.js');
const { AuditLog, AUDIT_ACTIONS } = await import('../src/models/AuditLog.js');
const { Counter } = await import('../src/models/Counter.js');

const PASSWORD = 'Str0ng!Password#2026';

const buildValidPayload = (overrides = {}) => ({
  applicant: {
    fullName: 'Rahul Sharma',
    email: 'rahul.sharma@example.com',
    phoneNumber: '+1 555-010-2040',
    ...(overrides.applicant || {}),
  },
  employment: {
    employmentType: 'salaried',
    employerName: 'Northstar Systems',
    employmentYears: 5,
    ...(overrides.employment || {}),
  },
  financial: {
    annualIncome: 120000,
    monthlyIncome: 10000,
    existingDebt: 24000,
    monthlyDebtPayment: 2000,
    ...(overrides.financial || {}),
  },
  loan: {
    requestedLoanAmount: 50000,
    loanPurpose: 'business',
    loanTermMonths: 36,
    ...(overrides.loan || {}),
  },
  credit: {
    creditScore: 735,
    creditHistoryYears: 8,
    previousDefaults: 0,
    latePayments: 1,
    ...(overrides.credit || {}),
  },
  status: overrides.status ?? 'pending_review',
  analystNotes: overrides.analystNotes ?? 'Initial intake verified.',
});

describe('FinRisk AI Phase 2C — Loan Applications, Audit Logs & Live Dashboard', () => {
  let analyst1Agent;
  let analyst2Agent;
  let adminAgent;
  let analyst1;
  let createdAppId;
  let createdAppMongoId;
  let analyst2AppMongoId;

  before(async () => {
    validateAuthEnv();
    await connectDatabase();

    assert.equal(mongoose.connection.name, TEST_DB_NAME);

    await Promise.all([
      User.deleteMany({}),
      LoanApplication.deleteMany({}),
      AuditLog.deleteMany({}),
      Counter.deleteMany({}),
    ]);

    analyst1 = await User.create({
      fullName: 'Analyst One',
      email: 'analyst1@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ANALYST,
    });

    await User.create({
      fullName: 'Analyst Two',
      email: 'analyst2@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ANALYST,
    });

    await User.create({
      fullName: 'Admin User',
      email: 'admin@finrisk.local',
      password: PASSWORD,
      role: USER_ROLES.ADMIN,
    });

    analyst1Agent = request.agent(app);
    analyst2Agent = request.agent(app);
    adminAgent = request.agent(app);

    await analyst1Agent
      .post('/api/v1/auth/login')
      .send({ email: 'analyst1@finrisk.local', password: PASSWORD })
      .expect(200);

    await analyst2Agent
      .post('/api/v1/auth/login')
      .send({ email: 'analyst2@finrisk.local', password: PASSWORD })
      .expect(200);

    await adminAgent
      .post('/api/v1/auth/login')
      .send({ email: 'admin@finrisk.local', password: PASSWORD })
      .expect(200);
  });

  after(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('returns an honest empty dashboard state with null highRiskApplications when no applications exist', async () => {
    const res = await analyst1Agent.get('/api/v1/dashboard/overview');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.totalApplications, 0);
    assert.equal(res.body.data.totalRequestedLoanAmount, 0);
    assert.equal(res.body.data.highRiskApplications, null);
    assert.equal(res.body.data.highRiskState.available, false);
    assert.equal(res.body.data.recentApplications.length, 0);
    assert.equal(res.body.data.applicationStatusDistribution.length, 4);
    assert.equal(res.body.data.monthlyApplicationTrends.length, 6);
  });

  it('rejects unauthorized application creation', async () => {
    const res = await request(app).post('/api/v1/applications').send(buildValidPayload());
    assert.equal(res.status, 401);
  });

  it('rejects missing required fields', async () => {
    const res = await analyst1Agent.post('/api/v1/applications').send({
      applicant: { fullName: 'Only Name' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
    assert.ok(res.body.error.details);
  });

  it('rejects invalid financial and credit values', async () => {
    const res = await analyst1Agent.post('/api/v1/applications').send(
      buildValidPayload({
        financial: { annualIncome: -1000, monthlyIncome: -50 },
        loan: { requestedLoanAmount: 100 },
        credit: { creditScore: 999 },
      })
    );
    assert.equal(res.status, 400);
    assert.ok(res.body.error.details['financial.annualIncome']);
    assert.ok(res.body.error.details['loan.requestedLoanAmount']);
    assert.ok(res.body.error.details['credit.creditScore']);
  });

  it('creates a valid loan application with unique generated FR-YYYY-XXXXXX ID, ignores immutable spoofed fields, and writes audit log', async () => {
    const res = await analyst1Agent.post('/api/v1/applications').send({
      ...buildValidPayload(),
      applicationId: 'SPOOFED-999',
      createdBy: new mongoose.Types.ObjectId().toString(),
    });

    assert.equal(res.status, 201);
    const created = res.body.data.application;
    assert.match(created.applicationId, /^FR-\d{4}-\d{6}$/);
    assert.notEqual(created.applicationId, 'SPOOFED-999');
    assert.equal(created.createdBy, analyst1._id.toString());
    assert.equal(created.applicant.fullName, 'Rahul Sharma');
    assert.equal(created.status, 'pending_review');

    createdAppMongoId = created.id;
    createdAppId = created.applicationId;

    const audit = await AuditLog.findOne({
      targetId: created.id,
      action: AUDIT_ACTIONS.APPLICATION_CREATED,
    });
    assert.ok(audit, 'Creation audit log must be recorded');
    assert.equal(audit.metadata.loanPurpose, 'business');
    assert.equal(audit.metadata.email, undefined, 'Audit log must not store applicant PII');
  });

  it('generates strictly unique application IDs under concurrent creation', async () => {
    const [r1, r2, r3] = await Promise.all([
      analyst1Agent.post('/api/v1/applications').send(
        buildValidPayload({
          applicant: { fullName: 'Concurrent One', email: 'c1@example.com' },
          loan: { requestedLoanAmount: 25000, loanPurpose: 'personal', loanTermMonths: 24 },
          status: 'draft',
        })
      ),
      analyst1Agent.post('/api/v1/applications').send(
        buildValidPayload({
          applicant: { fullName: 'Concurrent Two', email: 'c2@example.com' },
          loan: { requestedLoanAmount: 75000, loanPurpose: 'home', loanTermMonths: 120 },
          status: 'pending_review',
        })
      ),
      analyst2Agent.post('/api/v1/applications').send(
        buildValidPayload({
          applicant: { fullName: 'Other Analyst App', email: 'other@example.com' },
          loan: { requestedLoanAmount: 40000, loanPurpose: 'vehicle', loanTermMonths: 48 },
          status: 'pending_review',
        })
      ),
    ]);

    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.equal(r3.status, 201);

    const ids = new Set([
      createdAppId,
      r1.body.data.application.applicationId,
      r2.body.data.application.applicationId,
      r3.body.data.application.applicationId,
    ]);
    assert.equal(ids.size, 4, 'All generated application IDs must be strictly unique');

    analyst2AppMongoId = r3.body.data.application.id;
  });

  it('lists applications scoped to analyst ownership with pagination metadata', async () => {
    const res = await analyst1Agent.get('/api/v1/applications?page=1&limit=2');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.applications.length, 2);
    assert.equal(res.body.data.pagination.totalRecords, 3);
    assert.equal(res.body.data.pagination.totalPages, 2);
    assert.equal(res.body.data.pagination.currentPage, 1);
    assert.equal(res.body.data.pagination.hasNextPage, true);
  });

  it('supports search by applicant name and application ID safely', async () => {
    const byName = await analyst1Agent.get('/api/v1/applications?search=Rahul');
    assert.equal(byName.status, 200);
    assert.equal(byName.body.data.applications.length, 1);
    assert.equal(byName.body.data.applications[0].applicationId, createdAppId);

    const byId = await analyst1Agent.get(`/api/v1/applications?search=${createdAppId}`);
    assert.equal(byId.status, 200);
    assert.equal(byId.body.data.applications.length, 1);
  });

  it('supports status and loanPurpose filtering', async () => {
    const draftRes = await analyst1Agent.get('/api/v1/applications?status=draft');
    assert.equal(draftRes.status, 200);
    assert.equal(draftRes.body.data.applications.length, 1);
    assert.equal(draftRes.body.data.applications[0].status, 'draft');

    const homeRes = await analyst1Agent.get('/api/v1/applications?loanPurpose=home');
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.body.data.applications.length, 1);
    assert.equal(homeRes.body.data.applications[0].loan.loanPurpose, 'home');
  });

  it('fetches individual application details for the owner and blocks unauthorized/cross-analyst access', async () => {
    const ownerRes = await analyst1Agent.get(`/api/v1/applications/${createdAppMongoId}`);
    assert.equal(ownerRes.status, 200);
    assert.equal(ownerRes.body.data.application.applicationId, createdAppId);

    const unauthRes = await request(app).get(`/api/v1/applications/${createdAppMongoId}`);
    assert.equal(unauthRes.status, 401);

    const crossRes = await analyst2Agent.get(`/api/v1/applications/${createdAppMongoId}`);
    assert.equal(crossRes.status, 404);
  });

  it('allows admins to access applications across all analysts', async () => {
    const listRes = await adminAgent.get('/api/v1/applications?limit=10');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.pagination.totalRecords, 4);

    const detailRes = await adminAgent.get(`/api/v1/applications/${analyst2AppMongoId}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.application.id, analyst2AppMongoId);
  });

  it('updates application fields and status validly, blocks immutable field changes, and logs audit events', async () => {
    const res = await analyst1Agent.patch(`/api/v1/applications/${createdAppMongoId}`).send({
      applicationId: 'TAMPERED-123',
      loan: { requestedLoanAmount: 60000 },
      status: 'completed',
      analystNotes: 'Verified documentation complete.',
    });

    assert.equal(res.status, 200);
    const updated = res.body.data.application;
    assert.equal(updated.applicationId, createdAppId);
    assert.equal(updated.loan.requestedLoanAmount, 60000);
    assert.equal(updated.status, 'completed');

    const statusAudit = await AuditLog.findOne({
      targetId: createdAppMongoId,
      action: AUDIT_ACTIONS.APPLICATION_STATUS_CHANGED,
    });
    assert.ok(statusAudit);
    assert.equal(statusAudit.metadata.fromStatus, 'pending_review');
    assert.equal(statusAudit.metadata.toStatus, 'completed');
  });

  it('rejects invalid status transitions from terminal state', async () => {
    const res = await analyst1Agent
      .patch(`/api/v1/applications/${createdAppMongoId}`)
      .send({ status: 'draft' });

    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /Invalid status transition/i);
  });

  it('computes real MongoDB dashboard aggregations respecting ownership and admin scopes', async () => {
    const analystDash = await analyst1Agent.get('/api/v1/dashboard/overview?range=all');
    assert.equal(analystDash.status, 200);
    assert.equal(analystDash.body.data.scope, 'personal');
    assert.equal(analystDash.body.data.totalApplications, 3);
    assert.equal(analystDash.body.data.completedApplications, 1);
    assert.equal(analystDash.body.data.pendingApplications, 1);
    assert.equal(analystDash.body.data.draftApplications, 1);
    assert.equal(analystDash.body.data.totalRequestedLoanAmount, 160000); // 60k + 25k + 75k
    assert.equal(analystDash.body.data.highRiskApplications, null);

    const adminDash = await adminAgent.get('/api/v1/dashboard/overview?range=all');
    assert.equal(adminDash.status, 200);
    assert.equal(adminDash.body.data.scope, 'organization');
    assert.equal(adminDash.body.data.totalApplications, 4);
    assert.equal(adminDash.body.data.totalRequestedLoanAmount, 200000);
  });

  it('soft deletes applications, excludes them from queries and dashboard, and logs deletion audit event', async () => {
    const delRes = await analyst1Agent.delete(`/api/v1/applications/${createdAppMongoId}`);
    assert.equal(delRes.status, 200);
    assert.ok(delRes.body.data.deleted.deletedAt);

    // Record still exists in MongoDB with isDeleted=true
    const rawDoc = await LoanApplication.findById(createdAppMongoId);
    assert.ok(rawDoc);
    assert.equal(rawDoc.isDeleted, true);
    assert.ok(rawDoc.deletedAt);

    // Excluded from normal detail and list queries
    const detailAfter = await analyst1Agent.get(`/api/v1/applications/${createdAppMongoId}`);
    assert.equal(detailAfter.status, 404);

    const listAfter = await analyst1Agent.get('/api/v1/applications');
    assert.equal(listAfter.body.data.pagination.totalRecords, 2);

    // Excluded from dashboard aggregation
    const dashAfter = await analyst1Agent.get('/api/v1/dashboard/overview');
    assert.equal(dashAfter.body.data.totalApplications, 2);
    assert.equal(dashAfter.body.data.totalRequestedLoanAmount, 100000);

    // Audit log recorded
    const delAudit = await AuditLog.findOne({
      targetId: createdAppMongoId,
      action: AUDIT_ACTIONS.APPLICATION_DELETED,
    });
    assert.ok(delAudit);
  });
});
