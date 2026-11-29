import { query } from '../config/db.js';

// `db` is the pool's query by default, or a transaction's client. passwordHash is null for an account made with
// Google, Facebook or Telegram.
export async function createUser({ name, contact, passwordHash }, db = { query }) {
    const { rows } = await db.query(
        'INSERT INTO identity.users (name, contact, password_hash) VALUES ($1, $2, $3) RETURNING *',
        [name, contact, passwordHash ?? null],
    );
    return rows[0];
}

// The account that linked this Telegram chat for alerts. core.telegram_links belongs to the core service; auth only
// reads it, so someone who connected the bot can log in with Telegram straight away.
// In a private chat the chat id is the Telegram user id.
export async function findUserByTelegramChat(telegramUserId) {
    const { rows } = await query(
        `SELECT u.* FROM core.telegram_links l
         JOIN identity.users u ON u.id = l.user_id
         WHERE l.chat_id = $1 AND u.deleted_at IS NULL`,
        [telegramUserId],
    );
    return rows[0] ?? null;
}

export async function findUserByContact(contact) {
    const { rows } = await query('SELECT * FROM identity.users WHERE contact = $1', [contact]);
    return rows[0] ?? null;
}

export async function findUserById(id) {
    const { rows } = await query('SELECT * FROM identity.users WHERE id = $1', [id]);
    return rows[0] ?? null;
}

// A field left out keeps its current value.
export async function updateUser(id, { name, contact, passwordHash }) {
    const { rows } = await query(
        `UPDATE identity.users
         SET name = COALESCE($2, name), contact = COALESCE($3, contact), password_hash = COALESCE($4, password_hash)
         WHERE id = $1
         RETURNING *`,
        [id, name ?? null, contact ?? null, passwordHash ?? null],
    );
    return rows[0] ?? null;
}
