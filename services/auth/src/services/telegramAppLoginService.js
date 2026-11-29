import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { cleanName } from '../utils/names.js';
import { normalizeContact } from '../utils/contact.js';
import * as identitiesRepository from '../repositories/identitiesRepository.js';
import * as usersRepository from '../repositories/usersRepository.js';
import { loginWithProvider } from './authService.js';
import * as telegramLoginsRepository from '../repositories/telegramLoginsRepository.js';

// Continue with Telegram through the Telegram app, where the person is already logged in, so nothing is typed:
//   1. The website calls startAppLogin and shows t.me/<bot>?start=login_<token> and a two-digit code.
//   2. The person taps Start; the bot calls botStart, then asks "Log in to Red Drop? Code 47". Someone Red Drop already
//      knows gets Yes and No. A new person gets "Share my phone number and log in" (their Telegram number becomes their
//      contact, so there is no Almost done step), "Log in without sharing" and No.
//   3. The answer: the bot calls botAnswer.
//   4. The website, polling with its secret, gets the session (the same answer as POST /auth/telegram).
// The code on both screens, and the Yes step, stop a login link sent by someone else from logging them in as you.
const LOGIN_MINUTES = 10;
const LINK_TICKET_TTL = '15m';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

// A new account made this way gets Telegram alerts at once: the core service links the chat when the website hands
// it this ticket (POST /me/telegram/login). It is signed with a key derived from JWT_SECRET, so it is no login token.
const linkKey = createHmac('sha256', env.JWT_SECRET).update('red-drop telegram link').digest();

function linkTicket(row) {
    return jwt.sign({ chatId: row.telegram_user_id, username: row.username ?? null }, linkKey, {
        expiresIn: LINK_TICKET_TTL,
        audience: 'telegram-link',
    });
}

function notSetUp() {
    return new AppError(503, 'PROVIDER_NOT_CONFIGURED', 'Logging in through the Telegram app is not set up on this server.');
}

const linkInvalid = () =>
    new AppError(410, 'LOGIN_LINK_INVALID', 'This login link has expired or was already used. Go back to Red Drop and start again.');

export async function startAppLogin() {
    if (!env.BOT_SHARED_SECRET) throw notSetUp();
    // Telegram's start parameter allows A-Z, a-z, 0-9, _ and - (base64url), up to 64 characters with the prefix.
    const startToken = randomBytes(24).toString('base64url');
    const pollSecret = randomBytes(24).toString('base64url');
    const row = await telegramLoginsRepository.create({
        startToken,
        pollSecretHash: sha256(pollSecret),
        code: String(randomInt(10, 100)),
        minutes: LOGIN_MINUTES,
    });
    return {
        loginId: row.id,
        pollSecret,
        code: row.code,
        deepLink: `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=login_${startToken}`,
        expiresAt: row.expires_at,
    };
}

// The website asks how its login is going. Only the website holding the secret can collect the session.
export async function pollAppLogin({ loginId, pollSecret }) {
    const row = await telegramLoginsRepository.findById(loginId);
    const given = Buffer.from(sha256(pollSecret));
    if (!row || !timingSafeEqual(given, Buffer.from(row.poll_secret_hash))) {
        throw new AppError(404, 'TELEGRAM_LOGIN_NOT_FOUND', 'This Telegram login does not exist. Start again.');
    }

    if (row.status === 'approved') {
        const taken = await telegramLoginsRepository.takeApproved(row.id);
        if (!taken) throw new AppError(410, 'TELEGRAM_LOGIN_USED', 'This Telegram login was already used. Start again.');
        const result = await loginWithProvider({
            provider: 'telegram',
            providerUserId: taken.telegram_user_id,
            name: cleanName(`${taken.first_name ?? ''} ${taken.last_name ?? ''}`, taken.username),
            // The phone number of this Telegram account, shared in the bot: Telegram has checked it.
            contact: taken.phone,
            contactVerified: Boolean(taken.phone),
        });
        return { status: 'approved', ...result, telegramLinkTicket: linkTicket(taken) };
    }
    if (row.status === 'used') throw new AppError(410, 'TELEGRAM_LOGIN_USED', 'This Telegram login was already used. Start again.');
    if (row.status === 'declined') return { status: 'declined' };
    if (new Date(row.expires_at) <= new Date()) return { status: 'expired' };
    // waiting (Start not tapped yet) or asked (Yes or No not tapped yet).
    return { status: row.status };
}

// The bot: someone tapped Start on a login link.
export async function botStart({ token, chatId, username, firstName, lastName }) {
    const row = await telegramLoginsRepository.markAsked({
        startToken: token,
        telegramUserId: chatId,
        username: username ?? null,
        firstName: firstName ?? null,
        lastName: lastName ?? null,
    });
    if (!row) throw linkInvalid();
    // Someone Red Drop does not know yet is offered to share their phone number, so the account needs nothing typed.
    const known =
        (await identitiesRepository.findUser('telegram', chatId)) ?? (await usersRepository.findUserByTelegramChat(chatId));
    return { loginId: row.id, code: row.code, expiresAt: row.expires_at, needsPhone: !known };
}

// The bot: they tapped Yes, log me in, No, or shared their phone number (which is Yes). A shared contact must be their
// own (Telegram's contact carries the user id it belongs to). Only Cambodian numbers can be a Red Drop contact; any
// other number is not kept, and the website asks for an email or phone as usual.
export async function botAnswer({ loginId, chatId, approve, phone, contactUserId }) {
    let contact = null;
    if (phone) {
        if (contactUserId !== chatId) {
            throw new AppError(422, 'NOT_OWN_PHONE', 'Share your own phone number with the button.');
        }
        const digits = phone.replace(/[^\d]/g, '');
        contact = normalizeContact(`+${digits}`);
        if (contact?.includes('@')) contact = null;
    }
    const status = await telegramLoginsRepository.answer({ id: loginId, telegramUserId: chatId, approve, phone: contact });
    if (!status) throw linkInvalid();
    return { status, phoneSaved: Boolean(contact) };
}
