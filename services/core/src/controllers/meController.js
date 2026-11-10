import { z } from 'zod';
import { BLOOD_TYPES } from '../utils/blood.js';
import * as usersService from '../services/usersService.js';
import * as donorService from '../services/donorService.js';
import * as telegramService from '../services/telegramService.js';
import * as notificationsService from '../services/notificationsService.js';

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
