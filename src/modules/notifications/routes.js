const { Router } = require('express');
const { notImplemented } = require('../../utils/notImplemented');

const router = Router();

// GET /api/v1/notifications/me — list the authenticated user's notifications
router.get('/me', notImplemented);

module.exports = router;
