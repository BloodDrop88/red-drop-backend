require('dotenv').config();
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const SEED_PASSWORD = 'Password123!';

async function upsertUser(client, { email, fullName, role = 'user', gender, dob }, passwordHash) {
  const { rows } = await client.query(
    `insert into users (email, password_hash, full_name, role, gender, date_of_birth)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (email) do update set full_name = excluded.full_name
     returning id`,
    [email, passwordHash, fullName, role, gender || null, dob || null],
  );
  return rows[0].id;
}

async function getOrCreateOrganization(client, org) {
  const existing = await client.query('select id from organizations where name = $1', [org.name]);
  if (existing.rows.length > 0) return existing.rows[0].id;

  const { rows } = await client.query(
    `insert into organizations (name, type, address_text, latitude, longitude, phone, is_verified)
     values ($1, $2, $3, $4, $5, $6, true)
     returning id`,
    [org.name, org.type, org.address, org.lat, org.lng, org.phone],
  );
  return rows[0].id;
}

async function seed() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10);

  const adminId = await upsertUser(
    client,
    { email: 'admin@reddrop.dev', fullName: 'Red Drop Admin', role: 'admin' },
    passwordHash,
  );

  const staffId = await upsertUser(
    client,
    { email: 'staff@calmette.dev', fullName: 'Calmette Hospital Staff' },
    passwordHash,
  );

  const donor1Id = await upsertUser(
    client,
    { email: 'donor1@reddrop.dev', fullName: 'Sok Dara', gender: 'male', dob: '1998-04-12' },
    passwordHash,
  );

  const donor2Id = await upsertUser(
    client,
    { email: 'donor2@reddrop.dev', fullName: 'Chan Sopheak', gender: 'female', dob: '2000-09-01' },
    passwordHash,
  );

  const hospitalId = await getOrCreateOrganization(client, {
    name: 'Calmette Hospital',
    type: 'hospital',
    address: 'Phnom Penh, Cambodia',
    lat: 11.5721,
    lng: 104.9174,
    phone: '023 426 948',
  });

  await client.query(
    `insert into organization_memberships (organization_id, user_id, role)
     values ($1, $2, 'org_admin')
     on conflict (organization_id, user_id) do nothing`,
    [hospitalId, staffId],
  );

  await client.query(
    `insert into donor_profiles (user_id, blood_group, weight_kg, hemoglobin_level, is_available, latitude, longitude, address_text)
     values ($1, 'O+', 68.5, 14.2, true, 11.5564, 104.9282, 'Phnom Penh, Cambodia')
     on conflict (user_id) do nothing`,
    [donor1Id],
  );

  await client.query(
    `insert into donor_profiles (user_id, blood_group, weight_kg, hemoglobin_level, is_available, latitude, longitude, address_text)
     values ($1, 'A-', 58.0, 13.1, true, 11.5680, 104.9210, 'Phnom Penh, Cambodia')
     on conflict (user_id) do nothing`,
    [donor2Id],
  );

  const existingRequest = await client.query(
    'select id from blood_requests where organization_id = $1 limit 1',
    [hospitalId],
  );
  if (existingRequest.rows.length === 0) {
    await client.query(
      `insert into blood_requests (organization_id, created_by_user_id, blood_group_needed, units_needed, urgency, status, patient_info, latitude, longitude)
       values ($1, $2, 'O+', 2, 'urgent', 'open', 'Seed data — sample request', 11.5721, 104.9174)`,
      [hospitalId, staffId],
    );
  }

  await client.end();

  console.log('Seed complete. Dev login password for all seeded users:', SEED_PASSWORD);
  console.log('  admin:  admin@reddrop.dev');
  console.log('  staff:  staff@calmette.dev (org_admin at Calmette Hospital)');
  console.log('  donor1: donor1@reddrop.dev (O+)');
  console.log('  donor2: donor2@reddrop.dev (A-)');
  console.log('IDs:', { adminId, staffId, donor1Id, donor2Id, hospitalId });
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
