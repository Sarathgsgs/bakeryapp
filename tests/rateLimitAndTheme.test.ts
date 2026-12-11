import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimitStore } from '../src/middleware/rateLimit.ts';
import { deriveBrandPalette } from '../src/shared/colorTheme.ts';

describe('RateLimitStore', () => {
  it('enforces max requests per window and resets after window expires', () => {
    const store = new RateLimitStore(1000, 2);
    const t0 = 10_000;

    assert.equal(store.consume('ip:1', t0).allowed, true);
    assert.equal(store.consume('ip:1', t0 + 100).allowed, true);
    const blocked = store.consume('ip:1', t0 + 200);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);

    const reset = store.consume('ip:1', t0 + 1001);
    assert.equal(reset.allowed, true);
    assert.equal(reset.remaining, 1);
  });
});

describe('deriveBrandPalette', () => {
  it('computes dark and soft accent tokens from hex', () => {
    const light = deriveBrandPalette('#1F6F54', false);
    assert.equal(light.accent, '#1f6f54');
    assert.equal(light.accentSoft, 'rgba(31, 111, 84, 0.09)');
    assert.match(light.accentDark, /^#[0-9a-f]{6}$/);
  });
});

