import { z } from 'zod';
import * as responsesService from '../services/responsesService.js';

const requestParams = z.object({ id: z.uuid('This request does not exist.') });
const responseParams = z.object({ id: z.uuid('This response does not exist.') });

export async function respond(req, res) {
    const { id } = requestParams.parse(req.params);
    res.status(201).json(await responsesService.respond(req.user.id, id));
}

export async function listForRequest(req, res) {
    const { id } = requestParams.parse(req.params);
    res.json(await responsesService.listForRequest(req.user.id, id));
}

export async function withdraw(req, res) {
    const { id } = responseParams.parse(req.params);
    res.json(await responsesService.withdraw(req.user.id, id));
}

export async function confirm(req, res) {
    const { id } = responseParams.parse(req.params);
    res.json(await responsesService.confirm(req.user.id, id));
}

export async function listMine(req, res) {
    res.json(await responsesService.listMine(req.user.id));
}

export async function notYet(req, res) {
    const { id } = responseParams.parse(req.params);
    res.json(await responsesService.notYet(req.user.id, id));
}
