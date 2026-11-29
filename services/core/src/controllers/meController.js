import { z } from 'zod';
import { BLOOD_TYPES } from '../utils/blood.js';
import * as usersService from '../services/usersService.js';
import * as donorService from '../services/donorService.js';
import * as telegramService from '../services/telegramService.js';
import * as notificationsService from '../services/notificationsService.js';
import * as accountService from '../services/accountService.js';

const donorProfileSchema = z
    .object({
        bloodType: z.enum(BLOOD_TYPES, { error: 'Choose your blood type.' }),
        // Sanity bounds only. The real age and weight rules are still an open question in project.md.
        age: z.number().int().min(16, 'Enter an age of 16 or over.').max(100).nullish(),
        weightKg: z.number().int().min(30, 'Enter a weight of 30 kg or more.').max(250).nullish(),
        lat: z.number().min(-90).max(90).nullish(),
        lng: z.number().min(-180).max(180).nullish(),
        locationLabel: z.string().trim().max(100).nullish(),
    })
    .refine((body) => (body.lat == null) === (body.lng == null), {
        message: 'Send both lat and lng, or neither.',
        path: ['lat'],
    });

const availabilitySchema = z.object({
    available: z.boolean({ error: 'Send available as true or false.' }),
});

export async function getMe(req, res) {
    res.json(await usersService.getMe(req.user.id));
}

export async function putDonorProfile(req, res) {
    const input = donorProfileSchema.parse(req.body);
    await donorService.saveDonorProfile(req.user.id, input);
    res.json(await usersService.getMe(req.user.id));
}

export async function patchAvailability(req, res) {
    const { available } = availabilitySchema.parse(req.body);
    await donorService.setAvailability(req.user.id, available);
    res.json(await usersService.getMe(req.user.id));
}
export async function createTelegramLinkToken(req, res) {
    res.status(201).json(await telegramService.createLinkToken(req.user.id));
}

// The Telegram login popup's data, as sent to POST /auth/telegram. Every field is kept, because Telegram signs them all.
const digits = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]);
const telegramLoginSchema = z.looseObject({
    id: digits,
    username: z.string().max(64).optional(),
    auth_date: digits,
    hash: z.string().regex(/^[0-9a-f]{64}$/),
});

// Either the Telegram website login's data, or { ticket } from logging in through the Telegram app.
export async function linkTelegramFromLogin(req, res) {
    if (typeof req.body?.ticket === 'string') {
        await telegramService.linkFromTicket(req.user.id, z.string().min(1).max(2048).parse(req.body.ticket));
    } else {
        await telegramService.linkFromLogin(req.user.id, telegramLoginSchema.parse(req.body));
    }
    res.json(await usersService.getMe(req.user.id));
}

const deleteAccountSchema = z.object({ ticket: z.string().min(1).max(2048) });

// The ticket comes from POST /auth/account/deletion-ticket, which checks the password first.
export async function deleteAccount(req, res) {
    const { ticket } = deleteAccountSchema.parse(req.body ?? {});
    await accountService.deleteAccount(req.user.id, ticket);
    res.status(204).end();
}

export async function deleteTelegram(req, res) {
    await telegramService.unlinkUser(req.user.id);
    res.status(204).end();
}

const inboxQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });
const markReadSchema = z.object({
    ids: z.array(z.uuid('Unknown notification.')).max(100).optional(),
});

export async function listNotifications(req, res) {
    const { limit } = inboxQuery.parse(req.query);
    res.json(await notificationsService.listInbox(req.user.id, limit));
}

// No ids: everything is marked read (opening the list does this).
export async function markNotificationsRead(req, res) {
    const { ids } = markReadSchema.parse(req.body ?? {});
    await notificationsService.markInboxRead(req.user.id, ids);
    res.status(204).end();
}
