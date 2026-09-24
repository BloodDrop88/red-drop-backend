const { Router } = require('express');
const { notImplemented } = require('../../utils/notImplemented');

const router = Router();

// POST /api/v1/telegram/webhook — inbound Telegram bot updates (donor accept/decline replies)
router.post('/webhook', notImplemented);

module.exports = router;
