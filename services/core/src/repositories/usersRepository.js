import { query } from '../config/db.js';

// identity.users belongs to the auth service. Core only reads it, and never selects password_hash.
export async function findUserById(id) {
    const { rows } = await query(
        'SELECT id, name, contact, platform_role FROM identity.users WHERE id = $1',
        [id],
    );
    return rows[0] ?? null;
}
