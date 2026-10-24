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
