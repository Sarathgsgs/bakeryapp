import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getSessionSecret,
  isHttpsRequest,
  parseCookieHeader,
  signSessionToken,
  verifySessionToken,
} from '../src/lib/session.ts';

describe('persistent session tokens & cookies', () => {
  it('signs and verifies valid session tokens and rejects tampered or expired tokens', () => {
    const secret = 'test-session-secret-key';
    const now = 1_700_000_000_000;
    const token = signSessionToken(
      { userId: 42, uid: 'firebase_uid_42', email: 'owner@example.com' },
      { secret, ttlMs: 60_000, nowMs: now },
    );

    const verified = verifySessionToken(token, { secret, nowMs: now + 30_000 });
    assert.deepEqual(verified, {
      userId: 42,
      uid: 'firebase_uid_42',
      email: 'owner@example.com',
      iat: now,
      exp: now + 60_000,
    });

    assert.equal(verifySessionToken(token, { secret, nowMs: now + 60_001 }), null);
    assert.equal(verifySessionToken(`${token}tampered`, { secret, nowMs: now + 1000 }), null);
    assert.equal(verifySessionToken(token, { secret: 'wrong-secret', nowMs: now + 1000 }), null);
  });

  it('derives deterministic secret across restarts when DATABASE_URL is configured', () => {
    const env = {
      DATABASE_URL: 'postgresql://user:pass@host/db',
      FIREBASE_PROJECT_ID: 'demo-proj',
    } as unknown as NodeJS.ProcessEnv;

    const a = getSessionSecret(env);
    const b = getSessionSecret(env);
    assert.equal(a, b);
    assert.equal(a.length, 64);

    const explicit = getSessionSecret({ ...env, SESSION_SECRET: 'custom-secret' } as NodeJS.ProcessEnv);
    assert.equal(explicit, 'custom-secret');
  });

  it('parses Cookie headers and detects HTTPS proxy headers safely', () => {
    const cookies = parseCookieHeader('foo=bar; vb_session=v1.abc%2Bdef.sig; empty=');
    assert.equal(cookies['foo'], 'bar');
    assert.equal(cookies['vb_session'], 'v1.abc+def.sig');
    assert.equal(cookies['empty'], '');

    assert.equal(
      isHttpsRequest({ secure: false, headers: { 'x-forwarded-proto': 'https, http' } }),
      true,
    );
    assert.equal(
      isHttpsRequest({ secure: false, headers: { 'x-forwarded-proto': 'http' } }),
      false,
    );
  });
});

