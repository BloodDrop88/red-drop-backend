import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
    PORT: z.coerce.number().default(4002),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url(),
    JWT_SECRET: z.string().min(32),
    FRONTEND_URL: z.url(),
    BOT_URL: z.url(),
    BOT_SHARED_SECRET: z.string().min(1),
    // Used to build the t.me/<username>?start=<token> link for connecting Telegram.
    TELEGRAM_BOT_USERNAME: z.string().min(1).default('RedDropKH_bot'),
    UPLOAD_DIR: z.string().default('./uploads'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    console.error('Invalid environment variables:', z.flattenError(parsed.error).fieldErrors);
    process.exit(1);
}

export const env = parsed.data;
