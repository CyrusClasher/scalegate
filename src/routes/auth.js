const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { createRateLimiter } = require('../middleware/rateLimiter');
const { identifyClientMiddleware } = require('../middleware/identifyClient');

// Strict IP-based rate limiter for auth endpoints
// Force 'anonymous' tier for all auth routes regardless of JWT
const authLimiter = createRateLimiter({ tier: 'anonymous', endpoint: '/auth' });

router.use(identifyClientMiddleware);
router.use(authLimiter);

// Mock user database
const USERS = {
  'demo@example.com': { password: 'demo123', id: 'usr_demo', tier: 'free' },
  'pro@example.com':  { password: 'pro123',  id: 'usr_pro',  tier: 'pro' },
  'admin@example.com':{ password: 'admin123',id: 'usr_admin',tier: 'enterprise' },
};

router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  const user = USERS[email];

  if (!user || user.password !== password) {
    return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
  }

  const token = jwt.sign(
    { userId: user.id, tier: user.tier, email },
    process.env.JWT_SECRET || 'scalegate-secret',
    { expiresIn: '24h' }
  );

  res.json({
    success: true,
    token,
    user: { id: user.id, email, tier: user.tier },
  });
});

router.post('/register', (req, res) => {
  // Simplified — just return a demo token
  const token = jwt.sign(
    { userId: `usr_${Math.random().toString(36).slice(2,10)}`, tier: 'free' },
    process.env.JWT_SECRET || 'scalegate-secret',
    { expiresIn: '24h' }
  );
  res.status(201).json({ success: true, token });
});

router.post('/token/refresh', (req, res) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader) return res.status(401).json({ error: 'NO_TOKEN' });

  try {
    const decoded = jwt.verify(
      authHeader.slice(7),
      process.env.JWT_SECRET || 'scalegate-secret'
    );
    const token = jwt.sign(
      { userId: decoded.userId, tier: decoded.tier },
      process.env.JWT_SECRET || 'scalegate-secret',
      { expiresIn: '24h' }
    );
    res.json({ success: true, token });
  } catch {
    res.status(401).json({ error: 'INVALID_TOKEN' });
  }
});

module.exports = router;
