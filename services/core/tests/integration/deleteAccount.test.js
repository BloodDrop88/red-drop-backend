import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('deleting an account', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
    let pool;
    let server;
    let base;

    before(async () => {
        Object.assign(process.env, {
            DATABASE_URL: TEST_DATABASE_URL,
            JWT_SECRET,
            FRONTEND_URL: 'http://localhost:5173',
            BOT_SHARED_SECRET: 'test',
            CLOUDINARY_URL: '',
            JOBS_ENABLED: 'false',
        });
        ({ pool } = await import('../../src/config/db.js'));
        const { app } = await import('../../src/app.js');
        await new Promise((resolve) => {
            server = app.listen(0, resolve);
        });
        base = `http://127.0.0.1:${server.address().port}/api/v1`;
    });

    after(async () => {
        await new Promise((resolve) => server.close(resolve));
        await pool.end();
    });

    // The same ticket the auth service issues after checking the password.
    const deletionKey = createHmac('sha256', JWT_SECRET).update('red-drop account deletion').digest();
    function ticketFor(userId, options = { expiresIn: 300 }) {
        return jwt.sign({ sub: userId }, deletionKey, { audience: 'account-deletion', ...options });
    }

    async function createUser(name, role = 'user') {
        const id = randomUUID();
        await pool.query(
            `INSERT INTO identity.users (id, name, contact, password_hash, platform_role) VALUES ($1, $2, $3, 'x', $4)`,
            [id, name, `${id}@test.example`, role],
        );
        return { id, name, token: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256' }) };
    }

    async function call(user, method, path, body) {
        const res = await fetch(`${base}${path}`, {
            method,
            headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: res.status === 204 ? null : await res.json() };
    }

    const deleteMe = (user, ticket) => call(user, 'DELETE', '/me', { ticket });

    async function hospitalWithBank() {
        const { rows } = await pool.query(
            `INSERT INTO core.organizations (name, type, address, lat, lng, status)
             VALUES ($1, 'hospital', '1 Test Street', 11.58, 104.92, 'verified') RETURNING id`,
            [`Hospital ${randomUUID()}`],
        );
        const orgId = rows[0].id;
        const bank = await pool.query(
            `INSERT INTO core.blood_banks (org_id, name, address, lat, lng) VALUES ($1, $2, '1 Test Street', 11.58, 104.92) RETURNING id`,
            [orgId, `Bank ${randomUUID()}`],
        );
        return { orgId, bankId: bank.rows[0].id };
    }

    async function addMember(orgId, user, role = 'staff') {
        await pool.query(
            `INSERT INTO core.org_memberships (org_id, user_id, role, title, phone, staff_id, status, decided_at)
             VALUES ($1, $2, $3, 'Nurse', '+85512345678', 'ST-1', 'active', now())`,
            [orgId, user.id, role],
        );
    }

    const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
    const count = async (sql, params) => (await pool.query(sql, params)).rowCount;

    test('a ticket is required, and must be this user\'s and recent', async () => {
        const user = await createUser('Ticket Person');
        const other = await createUser('Someone Else');
        assert.equal((await call(user, 'DELETE', '/me', {})).status, 400);
        const forged = await deleteMe(user, 'not-a-ticket');
        assert.equal(forged.status, 401);
        assert.equal(forged.body.error.code, 'DELETION_TICKET_INVALID');
        assert.equal((await deleteMe(user, ticketFor(other.id))).status, 401);
        assert.equal((await deleteMe(user, jwt.sign({ sub: user.id }, JWT_SECRET, { audience: 'account-deletion' }))).status, 401);
        const expired = await deleteMe(user, ticketFor(user.id, { expiresIn: -10 }));
        assert.equal(expired.status, 410);
        assert.equal(expired.body.error.code, 'DELETION_EXPIRED');
        assert.equal((await call(user, 'GET', '/me')).status, 200);
    });

    test('a platform admin cannot delete their account here', async () => {
        const admin = await createUser('Admin Person', 'admin');
        const res = await deleteMe(admin, ticketFor(admin.id));
        assert.equal(res.status, 403);
        assert.equal(res.body.error.code, 'ADMIN_ACCOUNT');
    });

    test('the only admin of an organization is refused, and nothing changes', async () => {
        const { orgId } = await hospitalWithBank();
        const admin = await createUser('Only Admin');
        await addMember(orgId, admin, 'org_admin');
        assert.equal((await call(admin, 'PUT', '/me/donor-profile', { bloodType: 'A+' })).status, 200);

        const res = await deleteMe(admin, ticketFor(admin.id));
        assert.equal(res.status, 409);
        assert.equal(res.body.error.code, 'LAST_ORG_ADMIN');
        assert.equal(await count('SELECT 1 FROM core.donor_profiles WHERE user_id = $1', [admin.id]), 1);
        assert.equal((await one('SELECT status FROM core.org_memberships WHERE user_id = $1', [admin.id])).status, 'active');
        assert.equal((await call(admin, 'GET', '/me')).status, 200);
    });

    test('everything under way is ended, the person is removed, and the records stay', async () => {
        const hospital = await hospitalWithBank();
        const staff = await createUser('Hospital Staff');
        await addMember(hospital.orgId, staff, 'org_admin');
        await addMember(hospital.orgId, await createUser('Second Admin'), 'org_admin');

        const user = await createUser('Sophea Deleting');
        // Far from every other test's hospitals (Siem Reap), so requests other test files post at the same moment
        // cannot alert this donor while the test checks that nothing is left.
        assert.equal((await call(user, 'PUT', '/me/donor-profile', { bloodType: 'O+', lat: 13.36, lng: 103.86 })).status, 200);
        await pool.query('INSERT INTO core.telegram_links (user_id, chat_id, username) VALUES ($1, $2, $3)', [user.id, Math.floor(Math.random() * 1e12), 'sophea']);

        // A request they posted themselves, with its hospital slip.
        const own = await call(user, 'POST', '/requests', { bloodType: 'A+', urgency: 'urgent', unitsNeeded: 1, hospitalId: hospital.orgId });
        assert.equal(own.status, 201);
        assert.equal(own.body.status, 'pending');
        await pool.query(
            `INSERT INTO core.request_documents (request_id, storage_key, format, mime, original_name, size_bytes, uploaded_by)
             VALUES ($1, $2, 'pdf', 'application/pdf', 'slip.pdf', 1000, $3)`,
            [own.body.id, `red-drop/request-documents/test-${randomUUID()}`, user.id],
        );

        // A request they are on the way to, and a walk-in they started.
        const posted = await call(staff, 'POST', '/requests', { bloodType: 'O+', urgency: 'critical', unitsNeeded: 1 });
        assert.equal(posted.status, 201);
        const response = await call(user, 'POST', `/requests/${posted.body.id}/responses`);
        assert.equal(response.status, 201);
        const walkIn = await call(user, 'POST', `/blood-banks/${hospital.bankId}/walk-ins`);
        assert.equal(walkIn.status, 201);

        // Staff at another hospital, with the phone and staff ID they gave when joining.
        const other = await hospitalWithBank();
        await addMember(other.orgId, user);

        const res = await deleteMe(user, ticketFor(user.id));
        assert.equal(res.status, 204);

        const identity = await one('SELECT name, contact, password_hash, deleted_at FROM identity.users WHERE id = $1', [user.id]);
        assert.equal(identity.name, 'Deleted user');
        assert.equal(identity.contact, `deleted:${user.id}`);
        assert.equal(identity.password_hash, null);
        assert.ok(identity.deleted_at);

        assert.equal(await count('SELECT 1 FROM core.donor_profiles WHERE user_id = $1', [user.id]), 0);
        assert.equal(await count('SELECT 1 FROM core.telegram_links WHERE user_id = $1', [user.id]), 0);
        assert.equal(await count('SELECT 1 FROM core.inbox WHERE user_id = $1', [user.id]), 0);
        assert.equal(await count('SELECT 1 FROM core.notifications WHERE user_id = $1', [user.id]), 0);
        assert.equal(await count('SELECT 1 FROM core.request_documents WHERE request_id = $1', [own.body.id]), 0);

        assert.equal((await one('SELECT status FROM core.blood_requests WHERE id = $1', [own.body.id])).status, 'cancelled');
        assert.equal((await one('SELECT status FROM core.blood_responses WHERE id = $1', [response.body.id])).status, 'withdrawn');
        assert.equal((await one('SELECT status FROM core.blood_requests WHERE id = $1', [posted.body.id])).status, 'verified');
        assert.equal((await one('SELECT status FROM core.walk_ins WHERE id = $1', [walkIn.body.id])).status, 'cancelled');
        const membership = await one('SELECT status, phone, staff_id FROM core.org_memberships WHERE user_id = $1 AND org_id = $2', [user.id, other.orgId]);
        assert.deepEqual(membership, { status: 'left', phone: null, staff_id: null });

        // The hospital still sees the response, now from "Deleted user".
        const donors = await call(staff, 'GET', `/requests/${posted.body.id}/responses`);
        assert.equal(donors.body.find((r) => r.id === response.body.id)?.donor.name, 'Deleted user');

        // Every token of the account stops working, so it cannot be deleted twice or used again.
        assert.equal((await call(user, 'GET', '/me')).status, 401);
        assert.equal((await deleteMe(user, ticketFor(user.id))).status, 401);

        const admin = await createUser('Users Page Admin', 'admin');
        const listed = await call(admin, 'GET', `/admin/users?search=${encodeURIComponent('Deleted user')}`);
        assert.equal(listed.body.some((u) => u.id === user.id), false);
    });

    test('a walk-in already at the desk can still be confirmed, and writes nothing for the deleted donor', async () => {
        const hospital = await hospitalWithBank();
        const staff = await createUser('Desk Staff');
        await addMember(hospital.orgId, staff, 'org_admin');
        const donor = await createUser('Desk Donor');
        assert.equal((await call(donor, 'PUT', '/me/donor-profile', { bloodType: 'B+' })).status, 200);
        const walkIn = await call(donor, 'POST', `/blood-banks/${hospital.bankId}/walk-ins`);
        assert.equal((await call(donor, 'POST', `/walk-ins/${walkIn.body.id}/arrive`)).status, 200);

        assert.equal((await deleteMe(donor, ticketFor(donor.id))).status, 204);
        assert.equal((await one('SELECT status FROM core.walk_ins WHERE id = $1', [walkIn.body.id])).status, 'here');

        const resolved = await call(staff, 'POST', `/walk-ins/${walkIn.body.id}/resolve`, { outcome: 'donated' });
        assert.equal(resolved.status, 200);
        assert.equal(resolved.body.donor.name, 'Deleted user');
        assert.equal(await count('SELECT 1 FROM core.donation_log WHERE source_id = $1', [walkIn.body.id]), 1);
        assert.equal(await count('SELECT 1 FROM core.inbox WHERE user_id = $1', [donor.id]), 0);
    });

    test('an org admin with another admin can delete, and leaves the organization', async () => {
        const { orgId } = await hospitalWithBank();
        const leaving = await createUser('Leaving Admin');
        await addMember(orgId, leaving, 'org_admin');
        await addMember(orgId, await createUser('Staying Admin'), 'org_admin');
        assert.equal((await deleteMe(leaving, ticketFor(leaving.id))).status, 204);
        assert.equal((await one('SELECT status FROM core.org_memberships WHERE user_id = $1', [leaving.id])).status, 'left');
    });
});
