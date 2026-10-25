import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
    PORT: z.coerce.number().default(4000),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // One or more website origins allowed to call the API, comma-separated
    // (for example "http://localhost:5173,https://red-drop.onrender.com"). A trailing slash is removed,
    // because the browser's Origin header never has one and CORS needs an exact match.
    FRONTEND_URL: z
        .string()
        .transform((value) =>
            value
                .split(',')
                .map((origin) => origin.trim().replace(/\/+$/, ''))
                .filter(Boolean),
        )
        .pipe(z.array(z.url()).min(1)),
    AUTH_SERVICE_URL: z.url(),
    CORE_SERVICE_URL: z.url(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    console.error('Invalid environment variables:', z.flattenError(parsed.error).fieldErrors);
    process.exit(1);
}

export const env = parsed.data;
