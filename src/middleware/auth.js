const { verifyAccessToken } = require('../utils/jwt');
const { fail } = require('../utils/apiResponse');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return fail(res, 401, 'Missing or malformed Authorization header');
  }

  try {
    const payload = verifyAccessToken(token);
    req.user = { id: payload.sub, role: payload.role };
    return next();
  } catch {
    return fail(res, 401, 'Invalid or expired token');
  }
}

module.exports = { requireAuth };
