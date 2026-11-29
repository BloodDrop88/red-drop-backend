import { createHmac } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { normalizeContact } from '../utils/contact.js';
import { cleanName } from '../utils/names.js';
import { verifyTelegramLogin } from '../utils/telegramLogin.js';

// Each function checks what the website got from the provider and returns one shape:
// { provider, providerUserId, name, contact, contactVerified }
// `name` can be null (then the user types one). `contact` is the email or phone the provider gave, normalized, or null;
// `contactVerified` says the provider confirmed it belongs to this person.

function notConfigured(label) {
    return new AppError(503, 'PROVIDER_NOT_CONFIGURED', `Log in with ${label} is not available right now. Use your email or phone.`);
}

let googleClient;

export async function verifyGoogle(idToken) {
    if (!env.GOOGLE_CLIENT_ID) throw notConfigured('Google');
    googleClient ??= new OAuth2Client();

    let payload;
    try {
        // Checks Google's signature, that the token was made for our client id, and that it has not expired.
        const ticket = await googleClient.verifyIdToken({ idToken, audience: env.GOOGLE_CLIENT_ID });
        payload = ticket.getPayload();
    } catch {
        throw new AppError(401, 'GOOGLE_LOGIN_INVALID', 'Google could not confirm this login. Try again.');
    }

    const email = payload.email ? normalizeContact(payload.email) : null;
    return {
        provider: 'google',
        providerUserId: payload.sub,
        name: cleanName(payload.name, `${payload.given_name ?? ''} ${payload.family_name ?? ''}`, email?.split('@')[0]),
        contact: email,
        contactVerified: email !== null && payload.email_verified === true,
    };
}

async function graph(path) {
    let res;
    try {
        res = await fetch(`https://graph.facebook.com/${env.FACEBOOK_GRAPH_VERSION}${path}`, {
            signal: AbortSignal.timeout(10_000),
        });
    } catch {
        throw new AppError(502, 'PROVIDER_UNREACHABLE', 'Could not reach Facebook. Try again shortly.');
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) {
        throw new AppError(401, 'FACEBOOK_LOGIN_INVALID', 'Facebook could not confirm this login. Try again.');
    }
    return body;
}

export async function verifyFacebook(accessToken) {
    if (!env.FACEBOOK_APP_ID || !env.FACEBOOK_APP_SECRET) throw notConfigured('Facebook');
    const invalid = new AppError(401, 'FACEBOOK_LOGIN_INVALID', 'Facebook could not confirm this login. Try again.');
    const token = encodeURIComponent(accessToken);

    // A token made for another app must not log anyone in here, so ask Facebook who it was made for.
    const appToken = encodeURIComponent(`${env.FACEBOOK_APP_ID}|${env.FACEBOOK_APP_SECRET}`);
    const { data } = await graph(`/debug_token?input_token=${token}&access_token=${appToken}`);
    if (!data?.is_valid || String(data.app_id) !== env.FACEBOOK_APP_ID || !data.user_id) throw invalid;

    const proof = createHmac('sha256', env.FACEBOOK_APP_SECRET).update(accessToken).digest('hex');
    // Name only: the website does not ask Facebook for the email (that permission needs Meta's App Review), so a new
    // Facebook account always adds a phone or email on the contact step.
    const me = await graph(`/me?fields=id,name&access_token=${token}&appsecret_proof=${proof}`);
    if (String(me.id) !== String(data.user_id)) throw invalid;

    return {
        provider: 'facebook',
        providerUserId: String(me.id),
        name: cleanName(me.name),
        contact: null,
        contactVerified: false,
    };
}

export function verifyTelegram(data) {
    if (!env.TELEGRAM_BOT_TOKEN) throw notConfigured('Telegram');
    verifyTelegramLogin(data, env.TELEGRAM_BOT_TOKEN);
    return {
        provider: 'telegram',
        // In a private chat with the bot, the chat id is this same number.
        providerUserId: String(data.id),
        name: cleanName(`${data.first_name ?? ''} ${data.last_name ?? ''}`, data.username),
        contact: null,
        contactVerified: false,
    };
}
