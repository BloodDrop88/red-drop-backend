import { pool, withTransaction } from '../../config/db.js';

// The QA hospital, its blood bank, its staff and the spare donors, for testers (red-drop-docs, website test guide).
// Kept apart from the demo seed so a QA round never changes Calmette or the demo accounts.
// Run after the auth QA seed (`npm run seed:qa` at the repo root does both). Safe to run again, and running it again
// starts a fresh QA round: staff get their roles back, spare donors can donate again, walk-ins under way end.
const HOSPITAL = {
    name: 'Red Drop QA Hospital',
    type: 'hospital',
    address: 'Street 47, Daun Penh, Phnom Penh',
    phone: '+85523000201',
    // Near Wat Phnom, central Phnom Penh, so testers anywhere in the city are within the 10 km alert radius.
    lat: 11.5763,
    lng: 104.9231,
};

const BLOOD_BANK = {
    name: 'Red Drop QA Hospital Blood Bank',
    address: HOSPITAL.address,
    lat: HOSPITAL.lat,
    lng: HOSPITAL.lng,
    // Open every day 06:00 to 22:00 (Cambodia time), so testers rarely see it closed.
    hours: Array(7).fill(['06:00', '22:00']),
};

const STAFF = [
    { contact: '+85510000201', role: 'staff', title: 'Nurse', phone: '+85510000201' },
    { contact: '+85510000202', role: 'staff', title: 'Lab technician', phone: '+85510000202' },
    { contact: '+85510000203', role: 'org_admin', title: 'Blood bank manager', phone: '+85510000203' },
];

// About 1 to 2 km from the QA hospital.
const DONORS = [
    { contact: '+85510000211', bloodType: 'O+', lat: 11.5679, lng: 104.9244, locationLabel: 'Daun Penh, Phnom Penh' },
    { contact: '+85510000212', bloodType: 'A+', lat: 11.5855, lng: 104.9152, locationLabel: 'Russey Keo, Phnom Penh' },
    { contact: '+85510000213', bloodType: 'B+', lat: 11.5664, lng: 104.9112, locationLabel: 'Prampir Makara, Phnom Penh' },
    { contact: '+85510000214', bloodType: 'O-', lat: 11.5722, lng: 104.9338, locationLabel: 'Chroy Changvar, Phnom Penh' },
];

const QA_CONTACTS = [...STAFF.map((s) => s.contact), ...DONORS.map((d) => d.contact)];

async function seed() {
    const { rows: users } = await pool.query('SELECT id, contact FROM identity.users WHERE contact = ANY($1)', [QA_CONTACTS]);
    if (users.length !== QA_CONTACTS.length) {
        throw new Error('Some QA accounts are missing: run the auth QA seed first (npm run seed:qa at the repo root).');
    }
    const userId = Object.fromEntries(users.map((u) => [u.contact, u.id]));

    await withTransaction(async (client) => {
        const { rows } = await client.query(
            `INSERT INTO core.organizations (name, type, address, phone, lat, lng, status)
             VALUES ($1, $2, $3, $4, $5, $6, 'verified')
             ON CONFLICT ((lower(name))) WHERE status <> 'declined' DO UPDATE SET
                 type = EXCLUDED.type, address = EXCLUDED.address, phone = EXCLUDED.phone,
                 lat = EXCLUDED.lat, lng = EXCLUDED.lng, status = 'verified'
             RETURNING id`,
            [HOSPITAL.name, HOSPITAL.type, HOSPITAL.address, HOSPITAL.phone, HOSPITAL.lat, HOSPITAL.lng],
        );
        const orgId = rows[0].id;

        await client.query(
            `INSERT INTO core.blood_banks (org_id, name, address, lat, lng, hours)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT ((lower(name))) DO UPDATE SET
                 org_id = EXCLUDED.org_id, address = EXCLUDED.address, lat = EXCLUDED.lat, lng = EXCLUDED.lng, hours = EXCLUDED.hours`,
            [orgId, BLOOD_BANK.name, BLOOD_BANK.address, BLOOD_BANK.lat, BLOOD_BANK.lng, JSON.stringify(BLOOD_BANK.hours)],
        );

        // A QA staff member who joined or registered somewhere else during a round leaves it, because a user has
        // at most one pending or active membership. Then each gets their QA role back.
        const staffIds = STAFF.map((s) => userId[s.contact]);
        await client.query(
            `UPDATE core.org_memberships SET status = 'left', decided_at = now()
             WHERE user_id = ANY($1) AND org_id <> $2 AND status IN ('pending', 'active')`,
            [staffIds, orgId],
        );
        for (const s of STAFF) {
            await client.query(
                `INSERT INTO core.org_memberships (org_id, user_id, role, title, phone, status, decided_at)
                 VALUES ($1, $2, $3, $4, $5, 'active', now())
                 ON CONFLICT (org_id, user_id) DO UPDATE SET
                     role = EXCLUDED.role, title = EXCLUDED.title, phone = EXCLUDED.phone, status = 'active',
                     decided_at = COALESCE(core.org_memberships.decided_at, now())`,
                [orgId, userId[s.contact], s.role, s.title, s.phone],
            );
        }

        // Spare donors: available, never donated, so each can be used again in a new round.
        for (const d of DONORS) {
            await client.query(
                `INSERT INTO core.donor_profiles (user_id, blood_type, lat, lng, location_label, available)
                 VALUES ($1, $2, $3, $4, $5, true)
                 ON CONFLICT (user_id) DO UPDATE SET
                     blood_type = EXCLUDED.blood_type, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
                     location_label = EXCLUDED.location_label, available = true,
                     last_donation_date = NULL, donations_count = 0, updated_at = now()`,
                [userId[d.contact], d.bloodType, d.lat, d.lng, d.locationLabel],
            );
        }

        // Walk-ins still under way for QA accounts would block a new one.
        await client.query(
            `UPDATE core.walk_ins SET status = 'expired', resolved_at = now()
             WHERE donor_user_id = ANY($1) AND status IN ('going', 'here')`,
            [users.map((u) => u.id)],
        );
    });

    console.log(
        `Seeded ${HOSPITAL.name}, its blood bank, ${STAFF.length} staff and ${DONORS.length} spare donors (reset for a new round).`,
    );
}

try {
    await seed();
} catch (err) {
    console.error('QA seed failed:', err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
