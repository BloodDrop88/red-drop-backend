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

// One donor who just became reachable (saved a location, turned available on, connected Telegram): alerts them about
// every request that is open now and matches them, which the alert at verification time missed. Requests they were
// already alerted about on the website only (no Telegram link then) are sent on Telegram now. Nothing is sent twice:
// alert_log for new alerts, and an existing request_alert notification for Telegram.
// Returns { newAlerts, telegramQueued }.
export async function alertDonorForOpenRequests(userId, { recipientTypes, radiusKm, lastDonationOnOrBefore }) {
    const { rows } = await query(
        `WITH donor AS (
             SELECT d.user_id, d.lat, d.lng, t.chat_id
             FROM core.donor_profiles d
             LEFT JOIN core.telegram_links t ON t.user_id = d.user_id AND t.active
             WHERE d.user_id = $1 AND d.available AND d.lat IS NOT NULL
               AND (d.last_donation_date IS NULL OR d.last_donation_date <= $4::date)
         ),
         open AS (
             SELECT r.id, jsonb_build_object(
                        'requestId', r.id, 'bloodType', r.blood_type, 'urgency', r.urgency, 'units', r.units_needed,
                        'hospital', h.name,
                        'distanceKm', round(core.distance_km(donor.lat, donor.lng, h.lat, h.lng)::numeric, 1)
                    ) AS params,
                    EXISTS (SELECT 1 FROM core.alert_log a WHERE a.request_id = r.id AND a.donor_user_id = donor.user_id) AS alerted,
                    EXISTS (SELECT 1 FROM core.notifications n
                            WHERE n.user_id = donor.user_id AND n.template = 'request_alert'
                              AND n.params->>'requestId' = r.id::text) AS on_telegram
             FROM donor
             JOIN core.blood_requests r
               ON r.status IN ('verified', 'responding') AND r.expires_at > now()
              AND r.blood_type = ANY($2) AND r.owner_user_id <> donor.user_id
             JOIN core.organizations h ON h.id = r.hospital_org_id
             WHERE core.distance_km(donor.lat, donor.lng, h.lat, h.lng) <= $3
               AND NOT EXISTS (SELECT 1 FROM core.blood_responses s
                               WHERE s.request_id = r.id AND s.donor_user_id = donor.user_id
                                 AND s.status IN ('awaiting', 'confirmed'))
         ),
         logged AS (
             INSERT INTO core.alert_log (request_id, donor_user_id)
             SELECT id, $1 FROM open WHERE NOT alerted
             ON CONFLICT DO NOTHING
             RETURNING request_id
         ),
         inboxed AS (
             INSERT INTO core.inbox (user_id, template, params)
             SELECT $1, 'request_alert', open.params FROM open JOIN logged ON logged.request_id = open.id
             RETURNING 1
         ),
         queued AS (
             INSERT INTO core.notifications (user_id, chat_id, template, params)
             SELECT $1, donor.chat_id, 'request_alert', open.params
             FROM open CROSS JOIN donor
             WHERE donor.chat_id IS NOT NULL AND NOT open.on_telegram
               AND (open.alerted OR open.id IN (SELECT request_id FROM logged))
             RETURNING 1
         )
         SELECT (SELECT count(*)::int FROM inboxed) AS new_alerts, (SELECT count(*)::int FROM queued) AS telegram_queued`,
        [userId, recipientTypes, radiusKm, lastDonationOnOrBefore],
    );
    return { newAlerts: rows[0].new_alerts, telegramQueued: rows[0].telegram_queued };
}
