const express = require('express');
const router = express.Router();
const { createRateLimiter } = require('../middleware/rateLimiter');
const { callUpstreamWithRetry } = require('../services/upstream');

// Standard API routes — Token Bucket for authenticated users
const apiLimiter = createRateLimiter();

router.use(apiLimiter);

router.get('/v1/users', async (req, res) => {
  try {
    const data = await callUpstreamWithRetry(req);
    res.json({ success: true, ...data, client: req.clientIdentity?.type });
  } catch (err) {
    res.status(503).json({ error: 'UPSTREAM_UNAVAILABLE', message: err.message });
  }
});

router.get('/v1/products', async (req, res) => {
  try {
    const data = await callUpstreamWithRetry(req);
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(503).json({ error: 'UPSTREAM_UNAVAILABLE', message: err.message });
  }
});

router.get('/v1/orders', async (req, res) => {
  try {
    const data = await callUpstreamWithRetry(req);
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(503).json({ error: 'UPSTREAM_UNAVAILABLE', message: err.message });
  }
});

router.get('/v1/data', async (req, res) => {
  try {
    const data = await callUpstreamWithRetry(req);
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(503).json({ error: 'UPSTREAM_UNAVAILABLE', message: err.message });
  }
});

// Bulk endpoint — costs more tokens (simulate higher resource usage)
router.post('/v1/batch', createRateLimiter(), async (req, res) => {
  try {
    const data = await callUpstreamWithRetry(req);
    res.json({ success: true, batch: true, ...data });
  } catch (err) {
    res.status(503).json({ error: 'UPSTREAM_UNAVAILABLE', message: err.message });
  }
});

module.exports = router;
