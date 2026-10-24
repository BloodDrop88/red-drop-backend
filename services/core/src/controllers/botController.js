import { z } from 'zod';
import * as telegramService from '../services/telegramService.js';

// Telegram chat ids are integers that can exceed 2^31, so they travel as strings or numbers.
const chatId = z.union([z.string().regex(/^-?\d+$/), z.number().int()]).transform(String);

const linkSchema = z.object({
    token: z.string().min(1).max(64),
    chatId,
    username: z.string().max(64).nullish(),
});

const unlinkSchema = z.object({ chatId });

export async function link(req, res) {
    const { token, chatId: id, username } = linkSchema.parse(req.body);
    res.json(await telegramService.linkChat({ token, chatId: id, username: username ?? null }));
}

export async function unlink(req, res) {
    const { chatId: id } = unlinkSchema.parse(req.body);
    res.json(await telegramService.unlinkChat(id));
}
