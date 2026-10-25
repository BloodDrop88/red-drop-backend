import multer from 'multer';
import { z, ZodError } from 'zod';
import { AppError } from '../utils/errors.js';

export function notFoundHandler(req, res) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
    if (err instanceof AppError) {
        return res.status(err.status).json({
            error: {
                code: err.code,
                message: err.message,
                ...(err.fields && { fields: err.fields }),
                ...(err.details && { details: err.details }),
            },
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

    // A file that is too big, or a form with extra files, from the upload middleware.
    if (err instanceof multer.MulterError) {
        const message = err.code === 'LIMIT_FILE_SIZE' ? 'The file must be 5 MB or smaller.' : 'Attach one file only.';
        return res.status(400).json({
            error: { code: 'INVALID_INPUT', message: 'Some fields are invalid.', fields: { document: [message] } },
        });
    }

    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
    }

    if (err.type === 'entity.too.large') {
        return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' } });
    }

    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } });
}
