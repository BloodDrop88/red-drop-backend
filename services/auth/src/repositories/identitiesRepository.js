import { query } from '../config/db.js';

// The Red Drop account a Google, Facebook or Telegram account logs in to, or null.
export async function findUser(provider, providerUserId) {
    const { rows } = await query(
        `SELECT u.* FROM identity.user_identities i
         JOIN identity.users u ON u.id = i.user_id
         WHERE i.provider = $1 AND i.provider_user_id = $2 AND u.deleted_at IS NULL`,
        [provider, providerUserId],
    );
    return rows[0] ?? null;
}

// Does nothing if this outside account is already linked, or the user already has another one from this provider.
export async function attach({ provider, providerUserId, userId }) {
    await query(
        `INSERT INTO identity.user_identities (provider, provider_user_id, user_id)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [provider, providerUserId, userId],
    );
}

// Inside a transaction, for a new account: fails (unique_violation) if the outside account was linked meanwhile.
export async function insert(client, { provider, providerUserId, userId }) {
    await client.query(
        'INSERT INTO identity.user_identities (provider, provider_user_id, user_id) VALUES ($1, $2, $3)',
        [provider, providerUserId, userId],
    );
}

export async function listProviders(userId) {
    const { rows } = await query(
        'SELECT provider FROM identity.user_identities WHERE user_id = $1 ORDER BY created_at',
        [userId],
    );
    return rows.map((row) => row.provider);
}
