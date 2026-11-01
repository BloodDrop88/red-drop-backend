import { AppError } from '../utils/errors.js';
import * as notificationsRepository from '../repositories/notificationsRepository.js';

// After this many tries a message is given up on, so one bad message cannot block the queue.
const MAX_ATTEMPTS = 3;

// Queues a message for a user if they have Telegram linked, optionally held back for `delayMinutes`.
// Never throws: a message is never worth failing the action for.
export async function notifyUser(userId, template, params, delayMinutes = 0) {
    try {
        return await notificationsRepository.queueForUser(userId, template, params, delayMinutes);
    } catch (err) {
        console.error(`Could not queue ${template} for user ${userId}:`, err.message);
        return null;
    }
}

export async function notifyAdmins(template, params) {
    try {
        return await notificationsRepository.queueForAdmins(template, params);
    } catch (err) {
        console.error(`Could not queue ${template} for admins:`, err.message);
        return 0;
    }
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
