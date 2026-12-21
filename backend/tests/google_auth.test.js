import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.GOOGLE_CLIENT_ID = '';

describe('Google Sign-In Unit & Contract Tests (no live Google credentials required)', () => {
  it('GET /api/v1/auth/google/config reports enabled=false when GOOGLE_CLIENT_ID is unset', async () => {
    const appMod = await import('../src/app.js');
    const app = appMod.default;

    const res = await request(app).get('/api/v1/auth/google/config');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.enabled, false);
    assert.equal(res.body.data.clientId, null);
  });

  it('POST /api/v1/auth/google fails honestly with 503 when GOOGLE_CLIENT_ID is unset', async () => {
    const appMod = await import('../src/app.js');
    const app = appMod.default;

    const res = await request(app)
      .post('/api/v1/auth/google')
      .send({ credential: 'fake-id-token' });
    assert.equal(res.status, 503);
    assert.match(res.body.error.message, /GOOGLE_CLIENT_ID/i);
  });

  it('authenticateWithGoogle rejects missing tokens and unverified emails cleanly', async () => {
    const { authenticateWithGoogle } = await import('../src/services/authService.js');

    await assert.rejects(
      () =>
        authenticateWithGoogle(
          { credential: '   ' },
          { verifyTokenFn: async () => ({ sub: '1', email: 'a@b.com', email_verified: true }) }
        ),
      (err) => err.statusCode === 400
    );

    await assert.rejects(
      () =>
        authenticateWithGoogle(
          { credential: 'valid-shape-token' },
          { verifyTokenFn: async () => ({ sub: '1', email: 'a@b.com', email_verified: false }) }
        ),
      (err) => err.statusCode === 401
    );

    // Ensure failed invalid-token verification maps to 401 without touching MongoDB
    await assert.rejects(
      () =>
        authenticateWithGoogle(
          { credential: 'bad-signature' },
          {
            verifyTokenFn: async () => {
              throw new Error('Token signature invalid');
            },
          }
        ),
      (err) => err.statusCode === 401
    );

    assert.equal(mongoose.connection.readyState, 0);
  });
});
