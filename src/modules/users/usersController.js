const usersService = require('./usersService');
const { ok, fail } = require('../../utils/apiResponse');

async function getMe(req, res, next) {
  try {
    const user = await usersService.getById(req.user.id);
    if (!user) return fail(res, 404, 'User not found');
    return ok(res, user);
  } catch (err) {
    return next(err);
  }
}

async function updateMe(req, res, next) {
  try {
    const user = await usersService.updateById(req.user.id, req.body || {});
    return ok(res, user);
  } catch (err) {
    return next(err);
  }
}

module.exports = { getMe, updateMe };
