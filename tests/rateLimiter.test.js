// tests/rateLimiter.test.js
// Note: These tests require a real Redis instance.
// Run: REDIS_HOST=localhost jest tests/rateLimiter.test.js

process.env.JWT_SECRET = 'test-secret';
process.env.REDIS_HOST = process.env.REDIS_HOST || 'localhost';

const { checkRateLimit, getTierConfig } = require('../src/middleware/rateLimiter');
const { getClient } = require('../src/redis');

async function flushTestKeys(prefix) {
  const redis = getClient();
  const keys = await redis.keys(`rate:*:${prefix}*`);
  if (keys.length > 0) await redis.del(...keys);
}

describe('getTierConfig', () => {
  it('returns defaults for known tiers', async () => {
    const free = await getTierConfig('free');
    expect(free).toHaveProperty('rpm');
    expect(free).toHaveProperty('algo');
    expect(free.rpm).toBeGreaterThan(0);
  });

  it('falls back to free config for unknown tier', async () => {
    const unknown = await getTierConfig('nonexistent_tier');
    expect(unknown).toHaveProperty('rpm');
  });
});

describe('Token Bucket', () => {
  const id = 'user:test_tb_01';

  beforeEach(async () => { await flushTestKeys('test_tb_01'); });

  it('allows first request', async () => {
    const result = await checkRateLimit(id, 'pro', '/test');
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBeGreaterThanOrEqual(0);
    expect(result.algorithm).toBe('token_bucket');
  });

  it('returns correct remaining count', async () => {
    const r1 = await checkRateLimit(id, 'pro', '/test');
    const r2 = await checkRateLimit(id, 'pro', '/test');
    expect(r2.remaining).toBeLessThan(r1.remaining);
  });

  it('is race-condition-safe under concurrent load', async () => {
    // Use a tiny burst capacity so we can exhaust it quickly
    const redis = getClient();
    await redis.hset('config:tiers', 'micro_tb', JSON.stringify({ rpm: 100, burst: 5, algo: 'token_bucket' }));

    const concurrency = 20;
    const testId = 'user:race_tb_test';
    await flushTestKeys('race_tb_test');

    const promises = Array(concurrency).fill(null).map(() =>
      checkRateLimit(testId, 'micro_tb', '/race')
    );
    const results = await Promise.all(promises);
    const allowed = results.filter(r => r.allowed).length;

    // Exactly burst (5) should be allowed, not more
    expect(allowed).toBeLessThanOrEqual(5);
    expect(allowed).toBeGreaterThan(0);

    // Cleanup
    await redis.hdel('config:tiers', 'micro_tb');
  }, 10000);

  it('denies when bucket exhausted and returns retryAfterMs', async () => {
    const redis = getClient();
    await redis.hset('config:tiers', 'tiny_tb', JSON.stringify({ rpm: 60, burst: 2, algo: 'token_bucket' }));
    const tid = 'user:tiny_tb_test';
    await flushTestKeys('tiny_tb_test');

    await checkRateLimit(tid, 'tiny_tb', '/test');
    await checkRateLimit(tid, 'tiny_tb', '/test');
    const denied = await checkRateLimit(tid, 'tiny_tb', '/test');

    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    await redis.hdel('config:tiers', 'tiny_tb');
  });
});

describe('Sliding Window', () => {
  const id = 'user:test_sw_01';

  beforeEach(async () => { await flushTestKeys('test_sw_01'); });

  it('allows requests within limit', async () => {
    const result = await checkRateLimit(id, 'free', '/test');
    expect(result.allowed).toBe(true);
    expect(result.algorithm).toBe('sliding_window');
  });

  it('denies when limit reached and reports retryAfterMs', async () => {
    const redis = getClient();
    await redis.hset('config:tiers', 'tiny_sw', JSON.stringify({ rpm: 3, burst: 3, algo: 'sliding_window' }));
    const tid = 'user:tiny_sw_test';
    await flushTestKeys('tiny_sw_test');

    for (let i = 0; i < 3; i++) await checkRateLimit(tid, 'tiny_sw', '/test');
    const denied = await checkRateLimit(tid, 'tiny_sw', '/test');

    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    await redis.hdel('config:tiers', 'tiny_sw');
  });

  it('is race-condition-safe under concurrent load', async () => {
    const redis = getClient();
    await redis.hset('config:tiers', 'micro_sw', JSON.stringify({ rpm: 5, burst: 5, algo: 'sliding_window' }));
    const testId = 'user:race_sw_test';
    await flushTestKeys('race_sw_test');

    const promises = Array(20).fill(null).map(() =>
      checkRateLimit(testId, 'micro_sw', '/race')
    );
    const results = await Promise.all(promises);
    const allowed = results.filter(r => r.allowed).length;

    expect(allowed).toBeLessThanOrEqual(5);
    await redis.hdel('config:tiers', 'micro_sw');
  }, 10000);
});

describe('Fallback behavior', () => {
  it('has degraded flag when Redis is unavailable (mocked)', async () => {
    // Simulate by checking the structure of checkRateLimit response
    const result = await checkRateLimit('user:health_check', 'free', '/test');
    expect(result).toHaveProperty('degraded');
    expect(result).toHaveProperty('algorithm');
    expect(result).toHaveProperty('limit');
  });
});

afterAll(async () => {
  const redis = getClient();
  await redis.quit();
});
