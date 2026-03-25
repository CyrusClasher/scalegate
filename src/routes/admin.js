const express = require('express');
const router = express.Router();
const { getClient } = require('../redis');
const { register } = require('../services/metrics');

// Simple API key auth for admin endpoints
function adminAuth(req, res, next) {
  const key = req.headers['x-admin-key'];
  if (key !== (process.env.ADMIN_API_KEY || 'admin-secret-key-change-in-production')) {
    return res.status(403).json({ error: 'FORBIDDEN' });
  }
  next();
}

router.use(adminAuth);

// GET /admin/limits/:userId — get user's current rate limit state
router.get('/limits/:userId', async (req, res) => {
  const redis = getClient();
  const { userId } = req.params;

  try {
    const [tbData, swData, override] = await Promise.all([
      redis.hgetall(`rate:tb:${userId}`),
      redis.zcard(`rate:sw:${userId}`),
      redis.get(`config:override:${userId}`),
    ]);

    res.json({
      userId,
      tokenBucket: tbData,
      slidingWindowCount: swData,
      override: override ? JSON.parse(override) : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /admin/limits/:userId — override limits for specific user
router.put('/limits/:userId', async (req, res) => {
  const redis = getClient();
  const { userId } = req.params;
  const { rpm, burst, algo, ttlSeconds } = req.body;

  if (!rpm || !algo) {
    return res.status(400).json({ error: 'rpm and algo are required' });
  }

  const override = JSON.stringify({ rpm, burst: burst || Math.floor(rpm / 6), algo });
  const ttl = ttlSeconds || 86400;

  await redis.set(`config:override:${userId}`, override, 'EX', ttl);
  res.json({ success: true, userId, override: JSON.parse(override), ttlSeconds: ttl });
});

// DELETE /admin/limits/:userId — remove override
router.delete('/limits/:userId', async (req, res) => {
  const redis = getClient();
  await redis.del(`config:override:${req.params.userId}`);
  res.json({ success: true, message: 'Override removed' });
});

// PUT /admin/tiers/:tier — update tier-wide config
router.put('/tiers/:tier', async (req, res) => {
  const redis = getClient();
  const { tier } = req.params;
  const { rpm, burst, algo } = req.body;

  if (!rpm || !algo) {
    return res.status(400).json({ error: 'rpm and algo are required' });
  }

  const config = JSON.stringify({ rpm, burst: burst || Math.floor(rpm / 6), algo });
  await redis.hset('config:tiers', tier, config);

  res.json({ success: true, tier, config: JSON.parse(config) });
});

// GET /admin/tiers — list all tier configs
router.get('/tiers', async (req, res) => {
  const redis = getClient();
  const raw = await redis.hgetall('config:tiers');
  const tiers = {};
  for (const [k, v] of Object.entries(raw || {})) {
    tiers[k] = JSON.parse(v);
  }
  res.json(tiers);
});

// POST /admin/reset/:identifier — reset a user's rate limit state
router.post('/reset/:identifier', async (req, res) => {
  const redis = getClient();
  const { identifier } = req.params;

  await Promise.all([
    redis.del(`rate:tb:${identifier}`),
    redis.del(`rate:sw:${identifier}`),
  ]);

  res.json({ success: true, message: `Rate limits reset for ${identifier}` });
});

// GET /admin/stats — aggregate stats
router.get('/stats', async (req, res) => {
  const redis = getClient();

  const [tbKeys, swKeys] = await Promise.all([
    redis.keys('rate:tb:*'),
    redis.keys('rate:sw:*'),
  ]);

  res.json({
    activeBuckets: { tokenBucket: tbKeys.length, slidingWindow: swKeys.length },
    timestamp: new Date().toISOString(),
  });
});

// GET /admin/metrics — Prometheus format
router.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

module.exports = router;
