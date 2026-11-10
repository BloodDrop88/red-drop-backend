import bcrypt from 'bcrypt';
import { pool } from '../../config/db.js';

// QA accounts for testers, separate from the demo accounts (seed.js) so a QA round never changes the demo.
// Run with `npm run seed:qa` at the repo root, then the core QA seed gives them their hospital and donor profiles.
// Safe to run again: it resets every QA account's name, role and password, which is how a QA round starts fresh.
export const QA_PASSWORD = 'redqa2026';

export const QA_USERS = [
    { name: 'Bopha Lim', contact: '+85510000201', platformRole: 'user' }, // nurse at Red Drop QA Hospital
    { name: 'Rithy Chea', contact: '+85510000202', platformRole: 'user' }, // lab technician there
    { name: 'Chenda Ouk', contact: '+85510000203', platformRole: 'user' }, // org admin there
    { name: 'QA Admin', contact: '+85510000204', platformRole: 'admin' },
    // Spare donors with ready-made donor profiles (core QA seed), for when testers' own donors are in cooling-off.
    { name: 'Kanha Sok', contact: '+85510000211', platformRole: 'user' },
    { name: 'Pisey Noun', contact: '+85510000212', platformRole: 'user' },
    { name: 'Vibol Keo', contact: '+85510000213', platformRole: 'user' },
    { name: 'Sreyleak Mao', contact: '+85510000214', platformRole: 'user' },
];

async function seed() {
    const passwordHash = await bcrypt.hash(QA_PASSWORD, 10);
    for (const user of QA_USERS) {
        await pool.query(
            `INSERT INTO identity.users (name, contact, password_hash, platform_role)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (contact) DO UPDATE SET
                 name = EXCLUDED.name, platform_role = EXCLUDED.platform_role, password_hash = EXCLUDED.password_hash`,
            [user.name, user.contact, passwordHash, user.platformRole],
        );
    }
    console.log(`Seeded ${QA_USERS.length} QA accounts (password: ${QA_PASSWORD}).`);
}

try {
    await seed();
} catch (err) {
    console.error('QA seed failed:', err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
