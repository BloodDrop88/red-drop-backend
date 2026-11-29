import { query } from '../config/db.js';

// Nothing is written for a deleted account (a walk-in at the desk can still be confirmed after the donor deleted it).
export async function insertForUser(userId, template, params) {
    await query(
        `INSERT INTO core.inbox (user_id, template, params)
         SELECT id, $2, $3 FROM identity.users WHERE id = $1 AND deleted_at IS NULL`,
        [userId, template, params],
    );
}

// One entry for every platform admin. Returns their ids, so their bells can be told.
export async function insertForAdmins(template, params) {
    const { rows } = await query(
        `INSERT INTO core.inbox (user_id, template, params)
         SELECT id, $1, $2 FROM identity.users WHERE platform_role = 'admin'
         RETURNING user_id`,
        [template, params],
    );
    return rows.map((row) => row.user_id);
}

// Newest first.
export async function listForUser(userId, limit) {
    const { rows } = await query(
        `SELECT id, template, params, read_at, created_at
         FROM core.inbox
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [userId, limit],
    );
    return rows;
}

export async function countUnread(userId) {
    const { rows } = await query('SELECT count(*)::int AS count FROM core.inbox WHERE user_id = $1 AND read_at IS NULL', [
        userId,
    ]);
    return rows[0].count;
}

// Marks the given entries read, or every unread one when `ids` is null. Only the user's own entries change.
export async function markRead(userId, ids) {
    await query(
        `UPDATE core.inbox SET read_at = now()
         WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2))`,
        [userId, ids],
    );
}
