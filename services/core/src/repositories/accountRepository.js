import { query } from '../config/db.js';

// What is still under way for someone deleting their account. Each is then ended through its own service function,
// so the usual rules and messages apply (donors are told, requests go back to verified, and so on).

// Requests they posted as a person. Requests posted for an organization stay with it.
export async function openPersonalRequestIds(userId) {
    const { rows } = await query(
        `SELECT id FROM core.blood_requests
         WHERE owner_user_id = $1 AND owner_org_id IS NULL AND status IN ('pending', 'verified', 'responding')`,
        [userId],
    );
    return rows.map((row) => row.id);
}

export async function awaitingResponseIds(userId) {
    const { rows } = await query(
        `SELECT id FROM core.blood_responses WHERE donor_user_id = $1 AND status = 'awaiting'`,
        [userId],
    );
    return rows.map((row) => row.id);
}

// A walk-in at the desk (here) is left for staff to decide; only one still on the way is cancelled.
export async function goingWalkInIds(userId) {
    const { rows } = await query(`SELECT id FROM core.walk_ins WHERE donor_user_id = $1 AND status = 'going'`, [userId]);
    return rows.map((row) => row.id);
}

export async function requestDocumentKeys(userId) {
    const { rows } = await query(
        `SELECT d.storage_key FROM core.request_documents d
         JOIN core.blood_requests r ON r.id = d.request_id
         WHERE r.owner_user_id = $1`,
        [userId],
    );
    return rows.map((row) => row.storage_key);
}

// Inside one transaction: removes the person and keeps the records. Requests, responses, walk-ins and donation_log
// rows stay (hospitals need them) and now show "Deleted user".
// The identity.users and identity.user_identities changes are the one place core writes the auth service's schema
// (see CLAUDE.md); auth has already checked the password and issued the deletion ticket.
// Returns false if the account was already deleted.
export async function erase(client, userId) {
    const { rowCount } = await client.query(
        `UPDATE identity.users
         SET name = 'Deleted user', contact = 'deleted:' || id, password_hash = NULL, deleted_at = now()
         WHERE id = $1 AND deleted_at IS NULL`,
        [userId],
    );
    if (rowCount === 0) return false;

    await client.query('DELETE FROM identity.user_identities WHERE user_id = $1', [userId]);
    await client.query(
        `DELETE FROM core.request_documents d USING core.blood_requests r
         WHERE r.id = d.request_id AND r.owner_user_id = $1`,
        [userId],
    );
    await client.query('DELETE FROM core.donor_profiles WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM core.telegram_links WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM core.telegram_link_tokens WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM core.inbox WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM core.notifications WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM core.alert_log WHERE donor_user_id = $1', [userId]);
    // Membership rows stay as history ("Deleted user, left"), without the phone and staff ID given when joining.
    await client.query('UPDATE core.org_memberships SET phone = NULL, staff_id = NULL WHERE user_id = $1', [userId]);
    return true;
}
