const express = require('express');
const router = express.Router();
const { isRedisConnected } = require('../redis');
const { register } = require('../services/metrics');

const startTime = Date.now();

router.get('/health', (req, res) => {
  const redisOk = isRedisConnected();
  const status = redisOk ? 'healthy' : 'degraded';

  res.status(redisOk ? 200 : 206).json({
    status,
    uptime_ms: Date.now() - startTime,
    redis_connected: redisOk,
    timestamp: new Date().toISOString(),
    version: '1.0.0',
  });
});

router.get('/metrics', async (req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

module.exports = router;
