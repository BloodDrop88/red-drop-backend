import { z } from 'zod';
import * as telegramService from '../services/telegramService.js';
import * as notificationsService from '../services/notificationsService.js';
import * as botActionsService from '../services/botActionsService.js';

// Telegram chat ids are integers that can exceed 2^31, so they travel as strings or numbers.
const chatId = z.union([z.string().regex(/^-?\d+$/), z.number().int()]).transform(String);

const linkSchema = z.object({
    token: z.string().min(1).max(64),
    chatId,
    username: z.string().max(64).nullish(),
});

// /bot/unlink and /bot/status only need the chat.
const chatSchema = z.object({ chatId });

export async function link(req, res) {
    const { token, chatId: id, username } = linkSchema.parse(req.body);
    res.json(await telegramService.linkChat({ token, chatId: id, username: username ?? null }));
}

export async function status(req, res) {
    const { chatId: id } = chatSchema.parse(req.body);
    res.json(await telegramService.chatStatus(id));
}

export async function unlink(req, res) {
    const { chatId: id } = chatSchema.parse(req.body);
    res.json(await telegramService.unlinkChat(id));
}

const claimSchema = z.object({ limit: z.number().int().min(1).max(50).default(10) });
const notificationParams = z.object({ id: z.uuid() });
const resultSchema = z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), messageId: z.number().int() }),
    z.object({
        ok: z.literal(false),
        error: z.string().max(500),
        // Telegram 403: the user blocked the bot.
        blocked: z.boolean().default(false),
        // A temporary failure (network, Telegram 429 or 5xx) worth trying again.
        retry: z.boolean().default(false),
    }),
]);

// The bot polls this every few seconds for messages to send.
export async function claimOutbox(req, res) {
    const { limit } = claimSchema.parse(req.body ?? {});
    res.json(await notificationsService.claimForBot(limit));
}

export async function reportResult(req, res) {
    const { id } = notificationParams.parse(req.params);
    res.json(await notificationsService.recordResult(id, resultSchema.parse(req.body)));
}

const actionSchema = z.object({
    action: z.enum(['recv_yes', 'recv_no', 'walkin_donated', 'walkin_ineligible', 'walkin_noshow']),
    entityId: z.uuid(),
    chatId,
    messageId: z.number().int().optional(),
    telegramUserId: z.union([z.string(), z.number()]).optional(),
});

// A button tap forwarded by the bot. 200 { result, text }, 409 when already handled (details.handledBy), 403 when not allowed.
export async function action(req, res) {
    const input = actionSchema.parse(req.body);
    res.json(await botActionsService.handleAction(input));
}
