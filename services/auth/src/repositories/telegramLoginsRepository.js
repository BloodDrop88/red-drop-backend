import { query } from '../config/db.js';

// Logging in through the Telegram app (identity.telegram_logins). Every change is a guarded update, so each step
// happens once: Start (waiting -> asked), Yes or No (asked -> approved or declined), the website collecting the
// session (approved -> used).

export async function create({ startToken, pollSecretHash, code, minutes }) {
    // Old attempts are of no use to anyone; clear them while we are here.
    await query(`DELETE FROM identity.telegram_logins WHERE created_at < now() - interval '1 day'`);
    const { rows } = await query(
        `INSERT INTO identity.telegram_logins (start_token, poll_secret_hash, code, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(mins => $4))
         RETURNING id, code, expires_at`,
        [startToken, pollSecretHash, code, minutes],
    );
    return rows[0];
}

export async function findById(id) {
    const { rows } = await query('SELECT * FROM identity.telegram_logins WHERE id = $1', [id]);
    return rows[0] ?? null;
}

// The person tapped Start. Tapping it again from the same Telegram account just asks again.
export async function markAsked({ startToken, telegramUserId, username, firstName, lastName }) {
    const { rows } = await query(
        `UPDATE identity.telegram_logins
         SET status = 'asked', telegram_user_id = $2, username = $3, first_name = $4, last_name = $5
         WHERE start_token = $1 AND expires_at > now()
           AND (status = 'waiting' OR (status = 'asked' AND telegram_user_id = $2))
         RETURNING id, code, expires_at`,
        [startToken, telegramUserId, username, firstName, lastName],
    );
    return rows[0] ?? null;
}

// Yes or No (or a shared phone number, which is Yes), only from the Telegram account that tapped Start, and only once.
// Without an id it answers that account's latest open question (the bot's keyboard buttons carry no id).
export async function answer({ id, telegramUserId, approve, phone }) {
    const { rows } = await query(
        `UPDATE identity.telegram_logins SET status = $3, phone = $4
         WHERE id = (
             SELECT id FROM identity.telegram_logins
             WHERE telegram_user_id = $2 AND status = 'asked' AND expires_at > now() AND ($1::uuid IS NULL OR id = $1)
             ORDER BY created_at DESC
             LIMIT 1
         )
         RETURNING status`,
        [id ?? null, telegramUserId, approve ? 'approved' : 'declined', phone ?? null],
    );
    return rows[0]?.status ?? null;
}

// The website collects an approved login once.
export async function takeApproved(id) {
    const { rows } = await query(
        `UPDATE identity.telegram_logins SET status = 'used' WHERE id = $1 AND status = 'approved' RETURNING *`,
        [id],
    );
    return rows[0] ?? null;
}
