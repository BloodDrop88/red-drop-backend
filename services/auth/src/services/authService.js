import { createHmac } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import * as usersRepository from '../repositories/usersRepository.js';
import * as identitiesRepository from '../repositories/identitiesRepository.js';

const SALT_ROUNDS = 10;
const TOKEN_TTL = '7d';
const SIGNUP_TOKEN_TTL = '15m';
const PROVIDER_LABELS = { google: 'Google', facebook: 'Facebook', telegram: 'Telegram' };

function signToken(userId) {
    return jwt.sign({ sub: userId }, env.JWT_SECRET, { expiresIn: TOKEN_TTL });
}

// The half-finished sign-up of someone whose provider gave no email (Telegram, some Facebook accounts) is carried in a
// short-lived token instead of the database. It is signed with a key derived from JWT_SECRET, so it can never pass as
// a login token in core or here.
const signupKey = createHmac('sha256', env.JWT_SECRET).update('red-drop social signup').digest();

function signSignupToken(profile) {
    return jwt.sign({ provider: profile.provider, pid: profile.providerUserId }, signupKey, {
        expiresIn: SIGNUP_TOKEN_TTL,
        audience: 'social-signup',
    });
}

function readSignupToken(token) {
    try {
        const payload = jwt.verify(token, signupKey, { algorithms: ['HS256'], audience: 'social-signup' });
        return { provider: payload.provider, providerUserId: payload.pid };
    } catch (err) {
        if (err instanceof jwt.TokenExpiredError) {
            throw new AppError(410, 'SIGNUP_EXPIRED', 'This sign-up took too long. Start again with the same button.');
        }
        throw new AppError(401, 'SIGNUP_INVALID', 'This sign-up link is not valid. Start again.');
    }
}

function session(user, isNew) {
    return { token: signToken(user.id), user: toUser(user), isNew };
}

function providerList(providers) {
    return providers.map((p) => PROVIDER_LABELS[p]).join(' or ');
}

// The identity part of a user. The full profile (donor, telegram, membership) comes from GET /me on the core service.
function toUser(row) {
    return {
        id: row.id,
        name: row.name,
        contact: row.contact,
        platformRole: row.platform_role,
    };
}

export async function signup({ name, contact, password }) {
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    let user;
    try {
        user = await usersRepository.createUser({ name, contact, passwordHash });
    } catch (err) {
        // 23505 = Postgres unique_violation: the contact is already registered.
        if (err.code === '23505') {
            throw new AppError(409, 'CONTACT_TAKEN', 'An account with this email or phone number already exists.');
        }
        throw err;
    }

    return { token: signToken(user.id), user: toUser(user) };
}

export async function login({ contact, password }) {
    const user = await usersRepository.findUserByContact(contact);
    if (user && !user.password_hash) {
        const providers = await identitiesRepository.listProviders(user.id);
        if (providers.length > 0) {
            throw new AppError(
                401,
                'PASSWORD_NOT_SET',
                `This account has no password. Log in with ${providerList(providers)}, then you can set one in Account settings.`,
                { providers },
            );
        }
    }
    const passwordOk = user?.password_hash && (await bcrypt.compare(password, user.password_hash));
    if (!passwordOk) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Wrong email, phone number or password.');
    }

    return { token: signToken(user.id), user: toUser(user) };
}

async function saveChanges(userId, { name, contact, newPassword }) {
    const passwordHash = newPassword ? await bcrypt.hash(newPassword, SALT_ROUNDS) : undefined;
    try {
        return toUser(await usersRepository.updateUser(userId, { name, contact, passwordHash }));
    } catch (err) {
        if (err.code === '23505') {
            throw new AppError(409, 'CONTACT_TAKEN', 'An account with this email or phone number already exists.');
        }
        throw err;
    }
}

// Log in with Google, Facebook or Telegram. `profile` is what providers/index.js confirmed with the provider.
// The answer is a session ({ token, user, isNew }), or { needsContact, signupToken, name } when a new account still
// needs an email or phone (POST /auth/social/complete finishes it).
export async function loginWithProvider(profile) {
    const linked = await identitiesRepository.findUser(profile.provider, profile.providerUserId);
    if (linked) return session(linked, false);

    // Someone who connected the bot for alerts already proved this Telegram account is theirs.
    if (profile.provider === 'telegram') {
        const user = await usersRepository.findUserByTelegramChat(profile.providerUserId);
        if (user) return attachAndLogIn(user, profile);
    }

    // An email (Google) or phone number (shared in the Telegram app) the provider gave, already normalized.
    if (profile.contact) {
        const owner = await usersRepository.findUserByContact(profile.contact);
        // A Google address is confirmed by Google, so it joins the account already using it.
        // Confirmed by the provider (Google's checked email, the phone number of the Telegram account), so it joins the
        // account already using it.
        if (owner && profile.contactVerified) return attachAndLogIn(owner, profile);
        if (owner) {
            throw new AppError(
                409,
                'ACCOUNT_EXISTS',
                `${profile.contact} already has a Red Drop account. Log in with your email or phone and password.`,
            );
        }
        return createAccount(profile, { name: profile.name ?? profile.contact.split('@')[0], contact: profile.contact });
    }

    return { needsContact: true, signupToken: signSignupToken(profile), name: profile.name ?? '' };
}

// The name only comes from the provider when the account is created; an existing account keeps its own.
async function attachAndLogIn(user, profile) {
    await identitiesRepository.attach({ ...profile, userId: user.id });
    return session(user, false);
}

async function createAccount(profile, { name, contact }) {
    try {
        const user = await withTransaction(async (client) => {
            const created = await usersRepository.createUser({ name, contact, passwordHash: null }, client);
            await identitiesRepository.insert(client, { ...profile, userId: created.id });
            return created;
        });
        return session(user, true);
    } catch (err) {
        if (err.code !== '23505') throw err;
        // The same outside account finished signing up a moment ago (two taps, two tabs): log in to it.
        if (err.constraint === 'user_identities_pkey') {
            const user = await identitiesRepository.findUser(profile.provider, profile.providerUserId);
            if (user) return session(user, false);
        }
        throw new AppError(409, 'CONTACT_TAKEN', 'An account with this email or phone number already exists.');
    }
}

// Second step for a provider that gave no email: the user adds a contact, and can correct the name first.
export async function completeProviderSignup({ signupToken, name, contact }) {
    const profile = readSignupToken(signupToken);
    const linked = await identitiesRepository.findUser(profile.provider, profile.providerUserId);
    if (linked) return session(linked, false);
    return createAccount(profile, { name, contact });
}

// Deleting an account is done by the core service (DELETE /me), which owns everything the account touches. Only auth
// can check the password, so auth hands out a 5-minute ticket that proves the person just confirmed it. An account with
// no password (Google, Facebook, Telegram) gets one without. Core checks the ticket with the same derived key.
const DELETION_TICKET_TTL_SECONDS = 5 * 60;
const deletionKey = createHmac('sha256', env.JWT_SECRET).update('red-drop account deletion').digest();

export async function createDeletionTicket(userId, { currentPassword }) {
    const user = await usersRepository.findUserById(userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');
    if (user.platform_role === 'admin') {
        throw new AppError(403, 'ADMIN_ACCOUNT', 'A platform admin account cannot be deleted here. Ask the Red Drop team.');
    }
    if (user.password_hash) {
        const passwordOk = currentPassword && (await bcrypt.compare(currentPassword, user.password_hash));
        if (!passwordOk) throw new AppError(422, 'WRONG_PASSWORD', 'Your current password is not correct.');
    }
    const ticket = jwt.sign({ sub: userId }, deletionKey, {
        expiresIn: DELETION_TICKET_TTL_SECONDS,
        audience: 'account-deletion',
    });
    return { ticket, expiresAt: new Date(Date.now() + DELETION_TICKET_TTL_SECONDS * 1000).toISOString() };
}

// Account settings needs to know whether to ask for the current password.
export async function getAccount(userId) {
    const user = await usersRepository.findUserById(userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');
    return {
        ...toUser(user),
        hasPassword: Boolean(user.password_hash),
        providers: await identitiesRepository.listProviders(userId),
    };
}

// Changing how someone logs in needs their current password. Changing only the name does not.
// An account made with Google, Facebook or Telegram has no password yet, so nothing is asked until it sets one.
export async function updateAccount(userId, { name, contact, newPassword, currentPassword }) {
    const user = await usersRepository.findUserById(userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');

    if (user.password_hash && (newPassword || (contact && contact !== user.contact))) {
        const passwordOk = currentPassword && (await bcrypt.compare(currentPassword, user.password_hash));
        if (!passwordOk) throw new AppError(422, 'WRONG_PASSWORD', 'Your current password is not correct.');
    }

    return saveChanges(userId, { name, contact, newPassword });
}

// An admin can correct another user's details and set a new password, since there is no password reset by email or SMS.
// Admin accounts are left to their owners, so one admin cannot take over another.
export async function adminUpdateUser(adminId, targetId, { name, contact, newPassword }) {
    const admin = await usersRepository.findUserById(adminId);
    if (admin?.platform_role !== 'admin') throw new AppError(403, 'FORBIDDEN', 'Only platform admins can do this.');

    const target = await usersRepository.findUserById(targetId);
    // A deleted account stays deleted: giving it a contact and password would bring it back.
    if (!target || target.deleted_at) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');
    if (target.platform_role === 'admin') {
        throw new AppError(403, 'ADMIN_ACCOUNT', 'Admins change their own details from Profile.');
    }

    return saveChanges(targetId, { name, contact, newPassword });
}
