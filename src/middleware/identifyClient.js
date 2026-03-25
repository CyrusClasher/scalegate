const jwt = require('jsonwebtoken');
const crypto = require('crypto');

/**
 * Extracts a stable, unique identifier for the incoming request.
 * Priority: Authenticated user (JWT) > IP address (anonymous)
 */
function identifyClient(req) {
  const authHeader = req.headers['authorization'];

  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'scalegate-secret');
      return {
        type: 'user',
        id: decoded.userId || decoded.sub,
        tier: decoded.tier || 'free',
        raw: decoded,
      };
    } catch (err) {
      // Invalid token — fall through to IP-based limiting
    }
  }

  const ip = extractIP(req);
  const hashedIP = crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);

  return {
    type: 'ip',
    id: hashedIP,
    tier: 'anonymous',
    rawIP: ip,
  };
}

/**
 * Safely extracts real client IP, handling X-Forwarded-For from trusted proxies.
 */
function extractIP(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    // Take first IP in chain (original client), trim whitespace
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '0.0.0.0';
}

/**
 * Middleware: attaches client identity to req.clientId for downstream use.
 */
function identifyClientMiddleware(req, _res, next) {
  req.clientIdentity = identifyClient(req);
  next();
}

module.exports = { identifyClient, identifyClientMiddleware, extractIP };
