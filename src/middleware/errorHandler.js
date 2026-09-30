import { z, ZodError } from 'zod';
import { AppError } from '../utils/errors.js';

export function notFoundHandler(req, res) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
    if (err instanceof AppError) {
        return res.status(err.status).json({
            error: { code: err.code, message: err.message, ...(err.details && { details: err.details }) },
        });
    }

    if (err instanceof ZodError) {
        return res.status(400).json({
            error: {
                code: 'INVALID_INPUT',
                message: 'Some fields are invalid.',
                fields: z.flattenError(err).fieldErrors,
            },
        });
    }

    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
    }

    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } });
}