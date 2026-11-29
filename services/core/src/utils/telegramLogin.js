import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from './errors.js';

// A login is accepted for a day after Telegram signed it, and a few minutes early in case clocks differ.
const MAX_AGE_SECONDS = 24 * 60 * 60;
const CLOCK_SKEW_SECONDS = 5 * 60;

// Checks the data the Telegram login popup hands the website (https://core.telegram.org/widgets/login).
// Telegram signs every field except `hash` with a key made from the bot token, so only Telegram can produce it.
export function verifyTelegramLogin(data, botToken, nowMs = Date.now()) {
    const { hash, ...fields } = data;
    const checkString = Object.keys(fields)
        .sort()
        .map((key) => `${key}=${fields[key]}`)
        .join('\n');
    const secretKey = createHash('sha256').update(botToken).digest();
    const expected = createHmac('sha256', secretKey).update(checkString).digest('hex');

    const given = Buffer.from(String(hash ?? ''));
    if (given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected))) {
        throw new AppError(401, 'TELEGRAM_LOGIN_INVALID', 'Telegram could not confirm this login. Try again.');
    }

    const ageSeconds = nowMs / 1000 - Number(fields.auth_date);
    if (!(ageSeconds <= MAX_AGE_SECONDS && ageSeconds >= -CLOCK_SKEW_SECONDS)) {
        throw new AppError(401, 'TELEGRAM_LOGIN_EXPIRED', 'This Telegram login is too old. Tap Continue with Telegram again.');
    }
}

// Used by the tests to produce data the way Telegram signs it.
export function signTelegramLogin(fields, botToken) {
    const checkString = Object.keys(fields)
        .sort()
        .map((key) => `${key}=${fields[key]}`)
        .join('\n');
    const secretKey = createHash('sha256').update(botToken).digest();
    return { ...fields, hash: createHmac('sha256', secretKey).update(checkString).digest('hex') };
}
