import bcrypt from 'bcrypt';
import { pool } from '../../config/db.js';

// Demo accounts for development and the class demo. Safe to run more than once.
// Everyone shares one password so the team can log in as any persona.
const DEMO_PASSWORD = 'password123';

export const DEMO_USERS = [
    { name: 'Dara Sok', contact: '+85510000002', platformRole: 'user' }, // staff at Calmette (core seed)
    { name: 'Red Drop Admin', contact: '+85510000003', platformRole: 'admin' },
    { name: 'Sophea Chan', contact: '+85510000004', platformRole: 'user' }, // O+ donor (core seed)
    { name: 'Vanna Kim', contact: '+85510000005', platformRole: 'user' }, // org admin at Calmette (core seed)
];

async function seed() {
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    for (const user of DEMO_USERS) {
        await pool.query(
            `INSERT INTO identity.users (name, contact, password_hash, platform_role)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (contact) DO UPDATE SET name = EXCLUDED.name, platform_role = EXCLUDED.platform_role`,
            [user.name, user.contact, passwordHash, user.platformRole],
        );
    }
    console.log(`Seeded ${DEMO_USERS.length} demo accounts (password: ${DEMO_PASSWORD}).`);
}

try {
    await seed();
} catch (err) {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
