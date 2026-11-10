import { query } from '../config/db.js';

// Finds every donor who should hear about this request and alerts each one, in one statement: a request_alert in
// their website notification list, and on Telegram too when they have an active link.
// A donor qualifies when they are available, past cooling-off, blood compatible, within the radius of the hospital,
// did not post the request, and were not already alerted for it. Returns the ids of the donors alerted.
export async function alertMatchingDonors(requestId, { donorTypes, radiusKm, lastDonationOnOrBefore }) {
    const { rows } = await query(
        `WITH request AS (
             SELECT r.id, r.owner_user_id, r.blood_type, r.urgency, r.units_needed,
                    h.name AS hospital, h.lat, h.lng
             FROM core.blood_requests r
             JOIN core.organizations h ON h.id = r.hospital_org_id
             WHERE r.id = $1 AND r.status IN ('verified', 'responding')
         ),
         matched AS (
             SELECT d.user_id, t.chat_id,
                    round(core.distance_km(d.lat, d.lng, request.lat, request.lng)::numeric, 1) AS distance_km
             FROM request
             JOIN core.donor_profiles d ON d.blood_type = ANY($2) AND d.available AND d.lat IS NOT NULL
             LEFT JOIN core.telegram_links t ON t.user_id = d.user_id AND t.active
             WHERE d.user_id <> request.owner_user_id
               AND (d.last_donation_date IS NULL OR d.last_donation_date <= $4::date)
               AND core.distance_km(d.lat, d.lng, request.lat, request.lng) <= $3
         ),
         logged AS (
             INSERT INTO core.alert_log (request_id, donor_user_id)
             SELECT $1, user_id FROM matched
             ON CONFLICT DO NOTHING
             RETURNING donor_user_id
         ),
         alerts AS (
             SELECT m.user_id, m.chat_id,
                    jsonb_build_object(
                        'requestId', request.id, 'bloodType', request.blood_type, 'urgency', request.urgency,
                        'units', request.units_needed, 'hospital', request.hospital, 'distanceKm', m.distance_km
                    ) AS params
             FROM logged
             JOIN matched m ON m.user_id = logged.donor_user_id
             CROSS JOIN request
         ),
         inboxed AS (
             INSERT INTO core.inbox (user_id, template, params)
             SELECT user_id, 'request_alert', params FROM alerts
             RETURNING user_id
         ),
         queued AS (
             INSERT INTO core.notifications (user_id, chat_id, template, params)
             SELECT user_id, chat_id, 'request_alert', params FROM alerts WHERE chat_id IS NOT NULL
             RETURNING user_id
         )
         SELECT user_id FROM inboxed`,
        [requestId, donorTypes, radiusKm, lastDonationOnOrBefore],
    );
    return rows.map((row) => row.user_id);
}
