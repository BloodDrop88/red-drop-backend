import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import * as usersRepository from '../repositories/usersRepository.js';

const SALT_ROUNDS = 10;
const TOKEN_TTL = '7d';

function signToken(userId) {
    return jwt.sign({ sub: userId }, env.JWT_SECRET, { expiresIn: TOKEN_TTL });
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
    const passwordOk = user && (await bcrypt.compare(password, user.password_hash));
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

// Changing how someone logs in needs their current password. Changing only the name does not.
export async function updateAccount(userId, { name, contact, newPassword, currentPassword }) {
    const user = await usersRepository.findUserById(userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');

    if (newPassword || (contact && contact !== user.contact)) {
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
    if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');
    if (target.platform_role === 'admin') {
        throw new AppError(403, 'ADMIN_ACCOUNT', 'Admins change their own details from Profile.');
    }

    return saveChanges(targetId, { name, contact, newPassword });
}
