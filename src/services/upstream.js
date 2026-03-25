const { metrics } = require('./metrics');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Simulated upstream services.
 * In production, replace with real http-proxy-middleware calls.
 */
const UPSTREAM_SERVICES = {
  '/api/v1/users':    { name: 'user-service',    latency: 15, errorRate: 0.02 },
  '/api/v1/products': { name: 'product-service', latency: 25, errorRate: 0.01 },
  '/api/v1/orders':   { name: 'order-service',   latency: 40, errorRate: 0.03 },
  '/api/v1/data':     { name: 'data-service',    latency: 10, errorRate: 0.01 },
};

function matchUpstream(path) {
  for (const [prefix, config] of Object.entries(UPSTREAM_SERVICES)) {
    if (path.startsWith(prefix)) return config;
  }
  return { name: 'default-service', latency: 20, errorRate: 0.01 };
}

/**
 * Calls the upstream service with exponential backoff + jitter on transient errors.
 */
async function callUpstreamWithRetry(req, maxRetries = 3) {
  const upstream = matchUpstream(req.path);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const timer = metrics.upstreamLatency.startTimer();
    try {
      const response = await simulateUpstreamCall(upstream);
      timer({ status: '200' });
      return response;
    } catch (err) {
      timer({ status: '500' });

      if (attempt === maxRetries) throw err;

      // Exponential backoff with jitter to prevent thundering herd
      const baseDelay = 100 * Math.pow(2, attempt);
      const jitter = Math.random() * 100;
      const delay = Math.min(baseDelay + jitter, 3000);

      console.warn(`[Upstream] ${upstream.name} attempt ${attempt + 1} failed. Retrying in ${Math.round(delay)}ms`);
      await sleep(delay);
    }
  }
}

/**
 * Simulates an upstream HTTP call with realistic latency and occasional errors.
 */
async function simulateUpstreamCall(upstream) {
  // Simulate network latency with some variance
  const latency = upstream.latency + Math.random() * upstream.latency * 0.5;
  await sleep(latency);

  // Simulate transient upstream errors
  if (Math.random() < upstream.errorRate) {
    throw new Error(`Upstream ${upstream.name} returned 503`);
  }

  return {
    service: upstream.name,
    timestamp: new Date().toISOString(),
    data: generateMockData(upstream.name),
  };
}

function generateMockData(service) {
  const generators = {
    'user-service':    () => ({ id: `usr_${Math.random().toString(36).slice(2,10)}`, name: 'Jane Doe', tier: 'pro' }),
    'product-service': () => ({ id: `prod_${Math.random().toString(36).slice(2,10)}`, name: 'Widget X', price: 29.99 }),
    'order-service':   () => ({ id: `ord_${Math.random().toString(36).slice(2,10)}`, status: 'fulfilled', items: 3 }),
    'data-service':    () => ({ records: Math.floor(Math.random() * 1000), page: 1 }),
  };
  return (generators[service] || (() => ({ ok: true })))();
}

module.exports = { callUpstreamWithRetry };
