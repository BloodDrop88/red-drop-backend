import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// Each test uses its own hospital in its own spot, far from the other tests', so their alerts never mix.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('catching donors up on open requests, and join requests nobody can review', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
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

    // A verified hospital at its own spot, with an admin who posts requests (verified at once).
    let spot = 0;
    async function hospital({ withAdmin = true } = {}) {
        spot += 1;
        const lat = 12 + spot * 0.5;
        const lng = 103 + (Math.random() * 0.5);
        const { rows } = await pool.query(
            `INSERT INTO core.organizations (name, type, address, lat, lng, status)
             VALUES ($1, 'hospital', '1 Test Street', $2, $3, 'verified') RETURNING id`,
            [`Hospital ${randomUUID()}`, lat, lng],
        );
        const org = { id: rows[0].id, lat, lng };
        if (withAdmin) {
            org.admin = await createUser('Hospital Admin');
            await pool.query(
                `INSERT INTO core.org_memberships (org_id, user_id, role, title, status, decided_at) VALUES ($1, $2, 'org_admin', 'Nurse', 'active', now())`,
                [org.id, org.admin.id],
            );
        }
        return org;
    }

    async function postRequest(org, bloodType = 'O+') {
        const res = await call(org.admin, 'POST', '/requests', { bloodType, urgency: 'urgent', unitsNeeded: 2 });
        assert.equal(res.status, 201);
        assert.equal(res.body.status, 'verified');
        return res.body;
    }

    const count = async (sql, params) => (await pool.query(sql, params)).rowCount;
    const alertsFor = (user, requestId) => ({
        log: count('SELECT 1 FROM core.alert_log WHERE donor_user_id = $1 AND request_id = $2', [user.id, requestId]),
        inbox: count(`SELECT 1 FROM core.inbox WHERE user_id = $1 AND template = 'request_alert' AND params->>'requestId' = $2`, [user.id, requestId]),
        telegram: count(`SELECT 1 FROM core.notifications WHERE user_id = $1 AND template = 'request_alert' AND params->>'requestId' = $2`, [user.id, requestId]),
    });
    async function counted(user, requestId) {
        const a = alertsFor(user, requestId);
        return { log: await a.log, inbox: await a.inbox, telegram: await a.telegram };
    }
    function linkTicket(chatId) {
        const key = createHmac('sha256', JWT_SECRET).update('red-drop telegram link').digest();
        return jwt.sign({ chatId: String(chatId), username: 'catch_up' }, key, { audience: 'telegram-link', expiresIn: '15m' });
    }

    test('a donor who saves a location after a request went live is alerted about it then', async () => {
        const org = await hospital();
        const donor = await createUser('Late Donor');
        assert.equal((await call(donor, 'PUT', '/me/donor-profile', { bloodType: 'O+' })).status, 200);
        const request = await postRequest(org);
        assert.deepEqual(await counted(donor, request.id), { log: 0, inbox: 0, telegram: 0 });

        await call(donor, 'PUT', '/me/donor-profile', { bloodType: 'O+', lat: org.lat + 0.01, lng: org.lng });
        assert.deepEqual(await counted(donor, request.id), { log: 1, inbox: 1, telegram: 0 });

        // Connecting Telegram afterwards sends the same alert there, once.
        assert.equal((await call(donor, 'POST', '/me/telegram/login', { ticket: linkTicket(Date.now()) })).status, 200);
        assert.deepEqual(await counted(donor, request.id), { log: 1, inbox: 1, telegram: 1 });

        // Saving again sends nothing twice.
        await call(donor, 'PUT', '/me/donor-profile', { bloodType: 'O+', lat: org.lat + 0.01, lng: org.lng });
        assert.deepEqual(await counted(donor, request.id), { log: 1, inbox: 1, telegram: 1 });
    });

    test('turning availability back on catches up too', async () => {
        const org = await hospital();
        const donor = await createUser('Was Away');
        await call(donor, 'PUT', '/me/donor-profile', { bloodType: 'O-', lat: org.lat, lng: org.lng + 0.01 });
        assert.equal((await call(donor, 'PATCH', '/me/availability', { available: false })).status, 200);
        const request = await postRequest(org, 'A+');
        assert.equal((await counted(donor, request.id)).log, 0);

        assert.equal((await call(donor, 'PATCH', '/me/availability', { available: true })).status, 200);
        assert.equal((await counted(donor, request.id)).inbox, 1);
    });

    test('catching up still follows every matching rule', async () => {
        const org = await hospital();
        const request = await postRequest(org, 'O+');

        const incompatible = await createUser('A Plus');
        await call(incompatible, 'PUT', '/me/donor-profile', { bloodType: 'A+', lat: org.lat, lng: org.lng });
        const farAway = await createUser('Far Away');
        await call(farAway, 'PUT', '/me/donor-profile', { bloodType: 'O+', lat: org.lat + 1, lng: org.lng });
        const resting = await createUser('Just Donated');
        await call(resting, 'PUT', '/me/donor-profile', { bloodType: 'O+' });
        await pool.query(`UPDATE core.donor_profiles SET last_donation_date = current_date, available = false WHERE user_id = $1`, [resting.id]);
        await call(resting, 'PUT', '/me/donor-profile', { bloodType: 'O+', lat: org.lat, lng: org.lng });

        for (const user of [incompatible, farAway, resting, org.admin]) {
            assert.equal((await counted(user, request.id)).log, 0, user.name);
        }
    });

    test('a join request to an organization with no admin goes to platform admins, who can make the person its admin', async () => {
        const org = await hospital({ withAdmin: false });
        const admin = await createUser('Platform Admin', 'admin');
        const applicant = await createUser('Dara Applicant');
        const joined = await call(applicant, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 345 678', title: 'Head nurse' });
        assert.equal(joined.status, 201);

        const told = await count(`SELECT 1 FROM core.inbox WHERE user_id = $1 AND template = 'join_request_unmanaged' AND params->>'organization' IS NOT NULL`, [admin.id]);
        assert.ok(told >= 1);

        const list = await call(admin, 'GET', '/admin/join-requests');
        assert.equal(list.status, 200);
        const mine = list.body.find((r) => r.organizationId === org.id);
        assert.equal(mine.name, 'Dara Applicant');
        assert.equal(mine.title, 'Head nurse');
        assert.ok(mine.organizationName.startsWith('Hospital '));
        assert.ok((await call(admin, 'GET', '/admin/stats')).body.joinRequestsToReview >= 1);
        assert.equal((await call(applicant, 'GET', '/admin/join-requests')).status, 403);

        assert.equal((await call(admin, 'POST', `/join-requests/${mine.id}/approve`, { role: 'org_admin' })).status, 204);
        const me = await call(applicant, 'GET', '/me');
        assert.equal(me.body.membership.status, 'active');
        assert.equal(me.body.membership.role, 'org_admin');
        assert.equal((await call(admin, 'GET', '/admin/join-requests')).body.some((r) => r.id === mine.id), false);

        // From now on the organization has an admin, who reviews the next request, not platform admins.
        const next = await createUser('Next Applicant');
        await call(next, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 345 679', title: 'Nurse' });
        const [{ id: nextId }] = (await pool.query(`SELECT id FROM core.org_memberships WHERE user_id = $1`, [next.id])).rows;
        const refused = await call(admin, 'POST', `/join-requests/${nextId}/approve`);
        assert.equal(refused.status, 403);
        assert.equal(refused.body.error.code, 'HAS_ORG_ADMIN');
        assert.equal((await call(applicant, 'POST', `/join-requests/${nextId}/approve`, { role: 'org_admin' })).status, 403);
        assert.equal((await call(applicant, 'POST', `/join-requests/${nextId}/approve`)).status, 204);
    });

    test('a platform admin can decline such a request, and approves as staff by default', async () => {
        const org = await hospital({ withAdmin: false });
        const admin = await createUser('Platform Admin', 'admin');
        const first = await createUser('Declined One');
        const second = await createUser('Staff One');
        await call(first, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 111 222', title: 'Nurse' });
        await call(second, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 111 223', title: 'Nurse' });
        const ids = Object.fromEntries((await pool.query(
            `SELECT user_id, id FROM core.org_memberships WHERE org_id = $1`, [org.id],
        )).rows.map((r) => [r.user_id, r.id]));

        assert.equal((await call(admin, 'POST', `/join-requests/${ids[first.id]}/decline`)).status, 204);
        assert.equal((await call(admin, 'POST', `/join-requests/${ids[second.id]}/approve`)).status, 204);
        const { rows } = await pool.query(`SELECT user_id, status, role FROM core.org_memberships WHERE org_id = $1`, [org.id]);
        const byUser = Object.fromEntries(rows.map((r) => [r.user_id, `${r.status}/${r.role}`]));
        assert.equal(byUser[first.id], 'declined/staff');
        assert.equal(byUser[second.id], 'active/staff');
    });
});
