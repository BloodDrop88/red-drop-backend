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

export async function findById(id) {
    const { rows } = await query('SELECT * FROM core.organizations WHERE id = $1', [id]);
    return rows[0] ?? null;
}

// Declined registrations do not hold on to their name.
export async function nameInUse(name) {
    const { rowCount } = await query(
        "SELECT 1 FROM core.organizations WHERE lower(name) = lower($1) AND status <> 'declined'",
        [name],
    );
    return rowCount > 0;
}

// Inside the transaction that also stores the document and the applicant's membership.
export async function insertPending(client, { name, type, address, phone, lat, lng, registeredBy }) {
    const { rows } = await client.query(
        `INSERT INTO core.organizations (name, type, address, phone, lat, lng, registered_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [name, type, address, phone, lat, lng, registeredBy],
    );
    return rows[0];
}

export async function lockForUpdate(client, id) {
    const { rows } = await client.query('SELECT * FROM core.organizations WHERE id = $1 FOR UPDATE', [id]);
    return rows[0] ?? null;
}

// Pending to verified or declined. Null when someone else already decided (first decision wins).
export async function decide(client, id, { status, decidedBy, reason = null }) {
    const { rows } = await client.query(
        `UPDATE core.organizations
         SET status = $2, decided_by = $3, decided_at = now(), decline_reason = $4
         WHERE id = $1 AND status = 'pending'
         RETURNING *`,
        [id, status, decidedBy, reason],
    );
    return rows[0] ?? null;
}

// Newest first, with who registered it and the document. Up to 200, like the admin request list.
export async function findForAdmin(status) {
    const { rows } = await query(
        `SELECT o.*,
                u.name AS applicant_name, u.contact AS applicant_contact,
                d.original_name AS document_name, d.mime AS document_mime, d.size_bytes AS document_size
         FROM core.organizations o
         LEFT JOIN identity.users u ON u.id = o.registered_by
         LEFT JOIN core.organization_documents d ON d.org_id = o.id
         WHERE $1::text IS NULL OR o.status = $1
         ORDER BY o.created_at DESC
         LIMIT 200`,
        [status ?? null],
    );
    return rows;
}
