const { Router } = require('express');
const { notImplemented } = require('../../utils/notImplemented');

const router = Router();

// GET /api/v1/organizations — list organizations
router.get('/', notImplemented);

// POST /api/v1/organizations — register a new organization
router.post('/', notImplemented);

// PATCH /api/v1/organizations/:id — update an organization
router.patch('/:id', notImplemented);

// POST /api/v1/organizations/:id/members — add a staff member to an organization
router.post('/:id/members', notImplemented);

module.exports = router;
