const { Router } = require('express');
const { notImplemented } = require('../../utils/notImplemented');

const router = Router();

// GET /api/v1/admin/analytics/* — platform analytics/reporting for admins
router.get('/analytics/*', notImplemented);

// POST /api/v1/admin/organizations/:id/verify — admin verifies an organization
router.post('/organizations/:id/verify', notImplemented);

module.exports = router;
