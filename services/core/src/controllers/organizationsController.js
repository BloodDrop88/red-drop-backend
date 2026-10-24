import { z } from 'zod';
import * as organizationsRepository from '../repositories/organizationsRepository.js';

const searchQuery = z.object({ search: z.string().trim().max(100).optional() });

function toOrganization(row) {
    return {
        id: row.id,
        name: row.name,
        type: row.type,
        address: row.address,
        phone: row.phone,
        lat: row.lat,
        lng: row.lng,
    };
}

// A plain lookup with no rules, so the controller reads the repository directly.
export async function listVerified(req, res) {
    const { search } = searchQuery.parse(req.query);
    const rows = await organizationsRepository.searchVerifiedOrganizations(search);
    res.json(rows.map(toOrganization));
}
