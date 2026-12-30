const crypto = require('crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Generates a per-session CSRF token and exposes it to views as
// `csrfToken`. State-changing requests must echo it back either as a
// `_csrf` body field or an `x-csrf-token` header.
function csrfProtection(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
   // console.log('[CSRF] New token generated for session:', req.session.id);
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const provided = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
  
  if (!provided || provided !== req.session.csrfToken) {
    if (req.originalUrl.startsWith('/api/')) {
      return res.status(403).json({ error: 'Invalid CSRF token' });
    }
    return res.status(403).send('Invalid CSRF token');
  }

  next();
}

module.exports = csrfProtection;