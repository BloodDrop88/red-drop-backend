import { query } from '../config/db.js';

export async function searchVerifiedOrganizations(search) {
    const { rows } = await query(
        `SELECT * FROM core.organizations
         WHERE status = 'verified' AND ($1::text IS NULL OR name ILIKE '%' || $1 || '%')
         ORDER BY name
         LIMIT 50`,
        [search || null],
    );
    return rows;
}

export async function findVerifiedOrganization(id) {
    const { rows } = await query("SELECT * FROM core.organizations WHERE id = $1 AND status = 'verified'", [id]);
    return rows[0] ?? null;
}
