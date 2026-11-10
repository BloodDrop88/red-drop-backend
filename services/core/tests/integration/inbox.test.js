import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('website notifications (the bell)', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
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

    async function linkTelegram(user) {
        const chatId = Math.floor(Math.random() * 1e12);
        await pool.query('INSERT INTO core.telegram_links (user_id, chat_id) VALUES ($1, $2)', [user.id, chatId]);
    }

    async function call(user, method, path, body) {
        const res = await fetch(`${base}${path}`, {
            method,
            headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: res.status, body: res.status === 204 ? null : await res.json() };
    }

    async function telegramTemplates(user) {
        const { rows } = await pool.query('SELECT template FROM core.notifications WHERE user_id = $1', [user.id]);
        return rows.map((row) => row.template);
    }

    const inbox = async (user) => (await call(user, 'GET', '/me/notifications')).body;

    // A verified organization (far from every other test's, so only this test's donors match) with an active admin.
    async function verifiedOrg(lat, lng) {
        const owner = await createUser('Owner Person');
        const admin = await createUser('Platform Admin', 'admin');
        const { body: org } = await call(owner, 'POST', '/organizations', {
            name: `Clinic ${randomUUID()}`,
            type: 'clinic',
            address: '1 Test Street',
            phone: '023 426 948',
            lat,
            lng,
        });
        assert.equal((await call(admin, 'POST', `/admin/organizations/${org.id}/verify`)).status, 200);
        return { org, owner, admin };
    }

    test('a message reaches the website list whether or not Telegram is linked', async () => {
        const { org, owner } = await verifiedOrg(11.56, 104.92);
        const applicant = await createUser('Website Only');
        assert.equal(
            (await call(applicant, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 345 678', title: 'Nurse' }))
                .status,
            201,
        );

        // The org admin has no Telegram either, and still hears about the join request on the website.
        const ownerInbox = await inbox(owner);
        assert.equal(ownerInbox.unreadCount >= 1, true);
        const asked = ownerInbox.items.find((n) => n.template === 'join_request');
        assert.equal(asked.params.organization, org.name);
        assert.equal(asked.read, false);
        assert.deepEqual(await telegramTemplates(owner), [], 'nothing goes to Telegram without a link');

        const { body: requests } = await call(owner, 'GET', `/organizations/${org.id}/join-requests`);
        assert.equal((await call(owner, 'POST', `/join-requests/${requests[0].id}/approve`)).status, 204);
        const decided = (await inbox(applicant)).items.find((n) => n.template === 'join_decided');
        assert.equal(decided.params.approved, true);
    });

    test('with Telegram linked, the message goes to both', async () => {
        const { org, owner } = await verifiedOrg(11.56, 104.92);
        await linkTelegram(owner);
        const applicant = await createUser('Applicant');
        await call(applicant, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 345 678', title: 'Nurse' });
        assert.ok((await inbox(owner)).items.some((n) => n.template === 'join_request'));
        assert.ok((await telegramTemplates(owner)).includes('join_request'));
    });

    test('request alerts reach matching donors without Telegram, on the website only', async () => {
        // A spot of its own (random, so donors from earlier runs on the same database are far away).
        const lat = -60 + Math.random() * 120;
        const lng = -170 + Math.random() * 340;
        const { owner } = await verifiedOrg(lat, lng);
        const withoutTelegram = await createUser('Donor Web');
        const withTelegram = await createUser('Donor Tele');
        await linkTelegram(withTelegram);
        for (const donor of [withoutTelegram, withTelegram]) {
            const profile = { bloodType: 'O-', lat: lat + 0.001, lng: lng + 0.001, locationLabel: 'Nearby' };
            assert.equal((await call(donor, 'PUT', '/me/donor-profile', profile)).status, 200);
        }

        const { status, body: request } = await call(owner, 'POST', '/requests', {
            bloodType: 'A+',
            urgency: 'urgent',
            unitsNeeded: 1,
        });
        assert.equal(status, 201);
        // Both count as alerted, whether or not they have Telegram.
        assert.ok(request.alertedCount >= 2);
        const { rows: logged } = await pool.query('SELECT donor_user_id FROM core.alert_log WHERE request_id = $1', [request.id]);
        for (const donor of [withoutTelegram, withTelegram]) {
            assert.ok(logged.some((row) => row.donor_user_id === donor.id));
        }

        for (const donor of [withoutTelegram, withTelegram]) {
            const alert = (await inbox(donor)).items.find((n) => n.template === 'request_alert');
            assert.equal(alert.params.requestId, request.id);
            assert.equal(alert.params.hospital.startsWith('Clinic'), true);
        }
        assert.deepEqual(await telegramTemplates(withoutTelegram), []);
        assert.deepEqual(await telegramTemplates(withTelegram), ['request_alert']);
    });

    test('marking read: all, or only the given ones, and only your own', async () => {
        const { org, owner } = await verifiedOrg(11.56, 104.92);
        // The owner already has an org_decided from the verification: clear it first.
        await call(owner, 'POST', '/me/notifications/read');
        for (const name of ['First', 'Second']) {
            const user = await createUser(name);
            await call(user, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 345 678', title: 'Nurse' });
        }
        const before = await inbox(owner);
        assert.equal(before.unreadCount, 2);

        // Someone else cannot mark the owner's notifications read.
        const stranger = await createUser('Stranger');
        assert.equal((await call(stranger, 'POST', '/me/notifications/read', { ids: [before.items[0].id] })).status, 204);
        assert.equal((await inbox(owner)).unreadCount, 2);

        assert.equal((await call(owner, 'POST', '/me/notifications/read', { ids: [before.items[0].id] })).status, 204);
        const one = await inbox(owner);
        assert.equal(one.unreadCount, 1);
        assert.equal(one.items.find((n) => n.id === before.items[0].id).read, true);

        assert.equal((await call(owner, 'POST', '/me/notifications/read')).status, 204);
        assert.equal((await inbox(owner)).unreadCount, 0);

        assert.equal((await call(owner, 'POST', '/me/notifications/read', { ids: ['nope'] })).status, 400);
        assert.equal((await call(owner, 'GET', '/me/notifications?limit=500')).status, 400);
    });

    test('newest first, and limited', async () => {
        const { org, owner } = await verifiedOrg(11.56, 104.92);
        for (const name of ['One', 'Two', 'Three']) {
            const user = await createUser(name);
            await call(user, 'POST', `/organizations/${org.id}/join-requests`, { phone: '012 345 678', title: name });
        }
        const { items } = (await call(owner, 'GET', '/me/notifications?limit=2')).body;
        assert.equal(items.length, 2);
        assert.deepEqual(
            items.map((n) => n.params.title),
            ['Three', 'Two'],
        );
    });
});
