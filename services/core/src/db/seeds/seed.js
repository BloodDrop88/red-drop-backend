import { pool } from '../../config/db.js';

// Demo organizations, staff and a donor. Run after the auth seed (it creates the accounts). Safe to run more than once.
// Coordinates and addresses are approximate, for distance demos only.
const ORGANIZATIONS = [
    { name: 'Calmette Hospital', type: 'hospital', address: '3 Monivong Blvd, Phnom Penh', phone: '+855 23 426 948', lat: 11.5806, lng: 104.918 },
    { name: 'Khmer-Soviet Friendship Hospital', type: 'hospital', address: 'Yothapol Khemarak Phoumin Blvd, Phnom Penh', phone: null, lat: 11.5392, lng: 104.9047 },
    { name: 'Preah Kossamak Hospital', type: 'hospital', address: 'Russian Federation Blvd, Phnom Penh', phone: null, lat: 11.5612, lng: 104.8936 },
    { name: 'Royal Phnom Penh Hospital', type: 'hospital', address: 'Russian Federation Blvd, Phnom Penh', phone: null, lat: 11.5571, lng: 104.8813 },
    { name: 'National Blood Transfusion Center', type: 'blood_bank', address: 'Street 134, Phnom Penh', phone: null, lat: 11.5689, lng: 104.9155 },
];

// Sunday to Saturday, Cambodia time. Approximate, for demos only.
const every = (open, close) => Array(7).fill([open, close]);
const weekdays = (open, close) => [null, ...Array(5).fill([open, close]), null];

// `org` makes a bank a partner once that organization has active staff. Calmette's staff are seeded.
const BLOOD_BANKS = [
    { name: 'Calmette Hospital Blood Bank', org: 'Calmette Hospital', address: '3 Monivong Blvd, Phnom Penh', lat: 11.5806, lng: 104.918, hours: every('07:00', '17:00') },
    { name: 'Khmer-Soviet Friendship Hospital Blood Bank', org: 'Khmer-Soviet Friendship Hospital', address: 'Yothapol Khemarak Phoumin Blvd, Phnom Penh', lat: 11.5392, lng: 104.9047, hours: weekdays('07:30', '20:00') },
    { name: 'National Blood Transfusion Center', org: 'National Blood Transfusion Center', address: 'Street 134, Phnom Penh', lat: 11.5689, lng: 104.9155, hours: weekdays('07:00', '17:00') },
    { name: 'Preah Kossamak Hospital Blood Bank', org: null, address: 'Russian Federation Blvd, Phnom Penh', lat: 11.5612, lng: 104.8936, hours: weekdays('07:00', '16:30') },
];

const MEMBERSHIPS = [
    { contact: '+85510000002', org: 'Calmette Hospital', role: 'staff', title: 'Nurse' },
    { contact: '+85510000005', org: 'Calmette Hospital', role: 'org_admin', title: 'Blood bank manager' },
];

const DONORS = [
    // Daun Penh, about 1.5 km from Calmette.
    { contact: '+85510000004', bloodType: 'O+', lat: 11.5679, lng: 104.9244, locationLabel: 'Daun Penh, Phnom Penh' },
];

async function seed() {
    for (const org of ORGANIZATIONS) {
        await pool.query(
            `INSERT INTO core.organizations (name, type, address, phone, lat, lng, status)
             VALUES ($1, $2, $3, $4, $5, $6, 'verified')
             ON CONFLICT ((lower(name))) WHERE status <> 'declined' DO UPDATE SET
                 type = EXCLUDED.type, address = EXCLUDED.address, phone = EXCLUDED.phone,
                 lat = EXCLUDED.lat, lng = EXCLUDED.lng, status = 'verified'`,
            [org.name, org.type, org.address, org.phone, org.lat, org.lng],
        );
    }

    for (const bank of BLOOD_BANKS) {
        await pool.query(
            `INSERT INTO core.blood_banks (org_id, name, address, lat, lng, hours)
             VALUES ((SELECT id FROM core.organizations WHERE lower(name) = lower($1) AND status = 'verified'), $2, $3, $4, $5, $6)
             ON CONFLICT ((lower(name))) DO UPDATE SET
                 org_id = EXCLUDED.org_id, address = EXCLUDED.address, lat = EXCLUDED.lat, lng = EXCLUDED.lng, hours = EXCLUDED.hours`,
            [bank.org, bank.name, bank.address, bank.lat, bank.lng, JSON.stringify(bank.hours)],
        );
    }

    for (const m of MEMBERSHIPS) {
        const { rowCount } = await pool.query(
            `INSERT INTO core.org_memberships (org_id, user_id, role, title, status, decided_at)
             SELECT o.id, u.id, $3, $4, 'active', now()
             FROM core.organizations o, identity.users u
             WHERE lower(o.name) = lower($2) AND u.contact = $1
             ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role, title = EXCLUDED.title, status = 'active'`,
            [m.contact, m.org, m.role, m.title],
        );
        if (rowCount === 0) console.warn(`Skipped membership for ${m.contact}: run the auth seed first.`);
    }

    for (const d of DONORS) {
        const { rowCount } = await pool.query(
            `INSERT INTO core.donor_profiles (user_id, blood_type, lat, lng, location_label, available)
             SELECT id, $2, $3, $4, $5, true FROM identity.users WHERE contact = $1
             ON CONFLICT (user_id) DO UPDATE SET
                 blood_type = EXCLUDED.blood_type, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
                 location_label = EXCLUDED.location_label, available = true`,
            [d.contact, d.bloodType, d.lat, d.lng, d.locationLabel],
        );
        if (rowCount === 0) console.warn(`Skipped donor profile for ${d.contact}: run the auth seed first.`);
    }

    console.log(`Seeded ${ORGANIZATIONS.length} organizations, ${BLOOD_BANKS.length} blood banks, ${MEMBERSHIPS.length} memberships, ${DONORS.length} donor.`);
}

try {
    await seed();
} catch (err) {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
