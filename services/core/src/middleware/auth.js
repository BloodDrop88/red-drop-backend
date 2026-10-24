import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

// Tokens are issued by the auth service. Both services share JWT_SECRET, so core can check them without calling auth.
export function requireAuth(req, res, next) {
    const [scheme, token] = (req.get('Authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
        throw new AppError(401, 'NOT_SIGNED_IN', 'Please log in.');
    }

    try {
        const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
        req.user = { id: payload.sub };
    } catch {
        throw new AppError(401, 'INVALID_TOKEN', 'Your session has expired. Please log in again.');
    }

    next();
}
