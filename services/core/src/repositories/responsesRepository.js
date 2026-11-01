import { query } from '../config/db.js';

// Every read returns the response with the donor's name and blood type, and the request's owner, so
// services can check permissions without a second query.
const SELECT_RESPONSE = `
    SELECT s.*,
           donor.name AS donor_name, d.blood_type AS donor_blood_type,
           r.owner_user_id, r.owner_org_id, r.status AS request_status,
           confirmer.name AS confirmed_by_name
    FROM core.blood_responses s
    JOIN identity.users donor ON donor.id = s.donor_user_id
    LEFT JOIN core.donor_profiles d ON d.user_id = s.donor_user_id
    JOIN core.blood_requests r ON r.id = s.request_id
    LEFT JOIN identity.users confirmer ON confirmer.id = s.confirmed_by`;

export async function findById(id) {
    const { rows } = await query(`${SELECT_RESPONSE} WHERE s.id = $1`, [id]);
    return rows[0] ?? null;
}

export async function listForRequest(requestId) {
    const { rows } = await query(`${SELECT_RESPONSE} WHERE s.request_id = $1 ORDER BY s.responded_at`, [requestId]);
    return rows;
}

// The donor's responses, newest first, each with a short summary of its request and hospital.
export async function listForDonor(donorUserId) {
    const { rows } = await query(
        `SELECT s.*, r.blood_type, r.urgency, r.units_needed, r.status AS request_status,
                h.name AS hospital_name, h.address AS hospital_address, h.phone AS hospital_phone,
                h.lat AS hospital_lat, h.lng AS hospital_lng
         FROM core.blood_responses s
         JOIN core.blood_requests r ON r.id = s.request_id
         JOIN core.organizations h ON h.id = r.hospital_org_id
         WHERE s.donor_user_id = $1
         ORDER BY s.responded_at DESC
         LIMIT 100`,
        [donorUserId],
    );
    return rows;
}

// Inside a transaction. Throws Postgres 23505 if the donor already has an active response to this request.
export async function insert(client, { requestId, donorUserId }) {
    const { rows } = await client.query(
        'INSERT INTO core.blood_responses (request_id, donor_user_id) VALUES ($1, $2) RETURNING *',
        [requestId, donorUserId],
    );
    return rows[0];
}

// Inside a transaction: an awaiting response moves to `status`. Zero rows means it was not awaiting any more.
export async function closeAwaiting(client, id, status, { confirmedBy = null } = {}) {
    const { rows } = await client.query(
        `UPDATE core.blood_responses
         SET status = $2, closed_at = now(),
             confirmed_at = CASE WHEN $2 = 'confirmed' THEN now() END,
             confirmed_by = CASE WHEN $2 = 'confirmed' THEN $3::uuid END
         WHERE id = $1 AND status = 'awaiting'
         RETURNING *`,
        [id, status, confirmedBy],
    );
    return rows[0] ?? null;
}

// Inside a transaction: every awaiting response on the request becomes void. Returns the donors who were on the way.
export async function voidAwaiting(client, requestId) {
    const { rows } = await client.query(
        `UPDATE core.blood_responses SET status = 'void', closed_at = now()
         WHERE request_id = $1 AND status = 'awaiting'
         RETURNING id, donor_user_id`,
        [requestId],
    );
    return rows;
}

// Inside a transaction: how many units are confirmed and how many donors are still active on the request.
export async function countForRequest(client, requestId) {
    const { rows } = await client.query(
        `SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
                count(*) FILTER (WHERE status IN ('awaiting', 'confirmed'))::int AS active
         FROM core.blood_responses WHERE request_id = $1`,
        [requestId],
    );
    return rows[0];
}

// Inside a transaction: a confirmed donation counts. Donations go up by one, the last donation is today,
// and the donor is unavailable until cooling-off ends (domain-rules.md).
export async function creditDonor(client, { donorUserId, donationDate }) {
    await client.query(
        `UPDATE core.donor_profiles
         SET donations_count = donations_count + 1, last_donation_date = $2, available = false, updated_at = now()
         WHERE user_id = $1`,
        [donorUserId, donationDate],
    );
}

export async function logDonation(client, { orgId, donorUserId, kind = 'request', sourceId, outcome, handledBy }) {
    await client.query(
        `INSERT INTO core.donation_log (org_id, donor_user_id, kind, source_id, outcome, handled_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [orgId, donorUserId, kind, sourceId, outcome, handledBy],
    );
}

// The requester answered "Not yet" for this donor (on Telegram).
export async function recordNotYet(id) {
    const { rows } = await query(
        `UPDATE core.blood_responses SET not_yet_count = not_yet_count + 1, last_not_yet_at = now()
         WHERE id = $1 AND status = 'awaiting'
         RETURNING id`,
        [id],
    );
    return rows[0]?.id ?? null;
}

// Awaiting responses the requester said Not yet to, older than `minutes`: the donor did not come.
export async function findNoShowCandidates(minutes) {
    const { rows } = await query(
        `SELECT id FROM core.blood_responses
         WHERE status = 'awaiting' AND not_yet_count > 0 AND responded_at <= now() - make_interval(mins => $1)
         ORDER BY responded_at
         LIMIT 100`,
        [minutes],
    );
    return rows.map((row) => row.id);
}

export async function listAwaitingIds(requestId) {
    const { rows } = await query(
        "SELECT id FROM core.blood_responses WHERE request_id = $1 AND status = 'awaiting' ORDER BY responded_at",
        [requestId],
    );
    return rows.map((row) => row.id);
}
