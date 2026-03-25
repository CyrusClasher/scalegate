const client = require('prom-client');

// Use a separate registry to avoid conflicts in tests
const register = new client.Registry();
client.collectDefaultMetrics({ register });

const metrics = {
  requestsTotal: new client.Counter({
    name: 'scalegate_requests_total',
    help: 'Total requests processed',
    labelNames: ['status', 'algorithm'],
    registers: [register],
  }),

  rateLimited: new client.Counter({
    name: 'scalegate_rate_limited_total',
    help: 'Total requests that were rate limited',
    labelNames: ['tier', 'endpoint'],
    registers: [register],
  }),

  redisLatency: new client.Histogram({
    name: 'scalegate_redis_latency_ms',
    help: 'Redis Lua script execution latency in milliseconds',
    buckets: [0.5, 1, 2, 5, 10, 25, 50, 100],
    labelNames: ['success'],
    registers: [register],
  }),

  redisErrors: new client.Counter({
    name: 'scalegate_redis_errors_total',
    help: 'Total Redis errors encountered',
    labelNames: ['error_type'],
    registers: [register],
  }),

  activeConnections: new client.Gauge({
    name: 'scalegate_active_connections',
    help: 'Current number of active HTTP connections',
    registers: [register],
  }),

  upstreamLatency: new client.Histogram({
    name: 'scalegate_upstream_latency_ms',
    help: 'Upstream service response latency',
    buckets: [5, 10, 25, 50, 100, 250, 500, 1000],
    labelNames: ['status'],
    registers: [register],
  }),
};

module.exports = { metrics, register };
