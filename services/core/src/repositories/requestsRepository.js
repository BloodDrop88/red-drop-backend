import { query } from '../config/db.js';

// Every read returns the request with its hospital, owner names and the distance from the viewer.
// $1 and $2 are always the viewer's lat and lng (NULL when unknown, which makes distance_km NULL).
const SELECT_REQUEST = `
    SELECT r.*,
           h.name AS hospital_name, h.address AS hospital_address, h.phone AS hospital_phone,
           h.lat AS hospital_lat, h.lng AS hospital_lng,
           owner_org.name AS owner_org_name,
           owner.name AS owner_user_name,
           (SELECT count(*)::int FROM core.alert_log a WHERE a.request_id = r.id) AS alerted_count,
           (SELECT count(*)::int FROM core.blood_responses s
            WHERE s.request_id = r.id AND s.status = 'confirmed') AS units_confirmed,
           (SELECT count(*)::int FROM core.blood_responses s
            WHERE s.request_id = r.id AND s.status IN ('awaiting', 'confirmed')) AS responding_count,
           doc.original_name AS document_name, doc.mime AS document_mime, doc.size_bytes AS document_size,
           core.distance_km($1, $2, h.lat, h.lng) AS distance_km
    FROM core.blood_requests r
    LEFT JOIN core.request_documents doc ON doc.request_id = r.id
    JOIN core.organizations h ON h.id = r.hospital_org_id
    LEFT JOIN core.organizations owner_org ON owner_org.id = r.owner_org_id
    JOIN identity.users owner ON owner.id = r.owner_user_id`;

const BY_URGENCY_THEN_NEWEST = `
    ORDER BY CASE r.urgency WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, r.created_at DESC`;

export async function findOpenFeed({ lat, lng }) {
    const { rows } = await query(
        `${SELECT_REQUEST}
         WHERE r.status IN ('verified', 'responding') AND r.expires_at > now()
         ${BY_URGENCY_THEN_NEWEST}
         LIMIT 50`,
        [lat, lng],
    );
    return rows;
}

export async function findById(id, { lat, lng }) {
    const { rows } = await query(`${SELECT_REQUEST} WHERE r.id = $3`, [lat, lng, id]);
    return rows[0] ?? null;
}

// Requests the user posted, plus every request posted by their organization.
export async function findOwnedBy({ userId, orgId }, { lat, lng }) {
    const { rows } = await query(
        `${SELECT_REQUEST}
         WHERE r.owner_user_id = $3 OR ($4::uuid IS NOT NULL AND r.owner_org_id = $4)
         ORDER BY r.created_at DESC
         LIMIT 100`,
        [lat, lng, userId, orgId],
    );
    return rows;
}

export async function findForAdmin(statuses, { lat, lng }) {
    const { rows } = await query(
        `${SELECT_REQUEST}
         WHERE $3::text[] IS NULL OR r.status = ANY($3)
         ORDER BY r.created_at DESC
         LIMIT 200`,
        [lat, lng, statuses],
    );
    return rows;
}

// Pass `client` to run it inside a transaction (a request and its document are saved together).
export async function insertRequest(values, client = null) {
    const { rows } = await (client ?? { query }).query(
        `INSERT INTO core.blood_requests
             (owner_user_id, owner_org_id, hospital_org_id, blood_type, urgency, units_needed, notes,
              status, verified_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text,
                 CASE WHEN $8::text = 'verified' THEN now() END,
                 CASE WHEN $8::text = 'verified' THEN now() + make_interval(hours => $9) END)
         RETURNING id`,
        [
            values.ownerUserId,
            values.ownerOrgId,
            values.hospitalOrgId,
            values.bloodType,
            values.urgency,
            values.unitsNeeded,
            values.notes,
            values.status,
            values.deadlineHours,
        ],
    );
    return rows[0].id;
}

// The guarded updates below change a row only if it is still in one of `fromStatuses`.
// Zero rows back means the request does not exist or has already moved on, so the caller returns 404 or 409.

export async function verifyRequest(id, { fromStatuses, verifiedBy, deadlineHours }) {
    const { rows } = await query(
        `UPDATE core.blood_requests
         SET status = 'verified', verified_at = now(), verified_by = $3,
             expires_at = now() + make_interval(hours => $4), updated_at = now()
         WHERE id = $1 AND status = ANY($2)
         RETURNING id`,
        [id, fromStatuses, verifiedBy, deadlineHours],
    );
    return rows[0]?.id ?? null;
}

// Pass `client` to run it inside a transaction (cancelling also voids responses in the same transaction).
export async function closeRequest(id, { fromStatuses, status, rejectReason = null }, client = null) {
    const { rows } = await (client ?? { query }).query(
        `UPDATE core.blood_requests
         SET status = $3, reached_stage = status, reject_reason = $4, closed_at = now(), updated_at = now()
         WHERE id = $1 AND status = ANY($2)
         RETURNING id`,
        [id, fromStatuses, status, rejectReason],
    );
    return rows[0]?.id ?? null;
}

export async function findStatus(id) {
    const { rows } = await query('SELECT status FROM core.blood_requests WHERE id = $1', [id]);
    return rows[0]?.status ?? null;
}

// Inside a transaction: lock the request so two responses or confirmations cannot race each other.
export async function lockForUpdate(client, id) {
    const { rows } = await client.query('SELECT * FROM core.blood_requests WHERE id = $1 FOR UPDATE', [id]);
    return rows[0] ?? null;
}

// Inside a transaction: moves an open request between verified and responding, or to fulfilled.
export async function setOpenStatus(client, id, status) {
    await client.query(
        `UPDATE core.blood_requests
         SET status = $2, updated_at = now(),
             reached_stage = CASE WHEN $2 = 'fulfilled' THEN status ELSE reached_stage END,
             closed_at = CASE WHEN $2 = 'fulfilled' THEN now() ELSE closed_at END
         WHERE id = $1`,
        [id, status],
    );
}
