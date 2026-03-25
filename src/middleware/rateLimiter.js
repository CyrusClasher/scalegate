const { v4: uuidv4 } = require('uuid');
const { getClient, isRedisConnected } = require('../redis');
const { metrics } = require('../services/metrics');

/**
 * Fetches the rate limit config for a given tier from Redis.
 * Falls back to safe defaults if Redis is unavailable.
 */
async function getTierConfig(tier) {
  const defaults = {
    free:        { rpm: 60,   burst: 10,   algo: 'sliding_window' },
    pro:         { rpm: 600,  burst: 100,  algo: 'token_bucket'   },
    enterprise:  { rpm: 6000, burst: 1000, algo: 'token_bucket'   },
    anonymous:   { rpm: 20,   burst: 5,    algo: 'sliding_window' },
  };

  try {
    const redis = getClient();
    // Check for user-specific override first
    const raw = await redis.hget('config:tiers', tier);
    if (raw) return JSON.parse(raw);
  } catch (_) { /* Redis unavailable, use defaults */ }

  return defaults[tier] || defaults.free;
}

/**
 * Core rate limit check — runs the appropriate Lua script atomically.
 * Returns: { allowed, remaining, retryAfterMs, limit, algorithm, degraded }
 */
async function checkRateLimit(identifier, tier, endpoint) {
  const config = await getTierConfig(tier);
  const failMode = process.env.FAIL_MODE || 'open';

  // Check for per-user override
  let effectiveConfig = config;
  try {
    const redis = getClient();
    const overrideRaw = await redis.get(`config:override:${identifier}`);
    if (overrideRaw) effectiveConfig = { ...config, ...JSON.parse(overrideRaw) };
  } catch (_) {}

  const { rpm, burst, algo } = effectiveConfig;

  if (!isRedisConnected()) {
    metrics.redisErrors.inc({ error_type: 'connection_lost' });

    if (failMode === 'closed') {
      return { allowed: false, remaining: 0, retryAfterMs: 5000, limit: rpm, algorithm: algo, degraded: true };
    }
    // Fail open — allow the request but flag degraded mode
    return { allowed: true, remaining: -1, retryAfterMs: 0, limit: rpm, algorithm: algo, degraded: true };
  }

  const redis = getClient();
  const now = Date.now();
  const timer = metrics.redisLatency.startTimer();

  try {
    let result;

    if (algo === 'token_bucket') {
      const key = `rate:tb:${identifier}`;
      const refillRate = rpm / 60; // tokens per second
      result = await redis.tokenBucket(key, burst, refillRate, now, 1);
    } else {
      // sliding_window
      const key = `rate:sw:${identifier}`;
      const windowMs = 60 * 1000; // 1 minute
      const reqId = uuidv4();
      result = await redis.slidingWindow(key, windowMs, rpm, now, reqId);
    }

    timer({ success: 'true' });

    const [allowed, remaining, retryAfterMs, limit] = result;

    if (!allowed) {
      metrics.rateLimited.inc({ tier, endpoint: sanitizeEndpoint(endpoint) });
    }
    metrics.requestsTotal.inc({
      status: allowed ? 'allowed' : 'denied',
      algorithm: algo,
    });

    return {
      allowed: allowed === 1,
      remaining: parseInt(remaining),
      retryAfterMs: parseInt(retryAfterMs),
      limit: parseInt(limit),
      algorithm: algo,
      degraded: false,
    };
  } catch (err) {
    timer({ success: 'false' });
    metrics.redisErrors.inc({ error_type: 'script_error' });
    console.error('[RateLimiter] Lua script error:', err.message);

    if (failMode === 'closed') {
      return { allowed: false, remaining: 0, retryAfterMs: 5000, limit: rpm, algorithm: algo, degraded: true };
    }
    return { allowed: true, remaining: -1, retryAfterMs: 0, limit: rpm, algorithm: algo, degraded: true };
  }
}

/**
 * Express middleware factory — creates a rate limiter for a specific context.
 */
function createRateLimiter(options = {}) {
  return async function rateLimiterMiddleware(req, res, next) {
    const identity = req.clientIdentity;
    if (!identity) return next(); // identifyClient middleware not applied

    const tier = options.tier || identity.tier;
    const identifier = `${identity.type}:${identity.id}`;
    const endpoint = options.endpoint || req.path;

    const result = await checkRateLimit(identifier, tier, endpoint);

    // Always attach rate limit headers
    const resetAt = Math.floor(Date.now() / 1000) + Math.ceil(result.retryAfterMs / 1000);
    res.set({
      'X-RateLimit-Limit':     result.limit,
      'X-RateLimit-Remaining': Math.max(0, result.remaining),
      'X-RateLimit-Reset':     resetAt,
      'X-RateLimit-Policy':    result.algorithm,
      ...(result.degraded ? { 'X-RateLimit-Degraded': 'true' } : {}),
    });

    if (!result.allowed) {
      const retryAfterSec = Math.ceil(result.retryAfterMs / 1000);
      res.set('Retry-After', retryAfterSec);
      return res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many requests. Retry after ${retryAfterSec} seconds.`,
        retryAfter: retryAfterSec,
        limit: result.limit,
        algorithm: result.algorithm,
      });
    }

    next();
  };
}

function sanitizeEndpoint(endpoint) {
  // Normalize dynamic segments: /users/123 → /users/:id
  return endpoint.replace(/\/[0-9a-f-]{8,}/gi, '/:id').slice(0, 50);
}

module.exports = { createRateLimiter, checkRateLimit, getTierConfig };
