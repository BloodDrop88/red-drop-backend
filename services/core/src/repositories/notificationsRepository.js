import { query } from '../config/db.js';

// A claim that the bot never reported on (it crashed mid-send) is retried after this long.
const STALE_CLAIM_MINUTES = 2;

export async function queueForUser(userId, template, params) {
    // Only users with an active Telegram link can be messaged; returns null when there is no one to send to.
    const { rows } = await query(
        `INSERT INTO core.notifications (user_id, chat_id, template, params)
         SELECT user_id, chat_id, $2, $3 FROM core.telegram_links WHERE user_id = $1 AND active
         RETURNING id`,
        [userId, template, params],
    );
    return rows[0]?.id ?? null;
}

// Hands the bot the oldest waiting messages. SKIP LOCKED lets two bot copies claim at once without double-sending.
export async function claim(limit) {
    const { rows } = await query(
        `UPDATE core.notifications
         SET status = 'sending', claimed_at = now(), attempts = attempts + 1
         WHERE id IN (
             SELECT id FROM core.notifications
             WHERE status = 'queued'
                OR (status = 'sending' AND claimed_at < now() - make_interval(mins => $2))
             ORDER BY created_at
             LIMIT $1
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, chat_id, template, params, attempts`,
        [limit, STALE_CLAIM_MINUTES],
    );
    return rows;
}

export async function markSent(id, messageId) {
    const { rows } = await query(
        `UPDATE core.notifications SET status = 'sent', message_id = $2, sent_at = now(), error = NULL
         WHERE id = $1 AND status = 'sending'
         RETURNING id`,
        [id, messageId],
    );
    return rows[0]?.id ?? null;
}

// `retry` puts the message back in the queue unless it has had `maxAttempts` tries; otherwise it is given up on.
export async function markFailed(id, { error, retry, maxAttempts }) {
    const { rows } = await query(
        `UPDATE core.notifications
         SET status = CASE WHEN $3 AND attempts < $4 THEN 'queued' ELSE 'failed' END, error = $2
         WHERE id = $1 AND status = 'sending'
         RETURNING chat_id, status`,
        [id, error, retry, maxAttempts],
    );
    return rows[0] ?? null;
}

export async function deactivateChat(chatId) {
    await query('UPDATE core.telegram_links SET active = false WHERE chat_id = $1', [chatId]);
}
