import { z } from 'zod';
import * as bloodBanksService from '../services/bloodBanksService.js';
import * as walkInsService from '../services/walkInsService.js';

const bankParams = z.object({ id: z.uuid('This blood bank does not exist.') });
const walkInParams = z.object({ id: z.uuid('This walk-in does not exist.') });
const orgParams = z.object({ id: z.uuid('This organization does not exist.') });

const listQuery = z
    .object({
        search: z.string().trim().max(100).optional(),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
    })
    .refine((q) => (q.lat === undefined) === (q.lng === undefined), {
        message: 'Send both lat and lng, or neither.',
        path: ['lat'],
    });

const resolveSchema = z.object({
    outcome: z.enum(['donated', 'ineligible', 'noshow'], { error: 'Choose donated, ineligible or noshow.' }),
});

export async function listBanks(req, res) {
    res.json(await bloodBanksService.listBloodBanks(req.user.id, listQuery.parse(req.query)));
}

export async function getBank(req, res) {
    const { id } = bankParams.parse(req.params);
    const { lat, lng } = listQuery.parse(req.query);
    res.json(await bloodBanksService.getBloodBank(req.user.id, id, { lat, lng }));
}

export async function start(req, res) {
    const { id } = bankParams.parse(req.params);
    res.status(201).json(await walkInsService.startWalkIn(req.user.id, id));
}

export async function arrive(req, res) {
    const { id } = walkInParams.parse(req.params);
    res.json(await walkInsService.arrive(req.user.id, id));
}

export async function cancel(req, res) {
    const { id } = walkInParams.parse(req.params);
    res.json(await walkInsService.cancel(req.user.id, id));
}

export async function resolve(req, res) {
    const { id } = walkInParams.parse(req.params);
    const { outcome } = resolveSchema.parse(req.body);
    res.json(await walkInsService.resolve(req.user.id, id, outcome));
}

export async function listMine(req, res) {
    res.json(await walkInsService.listMine(req.user.id));
}

export async function listAtDesk(req, res) {
    const { id } = orgParams.parse(req.params);
    res.json(await walkInsService.listAtDesk(req.user.id, id));
}
