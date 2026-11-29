import { createHmac, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { verifyTelegramLogin } from '../utils/telegramLogin.js';
import * as telegramRepository from '../repositories/telegramRepository.js';
import * as usersRepository from '../repositories/usersRepository.js';
import { catchUpDonor } from './matchingService.js';

// Long enough to switch to Telegram and tap Start, short enough that a leaked link soon stops working.
const LINK_TOKEN_MINUTES = 15;

export async function createLinkToken(userId) {
    // Telegram's start parameter allows A-Z, a-z, 0-9, _ and - (base64url), up to 64 characters.
    const token = randomBytes(24).toString('base64url');
    const row = await telegramRepository.insertLinkToken(token, userId, LINK_TOKEN_MINUTES);
    return {
        token,
        deepLink: `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=${token}`,
        expiresAt: row.expires_at,
    };
}

// Someone who logged in with Telegram and allowed the bot to message them: link that chat with no deep link.
// The signed login data proves the Telegram account is theirs, as /start <token> does.
export async function linkFromLogin(userId, data) {
    if (!env.TELEGRAM_BOT_TOKEN) {
        throw new AppError(503, 'PROVIDER_NOT_CONFIGURED', 'Connect Telegram from your Profile instead.');
    }
    verifyTelegramLogin(data, env.TELEGRAM_BOT_TOKEN);
    await withTransaction((client) =>
        telegramRepository.saveLink(client, { userId, chatId: String(data.id), username: data.username ?? null }),
    );
    // Requests open now that they only saw on the website (or not at all) go to Telegram too.
    await catchUpDonor(userId);
}

// Someone who signed up through the Telegram app (the bot asked "Log in to Red Drop?" and they tapped Yes): the auth
// service hands the website a 15-minute ticket naming that chat, signed with a key derived from JWT_SECRET.
const linkKey = createHmac('sha256', env.JWT_SECRET).update('red-drop telegram link').digest();

export async function linkFromTicket(userId, ticket) {
    let payload;
    try {
        payload = jwt.verify(ticket, linkKey, { algorithms: ['HS256'], audience: 'telegram-link' });
    } catch {
        throw new AppError(401, 'TELEGRAM_LINK_TICKET_INVALID', 'Connect Telegram from your Profile instead.');
    }
    await withTransaction((client) =>
        telegramRepository.saveLink(client, { userId, chatId: String(payload.chatId), username: payload.username ?? null }),
    );
    await catchUpDonor(userId);
}

export async function unlinkUser(userId) {
    await telegramRepository.deleteLinkForUser(userId);
}

// Called by the bot when someone opens the deep link and taps Start.
export async function linkChat({ token, chatId, username }) {
    const userId = await withTransaction(async (client) => {
        const row = await telegramRepository.lockToken(client, token);
        if (!row || row.used_at || new Date(row.expires_at) <= new Date()) {
            throw new AppError(410, 'LINK_TOKEN_INVALID', 'This link has expired. Open Red Drop and tap Connect Telegram again.');
        }
        await telegramRepository.markTokenUsed(client, token);
        await telegramRepository.saveLink(client, { userId: row.user_id, chatId, username });
        return row.user_id;
    });
    await catchUpDonor(userId);
    const user = await usersRepository.findUserById(userId);
    return { linked: true, firstName: user.name.split(' ')[0] };
}

// Called by the bot for a plain /start, so it can greet a connected user instead of explaining how to connect.
export async function chatStatus(chatId) {
    const link = await telegramRepository.findActiveLinkByChat(chatId);
    return link ? { linked: true, firstName: link.user_name.split(' ')[0] } : { linked: false, firstName: null };
}

// Called by the bot for /unlink.
export async function unlinkChat(chatId) {
    return { unlinked: await telegramRepository.deleteLinkForChat(chatId) };
}
