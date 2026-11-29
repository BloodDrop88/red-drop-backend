import { query } from '../config/db.js';

// The user's pending or active membership (at most one, enforced by a unique index), with the organization's name.
export async function findCurrentMembership(userId) {
    const { rows } = await query(
        `SELECT m.*, o.name AS org_name
         FROM core.org_memberships m
         JOIN core.organizations o ON o.id = m.org_id
         WHERE m.user_id = $1 AND m.status IN ('pending', 'active')`,
        [userId],
    );
    return rows[0] ?? null;
}

export async function findById(id, client = { query }) {
    const { rows } = await client.query('SELECT * FROM core.org_memberships WHERE id = $1', [id]);
    return rows[0] ?? null;
}

// A new pending membership. Someone declined or gone from this organization before asks again on the same row,
// because (org_id, user_id) is unique. The partial unique index still refuses a second pending or active one.
export async function insertPending(client, { orgId, userId, role, title, staffId, phone }) {
    const { rows } = await client.query(
        `INSERT INTO core.org_memberships (org_id, user_id, role, title, staff_id, phone)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (org_id, user_id) DO UPDATE SET
             role = EXCLUDED.role, title = EXCLUDED.title, staff_id = EXCLUDED.staff_id, phone = EXCLUDED.phone,
             status = 'pending', decided_by = NULL, decided_at = NULL, created_at = now()
         WHERE core.org_memberships.status IN ('declined', 'left')
         RETURNING *`,
        [orgId, userId, role, title, staffId, phone],
    );
    return rows[0] ?? null;
}

// Pending to active or declined. Null when someone already handled it (first tap wins).
// `role` (org_admin) is set only when a platform admin approves someone into an organization that has no admin.
export async function decide(id, { status, decidedBy, role = null }) {
    const { rows } = await query(
        `UPDATE core.org_memberships
         SET status = $2, decided_by = $3, decided_at = now(), role = COALESCE($4, role)
         WHERE id = $1 AND status = 'pending'
         RETURNING *`,
        [id, status, decidedBy, role],
    );
    return rows[0] ?? null;
}

// Join requests to verified organizations that have no active admin, so only a platform admin can review them.
export async function listPendingWithoutAdmin() {
    const { rows } = await query(
        `SELECT m.*, u.name AS user_name, o.name AS org_name
         FROM core.org_memberships m
         JOIN identity.users u ON u.id = m.user_id
         JOIN core.organizations o ON o.id = m.org_id
         WHERE m.status = 'pending' AND m.role = 'staff' AND o.status = 'verified'
           AND NOT EXISTS (
               SELECT 1 FROM core.org_memberships a WHERE a.org_id = m.org_id AND a.role = 'org_admin' AND a.status = 'active'
           )
         ORDER BY m.created_at`,
    );
    return rows;
}

// The applicant's membership follows the platform admin's decision on their registration.
export async function decideApplicant(client, orgId, { status, decidedBy }) {
    const { rows } = await client.query(
        `UPDATE core.org_memberships
         SET status = $2, decided_by = $3, decided_at = now()
         WHERE org_id = $1 AND role = 'org_admin' AND status = 'pending'
         RETURNING *`,
        [orgId, status, decidedBy],
    );
    return rows[0] ?? null;
}

export async function markLeft(client, id) {
    const { rows } = await client.query(
        `UPDATE core.org_memberships SET status = 'left', decided_at = now()
         WHERE id = $1 AND status IN ('pending', 'active')
         RETURNING *`,
        [id],
    );
    return rows[0] ?? null;
}

export async function countActiveAdmins(client, orgId) {
    const { rows } = await client.query(
        "SELECT count(*)::int AS count FROM core.org_memberships WHERE org_id = $1 AND role = 'org_admin' AND status = 'active'",
        [orgId],
    );
    return rows[0].count;
}

export async function listPending(orgId) {
    const { rows } = await query(
        `SELECT m.*, u.name AS user_name
         FROM core.org_memberships m
         JOIN identity.users u ON u.id = m.user_id
         WHERE m.org_id = $1 AND m.status = 'pending'
         ORDER BY m.created_at`,
        [orgId],
    );
    return rows;
}

// Org admins first, then by name.
export async function listActive(orgId) {
    const { rows } = await query(
        `SELECT m.*, u.name AS user_name
         FROM core.org_memberships m
         JOIN identity.users u ON u.id = m.user_id
         WHERE m.org_id = $1 AND m.status = 'active'
         ORDER BY m.role, u.name`,
        [orgId],
    );
    return rows;
}

export async function findActiveMemberIds(orgId) {
    const { rows } = await query("SELECT user_id FROM core.org_memberships WHERE org_id = $1 AND status = 'active'", [orgId]);
    return rows.map((row) => row.user_id);
}

export async function findActiveAdminIds(orgId) {
    const { rows } = await query(
        "SELECT user_id FROM core.org_memberships WHERE org_id = $1 AND role = 'org_admin' AND status = 'active'",
        [orgId],
    );
    return rows.map((row) => row.user_id);
}

// The user's latest declined membership within `days`, with the organization's reason if it was a registration.
export async function findRecentlyDeclined(userId, days) {
    const { rows } = await query(
        `SELECT o.name AS org_name, o.decline_reason, m.role, m.decided_at
         FROM core.org_memberships m
         JOIN core.organizations o ON o.id = m.org_id
         WHERE m.user_id = $1 AND m.status = 'declined' AND m.decided_at > now() - make_interval(days => $2)
         ORDER BY m.decided_at DESC
         LIMIT 1`,
        [userId, days],
    );
    return rows[0] ?? null;
}

// Makes an active member an org_admin or staff. Null when the membership is not active any more.
export async function setRole(client, id, role) {
    const { rows } = await client.query(
        `UPDATE core.org_memberships SET role = $2
         WHERE id = $1 AND status = 'active'
         RETURNING *`,
        [id, role],
    );
    return rows[0] ?? null;
}
