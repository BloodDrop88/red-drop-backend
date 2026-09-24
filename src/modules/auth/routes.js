const { Router } = require('express');
const authController = require('./authController');

const router = Router();

// POST /api/v1/auth/register — create a new user account
router.post('/register', authController.register);

// POST /api/v1/auth/login — authenticate and issue access + refresh tokens
router.post('/login', authController.login);

// POST /api/v1/auth/refresh — exchange a refresh token for a new access token
router.post('/refresh', authController.refresh);

module.exports = router;
