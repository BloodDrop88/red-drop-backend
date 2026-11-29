import { AppError } from '../utils/errors.js';
import * as notificationsRepository from '../repositories/notificationsRepository.js';
import * as inboxRepository from '../repositories/inboxRepository.js';
import { inboxChanged } from '../socket/events.js';

// After this many tries a message is given up on, so one bad message cannot block the queue.
const MAX_ATTEMPTS = 3;

// Templates that also go in the website's notification list (api.md, Templates). Left out on purpose:
// `confirm_prompt` (a delayed question; the website asks it on Home and Request details) and the walk-in desk
// messages `walkin_staff` and `walkin_staff_handled` (the staff home shows the desk live).
// `request_alert` is written by matching, not here.
export const INBOX_TEMPLATES = new Set([
    'request_rejected',
    'donor_coming',
    'arrival_details',
    'thank_you',
    'request_closed',
    'request_expired',
    'stale_admin',
    'join_request',
    'join_request_unmanaged',
    'join_decided',
    'org_registered',
    'org_decided',
    'walkin_ineligible_donor',
    'role_changed',
]);

// Saves the message in the user's website list (every user, Telegram or not), then queues it on Telegram if they
// linked it, optionally held back for `delayMinutes`. Returns the outbox id, or null when nothing went to Telegram.
// Never throws: a message is never worth failing the action for.
export async function notifyUser(userId, template, params, delayMinutes = 0) {
    if (INBOX_TEMPLATES.has(template)) {
        try {
            await inboxRepository.insertForUser(userId, template, params);
            inboxChanged([userId]);
        } catch (err) {
            console.error(`Could not save ${template} in the inbox of user ${userId}:`, err.message);
        }
    }
    try {
        return await notificationsRepository.queueForUser(userId, template, params, delayMinutes);
    } catch (err) {
        console.error(`Could not queue ${template} for user ${userId}:`, err.message);
        return null;
    }
}

export async function notifyAdmins(template, params) {
    if (INBOX_TEMPLATES.has(template)) {
        try {
            inboxChanged(await inboxRepository.insertForAdmins(template, params));
        } catch (err) {
            console.error(`Could not save ${template} in the admins' inboxes:`, err.message);
        }
    }
    try {
        return await notificationsRepository.queueForAdmins(template, params);
    } catch (err) {
        console.error(`Could not queue ${template} for admins:`, err.message);
        return 0;
    }
}

// The bell: the user's latest notifications and how many are unread.
export async function listInbox(userId, limit) {
    const [rows, unreadCount] = await Promise.all([
        inboxRepository.listForUser(userId, limit),
        inboxRepository.countUnread(userId),
    ]);
    return {
        unreadCount,
        items: rows.map((row) => ({
            id: row.id,
            template: row.template,
            params: row.params,
            read: row.read_at !== null,
            createdAt: row.created_at,
        })),
    };
}

export async function markInboxRead(userId, ids) {
    await inboxRepository.markRead(userId, ids ?? null);
}

export async function cancelWaiting(template, match) {
    try {
        return await notificationsRepository.cancelWaiting(template, match);
    } catch (err) {
        console.error(`Could not cancel waiting ${template}:`, err.message);
        return 0;
    }
}

export async function editSentMessages(template, match, newTemplate, params, { exceptUserId = null } = {}) {
    try {
        return await notificationsRepository.queueEdits(template, match, newTemplate, params, exceptUserId);
    } catch (err) {
        console.error(`Could not queue edits of ${template}:`, err.message);
        return 0;
    }
}

export async function claimForBot(limit) {
    const rows = await notificationsRepository.claim(limit);
    return rows.map((row) => ({
        id: row.id,
        chatId: row.chat_id,
        template: row.template,
        params: row.params,
        attempt: row.attempts,
        // Set when this edits an earlier message instead of sending a new one.
        editMessageId: row.edit_message_id === null ? null : Number(row.edit_message_id),
    }));
}

// The bot reports what happened to one claimed message.
export async function recordResult(id, result) {
    if (result.ok) {
        if (!(await notificationsRepository.markSent(id, result.messageId))) throw notClaimed();
        return { status: 'sent' };
    }
    const failed = await notificationsRepository.markFailed(id, {
        error: result.error,
        // A blocked chat will not start working on a retry.
        retry: Boolean(result.retry) && !result.blocked,
        maxAttempts: MAX_ATTEMPTS,
    });
    if (!failed) throw notClaimed();
    // Telegram 403: the user blocked the bot, so stop messaging that chat until they link again.
    if (result.blocked) await notificationsRepository.deactivateChat(failed.chat_id);
    return { status: failed.status };
}

function notClaimed() {
    return new AppError(409, 'NOTIFICATION_NOT_CLAIMED', 'This message is not waiting for a result.');
}
