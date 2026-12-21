import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';

// Force test mode BEFORE importing app/env
process.env.NODE_ENV = 'test';

const TEST_DB_NAME = process.env.MONGODB_TEST_DB_NAME?.trim() || 'finrisk_ai_test_phase2b';
const ORIGINAL_DB_NAME = process.env.MONGODB_DB_NAME?.trim() || 'finrisk_ai';

if (TEST_DB_NAME === ORIGINAL_DB_NAME || TEST_DB_NAME === 'test') {
  throw new Error(
    `Safety abort: MONGODB_TEST_DB_NAME ("${TEST_DB_NAME}") must differ from development/default databases.`
  );
}

// Override MONGODB_DB_NAME solely for this isolated test process
process.env.MONGODB_DB_NAME = TEST_DB_NAME;

const { default: app } = await import('../src/app.js');
const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { env, validateAuthEnv } = await import('../src/config/env.js');
const { User, USER_ROLES } = await import('../src/models/User.js');

const STRONG_PASSWORD = 'Str0ng!Password#2026';

const extractCookiePair = (setCookieHeaders, cookieName) => {
  const cookies = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  const match = cookies.find((c) => c.startsWith(`${cookieName}=`));
  return match || null;
};

describe('FinRisk AI Phase 2B — Authentication, RBAC & User Management', () => {
  let analystAgent;
  let adminAgent;
  let analystUser;
  let adminUser;
  let inactiveUser;

  before(async () => {
    validateAuthEnv();
    await connectDatabase();

    assert.equal(
      mongoose.connection.name,
      TEST_DB_NAME,
      'Must connect exclusively to isolated test database'
    );

    await User.deleteMany({});

    // Create a dedicated test admin directly via Mongoose (never via public register)
    adminUser = await User.create({
      fullName: 'Test Admin',
      email: 'admin.test@finrisk.local',
      password: STRONG_PASSWORD,
      role: USER_ROLES.ADMIN,
      isActive: true,
    });

    // Create an inactive user directly via Mongoose
    inactiveUser = await User.create({
      fullName: 'Inactive Analyst',
      email: 'inactive.test@finrisk.local',
      password: STRONG_PASSWORD,
      role: USER_ROLES.ANALYST,
      isActive: false,
    });

    analystAgent = request.agent(app);
    adminAgent = request.agent(app);
  });

  after(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === TEST_DB_NAME) {
      await mongoose.connection.dropDatabase();
    }
    await disconnectDatabase();
  });

  it('reports live connected database on GET /api/v1/health with Helmet headers', async () => {
    const res = await request(app).get('/api/v1/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.database.status, 'connected');
    assert.equal(res.body.database.readyState, 1);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  it('registers a new analyst, hashes password in MongoDB, sets HTTP-only cookie, and blocks role escalation', async () => {
    const res = await analystAgent.post('/api/v1/auth/register').send({
      fullName: 'Maya Patel',
      email: 'Maya.Patel@FinRisk.Local',
      password: STRONG_PASSWORD,
      role: 'admin', // attempted privilege escalation must be ignored
      isActive: false,
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);

    const user = res.body.data.user;
    assert.equal(user.fullName, 'Maya Patel');
    assert.equal(user.email, 'maya.patel@finrisk.local');
    assert.equal(user.role, 'analyst');
    assert.equal(user.isActive, true);
    assert.equal('password' in user, false);

    const authCookie = extractCookiePair(res.headers['set-cookie'], env.jwtCookieName);
    assert.ok(authCookie, 'HTTP-only auth cookie must be set');
    assert.match(authCookie, /HttpOnly/i);
    assert.match(authCookie, /SameSite=Lax/i);

    const stored = await User.findOne({ email: 'maya.patel@finrisk.local' }).select('+password');
    assert.ok(stored, 'User record must exist in MongoDB');
    assert.notEqual(stored.password, STRONG_PASSWORD, 'Password must never be stored in plaintext');
    assert.equal(await bcrypt.compare(STRONG_PASSWORD, stored.password), true);

    analystUser = stored;
  });

  it('rejects duplicate registration (case-insensitive email)', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Duplicate User',
      email: 'MAYA.PATEL@FINRISK.LOCAL',
      password: STRONG_PASSWORD,
    });

    assert.equal(res.status, 409);
    assert.equal(res.body.success, false);
  });

  it('rejects invalid email format during registration', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Bad Email',
      email: 'not-an-email',
      password: STRONG_PASSWORD,
    });

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
    assert.ok(res.body.error.details?.email);
  });

  it('rejects weak password during registration', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Weak Pass',
      email: 'weak@finrisk.local',
      password: 'password123',
    });

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
    assert.ok(res.body.error.details?.password);
  });

  it('returns current authenticated user from GET /api/v1/auth/me', async () => {
    const res = await analystAgent.get('/api/v1/auth/me');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.user.email, 'maya.patel@finrisk.local');
    assert.equal('password' in res.body.data.user, false);
  });

  it('logs out cleanly and clears the HTTP-only auth cookie', async () => {
    const res = await analystAgent.post('/api/v1/auth/logout');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);

    const clearedCookie = extractCookiePair(res.headers['set-cookie'], env.jwtCookieName);
    assert.ok(clearedCookie, 'Logout must send Set-Cookie clearing directive');
    assert.match(clearedCookie, /Expires=Thu, 01 Jan 1970|Max-Age=0/i);

    const afterLogoutMe = await analystAgent.get('/api/v1/auth/me');
    assert.equal(afterLogoutMe.status, 401);
  });

  it('rejects missing JWT on GET /api/v1/auth/me', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
  });

  it('rejects invalid JWT on GET /api/v1/auth/me', async () => {
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', `${env.jwtCookieName}=invalid.jwt.value`);
    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
  });

  it('rejects expired JWT on GET /api/v1/auth/me', async () => {
    const expiredToken = jwt.sign(
      { sub: analystUser._id.toString(), role: analystUser.role },
      env.jwtSecret,
      {
        expiresIn: -10,
        issuer: 'finrisk-ai-api',
        audience: 'finrisk-ai-client',
      }
    );

    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', `${env.jwtCookieName}=${expiredToken}`);
    assert.equal(res.status, 401);
    assert.match(res.body.error.message, /expired/i);
  });

  it('rejects incorrect password and unknown email with identical generic error message', async () => {
    const wrongPassRes = await request(app).post('/api/v1/auth/login').send({
      email: 'maya.patel@finrisk.local',
      password: 'Wrong!Password1',
    });
    const unknownEmailRes = await request(app).post('/api/v1/auth/login').send({
      email: 'nobody@finrisk.local',
      password: 'Wrong!Password1',
    });

    assert.equal(wrongPassRes.status, 401);
    assert.equal(unknownEmailRes.status, 401);
    assert.equal(wrongPassRes.body.error.message, unknownEmailRes.body.error.message);
  });

  it('rejects inactive user login', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      email: inactiveUser.email,
      password: STRONG_PASSWORD,
    });

    assert.equal(res.status, 403);
    assert.match(res.body.error.message, /inactive/i);
  });

  it('allows valid analyst login and denies analyst access to admin routes', async () => {
    const loginRes = await analystAgent.post('/api/v1/auth/login').send({
      email: 'maya.patel@finrisk.local',
      password: STRONG_PASSWORD,
    });

    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.user.role, 'analyst');

    const adminListRes = await analystAgent.get('/api/v1/users');
    assert.equal(adminListRes.status, 403);

    const adminStatusRes = await analystAgent
      .patch(`/api/v1/users/${inactiveUser._id}/status`)
      .send({ isActive: true });
    assert.equal(adminStatusRes.status, 403);
  });

  it('allows admin login, listing users, toggling status, blocking self-deactivation, and invalidating deactivated sessions', async () => {
    const loginRes = await adminAgent.post('/api/v1/auth/login').send({
      email: adminUser.email,
      password: STRONG_PASSWORD,
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.user.role, 'admin');

    const listRes = await adminAgent.get('/api/v1/users');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.data.users.length >= 3);
    for (const u of listRes.body.data.users) {
      assert.equal('password' in u, false);
    }

    // Prevent admin self-deactivation
    const selfDeactivateRes = await adminAgent
      .patch(`/api/v1/users/${adminUser._id}/status`)
      .send({ isActive: false });
    assert.equal(selfDeactivateRes.status, 400);

    // Deactivate analyst user
    const deactivateRes = await adminAgent
      .patch(`/api/v1/users/${analystUser._id}/status`)
      .send({ isActive: false });
    assert.equal(deactivateRes.status, 200);
    assert.equal(deactivateRes.body.data.user.isActive, false);

    // Existing analyst session must immediately be rejected on next /auth/me call
    const revokedMe = await analystAgent.get('/api/v1/auth/me');
    assert.equal(revokedMe.status, 403);

    // Reactivate analyst user
    const reactivateRes = await adminAgent
      .patch(`/api/v1/users/${analystUser._id}/status`)
      .send({ isActive: true });
    assert.equal(reactivateRes.status, 200);
    assert.equal(reactivateRes.body.data.user.isActive, true);
  });
});
