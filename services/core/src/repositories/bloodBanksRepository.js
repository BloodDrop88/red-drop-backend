import { query } from '../config/db.js';

// $1 and $2 are the viewer's lat and lng (NULL when unknown, which makes distance_km NULL).
// A partner is on Red Drop with someone to confirm a donation: a verified organization with active staff.
const SELECT_BANK = `
    SELECT b.*, core.distance_km($1, $2, b.lat, b.lng) AS distance_km,
           (o.status = 'verified' AND EXISTS (
               SELECT 1 FROM core.org_memberships m WHERE m.org_id = b.org_id AND m.status = 'active'
           )) IS TRUE AS partner
    FROM core.blood_banks b
    LEFT JOIN core.organizations o ON o.id = b.org_id`;

export async function search({ lat, lng }, text) {
    const { rows } = await query(
        `${SELECT_BANK}
         WHERE $3::text IS NULL OR b.name ILIKE '%' || $3 || '%' OR b.address ILIKE '%' || $3 || '%'
         ORDER BY core.distance_km($1, $2, b.lat, b.lng) NULLS LAST, b.name
         LIMIT 50`,
        [lat, lng, text || null],
    );
    return rows;
}

export async function findById(id, { lat, lng }) {
    const { rows } = await query(`${SELECT_BANK} WHERE b.id = $3`, [lat, lng, id]);
    return rows[0] ?? null;
}

// A verified organization of type blood bank is listed straight away. If it was already listed under this name
// with no organization, it takes that listing over.
export async function insertForOrganization(client, org) {
    await client.query(
        `INSERT INTO core.blood_banks (org_id, name, address, lat, lng)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ((lower(name))) DO UPDATE SET org_id = EXCLUDED.org_id
         WHERE core.blood_banks.org_id IS NULL`,
        [org.id, org.name, org.address, org.lat, org.lng],
    );
}
