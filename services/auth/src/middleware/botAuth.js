import { timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

// Bot-to-backend calls carry X-Bot-Secret instead of a user's token (the same check as the core service's).
// Compared in constant time so the secret cannot be guessed from response timing.
export function requireBotSecret(req, res, next) {
    if (!env.BOT_SHARED_SECRET) {
        throw new AppError(503, 'PROVIDER_NOT_CONFIGURED', 'Logging in through the Telegram app is not set up on this server.');
    }
    const expected = Buffer.from(env.BOT_SHARED_SECRET);
    const given = Buffer.from(req.get('X-Bot-Secret') ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        throw new AppError(401, 'BOT_SECRET_INVALID', 'Missing or wrong bot secret.');
    }
    next();
}
