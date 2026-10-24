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
