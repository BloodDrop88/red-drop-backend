import { query } from '../config/db.js';

const SELECT_WALK_IN = `
    SELECT w.*, b.name AS bank_name, b.org_id,
           donor.name AS donor_name, d.blood_type AS donor_blood_type,
           resolver.name AS resolved_by_name
    FROM core.walk_ins w
    JOIN core.blood_banks b ON b.id = w.blood_bank_id
    JOIN identity.users donor ON donor.id = w.donor_user_id
    LEFT JOIN core.donor_profiles d ON d.user_id = w.donor_user_id
    LEFT JOIN identity.users resolver ON resolver.id = w.resolved_by`;

export async function findById(id) {
    const { rows } = await query(`${SELECT_WALK_IN} WHERE w.id = $1`, [id]);
    return rows[0] ?? null;
}

export async function listForDonor(donorUserId) {
    const { rows } = await query(`${SELECT_WALK_IN} WHERE w.donor_user_id = $1 ORDER BY w.going_at DESC LIMIT 50`, [donorUserId]);
    return rows;
}

// Donors at the desk of this organization's banks, longest waiting first.
export async function listHereForOrganization(orgId) {
    const { rows } = await query(`${SELECT_WALK_IN} WHERE b.org_id = $1 AND w.status = 'here' ORDER BY w.arrived_at`, [orgId]);
    return rows;
}

// Throws Postgres 23505 if the donor already has a walk-in under way.
export async function insertGoing({ donorUserId, bloodBankId, windowMinutes }) {
    const { rows } = await query(
        `INSERT INTO core.walk_ins (donor_user_id, blood_bank_id, expires_at)
         VALUES ($1, $2, now() + make_interval(mins => $3))
         RETURNING id`,
        [donorUserId, bloodBankId, windowMinutes],
    );
    return rows[0].id;
}

// Going to here, only inside the window. Staff then get a new window to decide.
export async function markHere(id, windowMinutes) {
    const { rows } = await query(
        `UPDATE core.walk_ins
         SET status = 'here', arrived_at = now(), expires_at = now() + make_interval(mins => $2)
         WHERE id = $1 AND status = 'going' AND expires_at > now()
         RETURNING id`,
        [id, windowMinutes],
    );
    return rows[0]?.id ?? null;
}

export async function markCancelled(id) {
    const { rows } = await query(
        `UPDATE core.walk_ins SET status = 'cancelled', resolved_at = now()
         WHERE id = $1 AND status = 'going'
         RETURNING id`,
        [id],
    );
    return rows[0]?.id ?? null;
}

// First tap wins: inside a transaction, zero rows means someone already handled it.
export async function resolve(client, id, { outcome, resolvedBy }) {
    const { rows } = await client.query(
        `UPDATE core.walk_ins SET status = $2, resolved_by = $3, resolved_at = now()
         WHERE id = $1 AND status = 'here'
         RETURNING id`,
        [id, outcome, resolvedBy],
    );
    return rows[0]?.id ?? null;
}

export async function findDueToExpire() {
    const { rows } = await query(
        `SELECT id FROM core.walk_ins
         WHERE status IN ('going', 'here') AND expires_at <= now()
         ORDER BY expires_at
         LIMIT 100`,
    );
    return rows.map((row) => row.id);
}

// Guarded on the deadline too, so a tap that just arrived is not overwritten. Returns the status it had.
export async function markExpired(id) {
    const { rows } = await query(
        `UPDATE core.walk_ins w SET status = 'expired', resolved_at = now()
         FROM (SELECT id, status FROM core.walk_ins WHERE id = $1 FOR UPDATE) before
         WHERE w.id = before.id AND w.status IN ('going', 'here') AND w.expires_at <= now()
         RETURNING before.status AS previous_status`,
        [id],
    );
    return rows[0]?.previous_status ?? null;
}
