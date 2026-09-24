const { Router } = require('express');
const { notImplemented } = require('../../utils/notImplemented');

const router = Router();

// POST /api/v1/requests — create a blood request
router.post('/', notImplemented);

// GET /api/v1/requests — list blood requests
router.get('/', notImplemented);

// PATCH /api/v1/requests/:id — update a blood request (e.g. status, urgency)
router.patch('/:id', notImplemented);

// GET /api/v1/requests/:id/matches — list donor matches for a request
router.get('/:id/matches', notImplemented);

// POST /api/v1/requests/:id/matches/:matchId/respond — donor accepts/declines a match
router.post('/:id/matches/:matchId/respond', notImplemented);

module.exports = router;
