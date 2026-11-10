import { query } from '../config/db.js';

export async function createUser({ name, contact, passwordHash }) {
    const { rows } = await query(
        'INSERT INTO identity.users (name, contact, password_hash) VALUES ($1, $2, $3) RETURNING *',
        [name, contact, passwordHash],
    );
    return rows[0];
}

export async function findUserByContact(contact) {
    const { rows } = await query('SELECT * FROM identity.users WHERE contact = $1', [contact]);
    return rows[0] ?? null;
}

export async function findUserById(id) {
    const { rows } = await query('SELECT * FROM identity.users WHERE id = $1', [id]);
    return rows[0] ?? null;
}

// A field left out keeps its current value.
export async function updateUser(id, { name, contact, passwordHash }) {
    const { rows } = await query(
        `UPDATE identity.users
         SET name = COALESCE($2, name), contact = COALESCE($3, contact), password_hash = COALESCE($4, password_hash)
         WHERE id = $1
         RETURNING *`,
        [id, name ?? null, contact ?? null, passwordHash ?? null],
    );
    return rows[0] ?? null;
}
