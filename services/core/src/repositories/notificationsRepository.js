import { query } from '../config/db.js';

// A claim that the bot never reported on (it crashed mid-send) is retried after this long.
const STALE_CLAIM_MINUTES = 2;

// Only users with an active Telegram link can be messaged; returns null when there is no one to send to.
// `delayMinutes` holds the message back, for example a reminder that is only due later.
export async function queueForUser(userId, template, params, delayMinutes = 0) {
    const { rows } = await query(
        `INSERT INTO core.notifications (user_id, chat_id, template, params, send_after)
         SELECT user_id, chat_id, $2, $3, now() + make_interval(mins => $4)
         FROM core.telegram_links WHERE user_id = $1 AND active
         RETURNING id`,
        [userId, template, params, delayMinutes],
    );
    return rows[0]?.id ?? null;
}

// One message for every platform admin with Telegram linked. Returns how many were queued.
export async function queueForAdmins(template, params) {
    const { rowCount } = await query(
        `INSERT INTO core.notifications (user_id, chat_id, template, params)
         SELECT u.id, t.chat_id, $1, $2
         FROM identity.users u
         JOIN core.telegram_links t ON t.user_id = u.id AND t.active
         WHERE u.platform_role = 'admin'`,
        [template, params],
    );
    return rowCount;
}

// Withdraws waiting messages that are no longer true, for example a "Did you receive?" for a response
// that was confirmed on the website first. `match` is compared against the message params.
export async function cancelWaiting(template, match) {
    const { rowCount } = await query(
        `UPDATE core.notifications SET status = 'cancelled'
         WHERE template = $1 AND status = 'queued' AND params @> $2`,
        [template, match],
    );
    return rowCount;
}

// Queues an edit of every message of `template` already sent that matches `match`, so each staff member's
// copy shows what happened. Returns how many were queued. `exceptUserId` is the person whose tap already edited theirs.
export async function queueEdits(template, match, newTemplate, params, exceptUserId = null) {
    const { rowCount } = await query(
        `INSERT INTO core.notifications (user_id, chat_id, template, params, edit_message_id)
         SELECT user_id, chat_id, $3, $4, message_id
         FROM core.notifications
         WHERE template = $1 AND status = 'sent' AND message_id IS NOT NULL AND params @> $2
           AND ($5::uuid IS NULL OR user_id <> $5)`,
        [template, match, newTemplate, params, exceptUserId],
    );
    return rowCount;
}

// Hands the bot the oldest waiting messages. SKIP LOCKED lets two bot copies claim at once without double-sending.
export async function claim(limit) {
    const { rows } = await query(
        `UPDATE core.notifications
         SET status = 'sending', claimed_at = now(), attempts = attempts + 1
         WHERE id IN (
             SELECT id FROM core.notifications
             WHERE (status = 'queued' AND send_after <= now())
                OR (status = 'sending' AND claimed_at < now() - make_interval(mins => $2))
             ORDER BY send_after
             LIMIT $1
             FOR UPDATE SKIP LOCKED
         )
         RETURNING id, chat_id, template, params, attempts, edit_message_id`,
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
