const { Router } = require('express');
const { requireAuth } = require('../../middleware/auth');
const usersController = require('./usersController');

const router = Router();

// GET /api/v1/users/me — fetch the authenticated user's profile
router.get('/me', requireAuth, usersController.getMe);

// PATCH /api/v1/users/me — update the authenticated user's profile
router.patch('/me', requireAuth, usersController.updateMe);

module.exports = router;
