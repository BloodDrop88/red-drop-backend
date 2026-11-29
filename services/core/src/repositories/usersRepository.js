import { query } from '../config/db.js';

// identity.users belongs to the auth service. Core only reads it, and never selects password_hash.
export async function findUserById(id) {
    const { rows } = await query(
        'SELECT id, name, contact, platform_role FROM identity.users WHERE id = $1',
        [id],
    );
    return rows[0] ?? null;
}

// False for an unknown or deleted account, whose tokens must stop working.
export async function isActive(id) {
    const { rows } = await query('SELECT deleted_at FROM identity.users WHERE id = $1', [id]);
    return Boolean(rows[0]) && !rows[0].deleted_at;
}

// For the admin's Users page. The search also matches a whole phone number typed the local way.
export async function listForAdmin({ search, phone }) {
    const { rows } = await query(
        `SELECT u.id, u.name, u.contact, u.platform_role, u.created_at, d.blood_type, o.name AS org_name
         FROM identity.users u
         LEFT JOIN core.donor_profiles d ON d.user_id = u.id
         LEFT JOIN core.org_memberships m ON m.user_id = u.id AND m.status IN ('pending', 'active')
         LEFT JOIN core.organizations o ON o.id = m.org_id
         WHERE u.deleted_at IS NULL
           AND ($1::text IS NULL OR u.name ILIKE '%' || $1 || '%' OR u.contact ILIKE '%' || $1 || '%' OR u.contact = $2)
         ORDER BY u.created_at DESC
         LIMIT 100`,
        [search || null, phone],
    );
    return rows;
}
