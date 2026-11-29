import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../config/db.js';
import { AppError } from '../utils/errors.js';

export async function requireAuth(req, res, next) {
    const [scheme, token] = (req.get('Authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
        throw new AppError(401, 'NOT_SIGNED_IN', 'Please log in.');
    }

    let payload;
    try {
        payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
        throw new AppError(401, 'INVALID_TOKEN', 'Your session has expired. Please log in again.');
    }

    // A deleted account's tokens stop working at once, on every device, though they have not expired.
    const { rows } = await query('SELECT deleted_at FROM identity.users WHERE id = $1', [payload.sub]);
    if (!rows[0] || rows[0].deleted_at) {
        throw new AppError(401, 'INVALID_TOKEN', 'This account no longer exists.');
    }

    req.user = { id: payload.sub };
    next();
}
