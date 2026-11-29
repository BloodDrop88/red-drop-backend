import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
    PORT: z.coerce.number().default(4002),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url(),
    JWT_SECRET: z.string().min(32),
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
    BOT_SHARED_SECRET: z.string().min(1),
    // Used to build the t.me/<username>?start=<token> link for connecting Telegram.
    TELEGRAM_BOT_USERNAME: z.string().min(1).default('RedDropKH_bot'),
    // Optional, the bot's token. Used only to check Telegram's login signature, so someone who signed up with Telegram
    // can turn on alerts in the same step (POST /me/telegram/login).
    TELEGRAM_BOT_TOKEN: z.preprocess(
        (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined),
        z.string().min(1).optional(),
    ),
    // When the requester is asked "Did you receive the blood?" after a donor responds, and again after Not yet
    // (domain-rules.md defaults: 2 hours, then 4 hours). Set them to 1 for a live demo.
    CONFIRM_PROMPT_DELAY_MINUTES: z.coerce.number().int().min(0).default(120),
    REPROMPT_DELAY_MINUTES: z.coerce.number().int().min(0).default(240),
    // Scheduled jobs (domain-rules.md defaults, 24 hours each). A response becomes a no-show this long after the
    // donor responded, once the requester has said Not yet; a request goes stale this long after the first
    // "Did you receive?" with no answer at all. Shorten them for a demo.
    NOSHOW_MINUTES: z.coerce.number().int().min(1).default(1440),
    STALE_MINUTES: z.coerce.number().int().min(1).default(1440),
    // A walk-in's windows (domain-rules.md default, 24 hours each): to tap I am here, then for staff to decide.
    WALKIN_WINDOW_MINUTES: z.coerce.number().int().min(1).default(1440),
    // The jobs run every minute in the core service. Turn them off to run a second copy of core without them.
    JOBS_ENABLED: z
        .enum(['true', 'false'])
        .default('true')
        .transform((value) => value === 'true'),
    // Hospital documents are stored on Cloudinary as private files: cloudinary://<api_key>:<api_secret>@<cloud_name>
    // (Cloudinary dashboard, API Keys). Without it, documents are not required and cannot be uploaded.
    CLOUDINARY_URL: z.preprocess(
        (value) => (value === '' ? undefined : value),
        z
            .string()
            .regex(/^cloudinary:\/\/[^:]+:[^@]+@[\w-]+$/, 'Expected cloudinary://<api_key>:<api_secret>@<cloud_name>')
            .optional(),
    ),
    // How long a document view link works.
    DOCUMENT_LINK_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    console.error('Invalid environment variables:', z.flattenError(parsed.error).fieldErrors);
    process.exit(1);
}

export const env = parsed.data;
