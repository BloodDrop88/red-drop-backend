const { Router } = require('express');
const { notImplemented } = require('../../utils/notImplemented');

const router = Router();

// GET /api/v1/donor-profiles/me — fetch the authenticated user's donor profile
router.get('/me', notImplemented);

// POST /api/v1/donor-profiles/me — create a donor profile for the authenticated user
router.post('/me', notImplemented);

// PATCH /api/v1/donor-profiles/me — update the authenticated user's donor profile
router.patch('/me', notImplemented);

module.exports = router;
