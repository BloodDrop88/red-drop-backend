import { query } from '../config/db.js';

export async function findLink(userId) {
    const { rows } = await query('SELECT * FROM core.telegram_links WHERE user_id = $1', [userId]);
    return rows[0] ?? null;
}

// The account an active chat belongs to, with the user's name, or null.
export async function findActiveLinkByChat(chatId) {
    const { rows } = await query(
        `SELECT l.*, u.name AS user_name
         FROM core.telegram_links l
         JOIN identity.users u ON u.id = l.user_id
         WHERE l.chat_id = $1 AND l.active`,
        [chatId],
    );
    return rows[0] ?? null;
}

export async function insertLinkToken(token, userId, minutes) {
    const { rows } = await query(
        `INSERT INTO core.telegram_link_tokens (token, user_id, expires_at)
         VALUES ($1, $2, now() + make_interval(mins => $3))
         RETURNING *`,
        [token, userId, minutes],
    );
    return rows[0];
}

// Inside a transaction: lock the token so two taps on the same link cannot both use it.
export async function lockToken(client, token) {
    const { rows } = await client.query('SELECT * FROM core.telegram_link_tokens WHERE token = $1 FOR UPDATE', [token]);
    return rows[0] ?? null;
}

export async function markTokenUsed(client, token) {
    await client.query('UPDATE core.telegram_link_tokens SET used_at = now() WHERE token = $1', [token]);
}

// Links the chat to the user. A chat linked to another account moves to this one.
export async function saveLink(client, { userId, chatId, username }) {
    await client.query('DELETE FROM core.telegram_links WHERE chat_id = $1 AND user_id <> $2', [chatId, userId]);
    await client.query(
        `INSERT INTO core.telegram_links (user_id, chat_id, username, active, linked_at)
         VALUES ($1, $2, $3, true, now())
         ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, username = EXCLUDED.username,
                                            active = true, linked_at = now()`,
        [userId, chatId, username],
    );
}

export async function deleteLinkForUser(userId) {
    const { rowCount } = await query('DELETE FROM core.telegram_links WHERE user_id = $1', [userId]);
    return rowCount > 0;
}

export async function deleteLinkForChat(chatId) {
    const { rowCount } = await query('DELETE FROM core.telegram_links WHERE chat_id = $1', [chatId]);
    return rowCount > 0;
}
