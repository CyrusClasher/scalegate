require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');

const { getClient } = require('./redis');
const { identifyClientMiddleware } = require('./middleware/identifyClient');
const { metrics } = require('./services/metrics');

const apiRoutes      = require('./routes/api');
const authRoutes     = require('./routes/auth');
const adminRoutes    = require('./routes/admin');
const internalRoutes = require('./routes/internal');

const app = express();

// ─── Middleware ────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging (skip health checks to reduce noise)
app.use(morgan('combined', {
  skip: (req) => req.path === '/internal/health',
}));

// Track active connections
let activeConnections = 0;
app.use((req, res, next) => {
  activeConnections++;
  metrics.activeConnections.set(activeConnections);
  res.on('finish', () => {
    activeConnections--;
    metrics.activeConnections.set(activeConnections);
  });
  next();
});

// Identify client on all requests
app.use(identifyClientMiddleware);

// ─── Serve Frontend ────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../frontend/public')));

// ─── Routes ───────────────────────────────────────────────────────────────
app.use('/api',      apiRoutes);
app.use('/auth',     authRoutes);
app.use('/admin',    adminRoutes);
app.use('/internal', internalRoutes);

// Catch-all: serve frontend for non-API routes
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/admin') || req.path.startsWith('/internal') || req.path.startsWith('/auth')) {
    return next();
  }
  res.sendFile(path.join(__dirname, '../frontend/public/index.html'));
});

// ─── Error Handler ─────────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  console.error('[Error]', err.message);
  res.status(500).json({ error: 'INTERNAL_SERVER_ERROR', message: err.message });
});

// ─── Start ─────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT) || 3000;

async function start() {
  // Initialize Redis connection
  getClient();

  const server = app.listen(PORT, () => {
    console.log(`\n🚀 ScaleGate running on http://localhost:${PORT}`);
    console.log(`📊 Dashboard:  http://localhost:${PORT}`);
    console.log(`🔧 Admin API:  http://localhost:${PORT}/admin`);
    console.log(`❤️  Health:     http://localhost:${PORT}/internal/health\n`);
  });

  // Graceful shutdown
  process.on('SIGTERM', () => {
    console.log('[Server] SIGTERM received — graceful shutdown');
    server.close(() => process.exit(0));
  });
}

start().catch(console.error);

module.exports = app; // for testing
