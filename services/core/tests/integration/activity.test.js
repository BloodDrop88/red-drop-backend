import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('donations, stats and not yet', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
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

    async function createDonor(name, bloodType = 'O-') {
        const user = await createUser(name);
        assert.equal((await call(user, 'PUT', '/me/donor-profile', { bloodType })).status, 200);
        return user;
    }

    async function hospitalWithStaff() {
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
        const staff = await createUser('Staff Person');
        await pool.query(
            `INSERT INTO core.org_memberships (org_id, user_id, role, title, status, decided_at) VALUES ($1, $2, 'staff', 'Nurse', 'active', now())`,
            [orgId, staff.id],
        );
        return { orgId, bankId: bank.rows[0].id, staff };
    }

    async function respondedDonor(setup, name) {
        const donor = await createDonor(name);
        const { body: request } = await call(setup.staff, 'POST', '/requests', { bloodType: 'O+', urgency: 'normal', unitsNeeded: 1 });
        const { body: response } = await call(donor, 'POST', `/requests/${request.id}/responses`);
        return { donor, request, response };
    }

    test('donations: every outcome, each filter, and the summary stays whole', async () => {
        const setup = await hospitalWithStaff();

        const { response, request } = await respondedDonor(setup, 'Request Donor');
        assert.equal((await call(setup.staff, 'POST', `/responses/${response.id}/confirm`)).status, 200);

        const walkInWith = async (name, outcome) => {
            const donor = await createDonor(name);
            const { body: walkIn } = await call(donor, 'POST', `/blood-banks/${setup.bankId}/walk-ins`);
            await call(donor, 'POST', `/walk-ins/${walkIn.id}/arrive`);
            assert.equal((await call(setup.staff, 'POST', `/walk-ins/${walkIn.id}/resolve`, { outcome })).status, 200);
        };
        await walkInWith('Walkin Donated', 'donated');
        await walkInWith('Walkin Ineligible', 'ineligible');

        const all = await call(setup.staff, 'GET', `/organizations/${setup.orgId}/donations`);
        assert.equal(all.status, 200);
        assert.deepEqual(all.body.summary, { donated: 2, walkIns: 2, notCounted: 1 });
        assert.deepEqual(all.body.items.map((i) => i.donor.name), ['Walkin Ineligible', 'Walkin Donated', 'Request Donor']);
        const first = all.body.items[2];
        assert.deepEqual([first.kind, first.outcome, first.handledBy, first.requestId], ['request', 'donated', 'Staff Person', request.id]);
        assert.equal(first.donor.bloodType, 'O-');
        assert.ok(all.body.items[0].bloodBankName.startsWith('Bank '));
        assert.ok(all.body.items.every((i) => !('phone' in i.donor) && !('contact' in i.donor)));

        const names = async (filter) =>
            (await call(setup.staff, 'GET', `/organizations/${setup.orgId}/donations?filter=${filter}`)).body.items.map((i) => i.donor.name);
        assert.deepEqual(await names('donated'), ['Walkin Donated', 'Request Donor']);
        assert.deepEqual(await names('notcounted'), ['Walkin Ineligible']);
        assert.deepEqual(await names('walkin'), ['Walkin Ineligible', 'Walkin Donated']);
        assert.deepEqual(await names('request'), ['Request Donor']);
        assert.equal((await call(setup.staff, 'GET', `/organizations/${setup.orgId}/donations?filter=nope`)).status, 400);
    });

    test('donations: members and platform admins only', async () => {
        const setup = await hospitalWithStaff();
        const stranger = await createUser('Stranger');
        const admin = await createUser('Admin', 'admin');
        assert.equal((await call(stranger, 'GET', `/organizations/${setup.orgId}/donations`)).status, 403);
        assert.equal((await call(admin, 'GET', `/organizations/${setup.orgId}/donations`)).status, 200);
    });

    test('stats: admins only, seven days ending today, counting today', async () => {
        const stranger = await createUser('Stranger Two');
        assert.equal((await call(stranger, 'GET', '/admin/stats')).status, 403);

        const admin = await createUser('Admin Two', 'admin');
        const { body: before } = await call(admin, 'GET', '/admin/stats');
        assert.equal(before.requestsPerDay.length, 7);
        assert.match(before.requestsPerDay[0].date, /^\d{4}-\d{2}-\d{2}$/);
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
        assert.equal(before.requestsPerDay[6].date, today);

        const setup = await hospitalWithStaff();
        await call(setup.staff, 'POST', '/requests', { bloodType: 'O+', urgency: 'normal', unitsNeeded: 1 });
        const owner = await createUser('Registrant');
        await call(owner, 'POST', '/organizations', {
            name: `Pending ${randomUUID()}`, type: 'clinic', address: '1 Street', phone: '023 426 948', lat: 11.5, lng: 104.9,
        });
        const { body: after } = await call(admin, 'GET', '/admin/stats');
        assert.ok(after.requestsPerDay[6].requests >= before.requestsPerDay[6].requests + 1);
        assert.ok(after.organizationsToVerify >= before.organizationsToVerify + 1);
        for (const key of ['requestsToReview', 'needConfirmation', 'donorsAlertedToday']) assert.equal(typeof after[key], 'number');
    });

    test('not yet: counts for the no-show rule, keeps one question waiting, and only for those who may confirm', async () => {
        const setup = await hospitalWithStaff();
        await pool.query('INSERT INTO core.telegram_links (user_id, chat_id) VALUES ($1, $2)', [setup.staff.id, Math.floor(Math.random() * 1e12)]);
        const { donor, response } = await respondedDonor(setup, 'Not Yet Donor');
        const stranger = await createUser('Stranger Three');

        assert.equal((await call(donor, 'POST', `/responses/${response.id}/not-yet`)).status, 403);
        assert.equal((await call(stranger, 'POST', `/responses/${response.id}/not-yet`)).status, 403);
        const first = await call(setup.staff, 'POST', `/responses/${response.id}/not-yet`);
        assert.equal(first.status, 200);
        assert.equal(typeof first.body.askAgainInMinutes, 'number');
        await call(setup.staff, 'POST', `/responses/${response.id}/not-yet`);

        const { rows } = await pool.query('SELECT not_yet_count, status FROM core.blood_responses WHERE id = $1', [response.id]);
        assert.deepEqual(rows[0], { not_yet_count: 2, status: 'awaiting' });
        const waiting = await pool.query(
            "SELECT count(*)::int AS c FROM core.notifications WHERE template = 'confirm_prompt' AND status = 'queued' AND params @> $1",
            [{ responseId: response.id }],
        );
        assert.equal(waiting.rows[0].c, 1);

        await call(setup.staff, 'POST', `/responses/${response.id}/confirm`);
        assert.equal((await call(setup.staff, 'POST', `/responses/${response.id}/not-yet`)).status, 409);
    });

    test('a decline shows on /me until there is a new membership', async () => {
        const admin = await createUser('Admin Three', 'admin');
        const owner = await createUser('Declined Owner');
        const { body: org } = await call(owner, 'POST', '/organizations', {
            name: `Declined ${randomUUID()}`, type: 'clinic', address: '1 Street', phone: '023 426 948', lat: 11.5, lng: 104.9,
        });
        assert.equal((await call(owner, 'GET', '/me')).body.lastDecline, null);
        await call(admin, 'POST', `/admin/organizations/${org.id}/decline`, { reason: 'Unreadable.' });
        assert.deepEqual((await call(owner, 'GET', '/me')).body.lastDecline, {
            organizationName: org.name,
            kind: 'registration',
            reason: 'Unreadable.',
        });

        const setup = await hospitalWithStaff();
        await call(owner, 'POST', `/organizations/${setup.orgId}/join-requests`, { phone: '012 345 678', title: 'Nurse' });
        assert.equal((await call(owner, 'GET', '/me')).body.lastDecline, null);
    });
});
