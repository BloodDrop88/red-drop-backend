const authService = require('./authService');
const { ok, fail } = require('../../utils/apiResponse');

function validateRegisterBody(body) {
  const fields = {};
  if (!body.email) fields.email = 'required';
  if (!body.password || body.password.length < 8) {
    fields.password = 'must be at least 8 characters';
  }
  if (!body.fullName) fields.fullName = 'required';
  return fields;
}

async function register(req, res, next) {
  const fields = validateRegisterBody(req.body || {});
  if (Object.keys(fields).length > 0) {
    return fail(res, 422, 'Validation failed', fields);
  }

  try {
    const result = await authService.register(req.body);
    return ok(res, result, 201);
  } catch (err) {
    if (err.status) return fail(res, err.status, err.message, err.fields);
    return next(err);
  }
}

async function login(req, res, next) {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return fail(res, 422, 'Validation failed', {
      email: !email ? 'required' : undefined,
      password: !password ? 'required' : undefined,
    });
  }

  try {
    const result = await authService.login({ email, password });
    return ok(res, result);
  } catch (err) {
    if (err.status) return fail(res, err.status, err.message);
    return next(err);
  }
}

async function refresh(req, res, next) {
  const { refreshToken } = req.body || {};
  if (!refreshToken) {
    return fail(res, 422, 'Validation failed', { refreshToken: 'required' });
  }

  try {
    const result = await authService.refresh({ refreshToken });
    return ok(res, result);
  } catch (err) {
    if (err.status) return fail(res, err.status, err.message);
    return next(err);
  }
}

module.exports = { register, login, refresh };
