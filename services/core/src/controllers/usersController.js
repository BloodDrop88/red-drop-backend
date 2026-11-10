import { z } from 'zod';
import * as usersService from '../services/usersService.js';

const searchQuery = z.object({ search: z.string().trim().max(100).optional() });

export async function adminList(req, res) {
    const { search } = searchQuery.parse(req.query);
    res.json(await usersService.adminListUsers(req.user.id, search));
}
