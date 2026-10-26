import { z } from 'zod';
import { BLOOD_TYPES } from '../utils/blood.js';
import { CLOSED_STATUSES, OPEN_STATUSES, REQUEST_STATUSES, URGENCIES } from '../utils/requestRules.js';
import * as requestsService from '../services/requestsService.js';

const idParams = z.object({ id: z.uuid('This request does not exist.') });

// Optional viewer location for distances. Query strings are text, so coerce them.
const locationQuery = z
    .object({
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
    })
    .refine((q) => (q.lat === undefined) === (q.lng === undefined), {
        message: 'Send both lat and lng, or neither.',
        path: ['lat'],
    });

// Sent as JSON, or as multipart/form-data when a document is attached (then every field arrives as text).
const createSchema = z.object({
    bloodType: z.enum(BLOOD_TYPES, { error: 'Choose the blood type needed.' }),
    urgency: z.enum(URGENCIES, { error: 'Choose how urgent it is.' }),
    unitsNeeded: z.coerce
        .number({ error: 'Enter how many units are needed.' })
        .int()
        .min(1, 'Ask for at least 1 unit.')
        .max(20, 'Ask for 20 units or fewer.'),
    // Not needed for active staff: their organization is the hospital.
    hospitalId: z.preprocess((v) => (v === '' ? undefined : v), z.uuid('Choose a hospital from the list.').optional()),
    notes: z.string().trim().max(500, 'Keep notes under 500 characters.').optional(),
});

// Admin filters: any single status, or the groups used by the All requests screen.
const STATUS_FILTERS = {
    ...Object.fromEntries(REQUEST_STATUSES.map((status) => [status, [status]])),
    open: OPEN_STATUSES,
    closed: CLOSED_STATUSES,
};
const adminListQuery = z.object({
    status: z.enum(Object.keys(STATUS_FILTERS), { error: 'Unknown status filter.' }).optional(),
    // stale=true: only requests waiting for an admin (the "Need confirmation" list).
    stale: z.enum(['true', 'false']).optional(),
});

const rejectSchema = z.object({
    reason: z.string().trim().min(1, 'Tell the requester why.').max(300),
});

export async function listFeed(req, res) {
    const coords = locationQuery.parse(req.query);
    res.json(await requestsService.listOpenFeed(req.user.id, coords));
}

export async function getOne(req, res) {
    const { id } = idParams.parse(req.params);
    const coords = locationQuery.parse(req.query);
    res.json(await requestsService.getRequest(req.user.id, id, coords));
}

export async function create(req, res) {
    const input = createSchema.parse(req.body ?? {});
    // Set by the upload middleware when the form had a `document` file.
    const document = req.file ? { buffer: req.file.buffer, originalName: req.file.originalname } : null;
    res.status(201).json(await requestsService.createRequest(req.user.id, input, document));
}

export async function documentLink(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await requestsService.getDocumentLink(req.user.id, id));
}

export async function cancel(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await requestsService.cancelRequest(req.user.id, id));
}

export async function listMine(req, res) {
    res.json(await requestsService.listMyRequests(req.user.id));
}

export async function adminList(req, res) {
    const { status, stale } = adminListQuery.parse(req.query);
    res.json(
        await requestsService.listForAdmin(req.user.id, status ? STATUS_FILTERS[status] : null, { stale: stale === 'true' }),
    );
}

export async function adminApprove(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await requestsService.approveRequest(req.user.id, id));
}

export async function adminReject(req, res) {
    const { id } = idParams.parse(req.params);
    const { reason } = rejectSchema.parse(req.body);
    res.json(await requestsService.rejectRequest(req.user.id, id, reason));
}

export async function adminConfirmWaiting(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await requestsService.adminConfirmWaiting(req.user.id, id));
}

export async function adminClose(req, res) {
    const { id } = idParams.parse(req.params);
    res.json(await requestsService.adminClose(req.user.id, id));
}
