import { query } from '../config/db.js';

const FILTERS = {
    donated: "l.outcome = 'donated'",
    notcounted: "l.outcome <> 'donated'",
    walkin: "l.kind = 'walkin'",
    request: "l.kind = 'request'",
};

export const DONATION_FILTERS = ['all', ...Object.keys(FILTERS)];

// Newest first. Each row says who, where it came from (a bank or a request) and who decided.
export async function listForOrganization(orgId, filter) {
    const { rows } = await query(
        `SELECT l.*, donor.name AS donor_name, d.blood_type AS donor_blood_type, handler.name AS handled_by_name,
                s.request_id, b.name AS bank_name
         FROM core.donation_log l
         JOIN identity.users donor ON donor.id = l.donor_user_id
         LEFT JOIN core.donor_profiles d ON d.user_id = l.donor_user_id
         LEFT JOIN identity.users handler ON handler.id = l.handled_by
         LEFT JOIN core.blood_responses s ON l.kind = 'request' AND s.id = l.source_id
         LEFT JOIN core.walk_ins w ON l.kind = 'walkin' AND w.id = l.source_id
         LEFT JOIN core.blood_banks b ON b.id = w.blood_bank_id
         WHERE l.org_id = $1 ${FILTERS[filter] ? `AND ${FILTERS[filter]}` : ''}
         ORDER BY l.handled_at DESC
         LIMIT 200`,
        [orgId],
    );
    return rows;
}

export async function summaryForOrganization(orgId) {
    const { rows } = await query(
        `SELECT count(*) FILTER (WHERE outcome = 'donated')::int AS donated,
                count(*) FILTER (WHERE kind = 'walkin')::int AS walk_ins,
                count(*) FILTER (WHERE outcome <> 'donated')::int AS not_counted
         FROM core.donation_log WHERE org_id = $1`,
        [orgId],
    );
    return rows[0];
}
