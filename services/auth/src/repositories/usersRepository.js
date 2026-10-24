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
