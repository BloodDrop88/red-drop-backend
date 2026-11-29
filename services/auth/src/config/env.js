import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
    PORT: z.coerce.number().default(4001),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url(),
    JWT_SECRET: z.string().min(32),
    // Log in with Google, Facebook or Telegram. Each is optional: a provider that is not set up answers
    // 503 PROVIDER_NOT_CONFIGURED, and everything else still works.
    // Google Cloud Console -> APIs & Services -> Credentials -> OAuth client ID (Web application).
    GOOGLE_CLIENT_ID: optional(z.string().min(1)),
    // Meta for Developers -> your app -> App settings -> Basic.
    FACEBOOK_APP_ID: optional(z.string().min(1)),
    FACEBOOK_APP_SECRET: optional(z.string().min(1)),
    FACEBOOK_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v26.0'),
    // The same token the bot uses (@BotFather). Only used to check Telegram's login signature.
    TELEGRAM_BOT_TOKEN: optional(z.string().min(1)),
    // Log in through the Telegram app (the bot asks "Log in to Red Drop?"). The bot calls with this secret: the same
    // value as the core service's and the bot's BOT_SHARED_SECRET. Without it, only the Telegram website login works.
    BOT_SHARED_SECRET: optional(z.string().min(1)),
    // The bot people are sent to, for t.me/<username>?start=login_<token>.
    TELEGRAM_BOT_USERNAME: z.string().min(1).default('RedDropKH_bot'),
});

// Spaces around a value are dropped, and an empty value counts as not set. These are not checked further, so a wrong
// value only makes that provider's logins fail instead of stopping the service.
function optional(type) {
    return z.preprocess((value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined), type.optional());
}

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    console.error('Invalid environment variables:', z.flattenError(parsed.error).fieldErrors);
    process.exit(1);
}

export const env = parsed.data;
