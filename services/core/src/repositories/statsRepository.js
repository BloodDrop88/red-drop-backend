import { query } from '../config/db.js';

const TODAY = "(now() AT TIME ZONE 'Asia/Phnom_Penh')::date";

// The counts on the admin dashboard. "Today" is the calendar day in Cambodia.
export async function counts() {
    const { rows } = await query(
        `SELECT
            (SELECT count(*)::int FROM core.blood_requests WHERE status = 'pending') AS requests_to_review,
            (SELECT count(*)::int FROM core.blood_requests WHERE stale AND status IN ('verified', 'responding')) AS need_confirmation,
            (SELECT count(*)::int FROM core.organizations WHERE status = 'pending') AS organizations_to_verify,
            (SELECT count(*)::int FROM core.alert_log WHERE (sent_at AT TIME ZONE 'Asia/Phnom_Penh')::date = ${TODAY}) AS donors_alerted_today`,
    );
    return rows[0];
}

// Requests posted on each of the last seven days, oldest first, including days with none.
export async function requestsPerDay() {
    const { rows } = await query(
        `SELECT day::date AS date, count(r.id)::int AS requests
         FROM generate_series(${TODAY} - 6, ${TODAY}, interval '1 day') AS day
         LEFT JOIN core.blood_requests r ON (r.created_at AT TIME ZONE 'Asia/Phnom_Penh')::date = day::date
         GROUP BY day
         ORDER BY day`,
    );
    return rows;
}
