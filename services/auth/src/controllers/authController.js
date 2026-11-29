import { z } from 'zod';
import { normalizeContact } from '../utils/contact.js';
import * as authService from '../services/authService.js';
import * as providers from '../providers/index.js';
import * as telegramAppLoginService from '../services/telegramAppLoginService.js';

const nameField = z.string().trim().min(1, 'Enter your name.').max(100);

const contactField = z
    .string()
    .refine((value) => normalizeContact(value) !== null, 'Enter a valid email or Cambodian phone number.')
    .transform(normalizeContact);

const passwordField = z.string().min(8, 'Use at least 8 characters.').max(72, 'Use at most 72 characters.');

const signupSchema = z.object({
    name: nameField,
    contact: contactField,
    password: passwordField,
});

const loginSchema = z.object({
    contact: contactField,
    password: z.string().min(1, 'Enter your password.'),
});

const adminUpdateSchema = z.object({
    name: nameField.optional(),
    contact: contactField.optional(),
    newPassword: passwordField.optional(),
});

const updateAccountSchema = adminUpdateSchema.extend({
    currentPassword: z.string().optional(),
});

const userParams = z.object({ id: z.uuid('This user does not exist.') });

const googleSchema = z.object({ idToken: z.string().min(1).max(4096) });
const facebookSchema = z.object({ accessToken: z.string().min(1).max(2048) });

// What the Telegram login popup returns. Unknown fields are kept, because Telegram signs every field it sends.
const digits = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]);
const telegramSchema = z.looseObject({
    id: digits,
    first_name: z.string().max(256).optional(),
    last_name: z.string().max(256).optional(),
    username: z.string().max(64).optional(),
    photo_url: z.string().max(1024).optional(),
    auth_date: digits,
    hash: z.string().regex(/^[0-9a-f]{64}$/),
});

const completeSchema = z.object({
    signupToken: z.string().min(1).max(2048),
    name: nameField,
    contact: contactField,
});

// A new account answers 201, logging in to an existing one 200, and "still needs a contact" 200 with needsContact.
function sendProviderResult(res, result) {
    res.status(result.isNew ? 201 : 200).json(result);
}

export async function signup(req, res) {
    const input = signupSchema.parse(req.body);
    res.status(201).json(await authService.signup(input));
}

export async function login(req, res) {
    const input = loginSchema.parse(req.body);
    res.json(await authService.login(input));
}

export async function google(req, res) {
    const { idToken } = googleSchema.parse(req.body);
    sendProviderResult(res, await authService.loginWithProvider(await providers.verifyGoogle(idToken)));
}

export async function facebook(req, res) {
    const { accessToken } = facebookSchema.parse(req.body);
    sendProviderResult(res, await authService.loginWithProvider(await providers.verifyFacebook(accessToken)));
}

export async function telegram(req, res) {
    const data = telegramSchema.parse(req.body);
    sendProviderResult(res, await authService.loginWithProvider(providers.verifyTelegram(data)));
}

export async function completeProviderSignup(req, res) {
    const input = completeSchema.parse(req.body);
    sendProviderResult(res, await authService.completeProviderSignup(input));
}

const pollSchema = z.object({
    loginId: z.uuid('This Telegram login does not exist.'),
    pollSecret: z.string().min(1).max(200),
});

// From the bot. chatId is a string of digits (Telegram ids can be larger than 2^31); in a private chat it is the
// Telegram user id.
const chatIdField = z.string().regex(/^\d{1,20}$/);
const botStartSchema = z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    chatId: chatIdField,
    username: z.string().max(64).nullish(),
    firstName: z.string().max(256).nullish(),
    lastName: z.string().max(256).nullish(),
});
const botAnswerSchema = z.object({
    // Left out when the answer came from the bot's keyboard (the latest open question of that chat is answered).
    loginId: z.uuid().optional(),
    chatId: chatIdField,
    approve: z.boolean(),
    // A contact shared with "Share my phone number": its number and the Telegram user it belongs to.
    phone: z.string().max(32).optional(),
    contactUserId: chatIdField.optional(),
});

export async function startTelegramAppLogin(req, res) {
    res.status(201).json(await telegramAppLoginService.startAppLogin());
}

export async function pollTelegramAppLogin(req, res) {
    res.json(await telegramAppLoginService.pollAppLogin(pollSchema.parse(req.body)));
}

export async function botTelegramLogin(req, res) {
    res.json(await telegramAppLoginService.botStart(botStartSchema.parse(req.body)));
}

export async function botTelegramLoginAnswer(req, res) {
    res.json(await telegramAppLoginService.botAnswer(botAnswerSchema.parse(req.body)));
}

const deletionTicketSchema = z.object({ currentPassword: z.string().max(200).optional() });

export async function createDeletionTicket(req, res) {
    const input = deletionTicketSchema.parse(req.body ?? {});
    res.status(201).json(await authService.createDeletionTicket(req.user.id, input));
}

export async function getAccount(req, res) {
    res.json(await authService.getAccount(req.user.id));
}

export async function updateAccount(req, res) {
    const input = updateAccountSchema.parse(req.body);
    res.json(await authService.updateAccount(req.user.id, input));
}

export async function adminUpdateUser(req, res) {
    const { id } = userParams.parse(req.params);
    const input = adminUpdateSchema.parse(req.body);
    res.json(await authService.adminUpdateUser(req.user.id, id, input));
}
