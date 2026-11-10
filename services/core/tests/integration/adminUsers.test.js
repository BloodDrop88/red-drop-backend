import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('admin users list', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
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

    async function createUser(name, contact, role = 'user') {
        const id = randomUUID();
        await pool.query(
            `INSERT INTO identity.users (id, name, contact, password_hash, platform_role) VALUES ($1, $2, $3, 'secret-hash', $4)`,
            [id, name, contact, role],
        );
        return { id, token: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256' }) };
    }

    function list(token, search) {
        const query = search ? `?search=${encodeURIComponent(search)}` : '';
        return fetch(`${base}/admin/users${query}`, { headers: { Authorization: `Bearer ${token}` } });
    }

    test('a non-admin is refused', async () => {
        const user = await createUser('Plain User', `${randomUUID()}@test.example`);
        assert.equal((await list(user.token)).status, 403);
    });

    test('search finds by name, and by a phone typed the local way, without the password', async () => {
        const tag = randomUUID().slice(0, 8);
        const digits = String(Math.floor(10000000 + Math.random() * 89999999));
        const admin = await createUser('List Admin', `${randomUUID()}@test.example`, 'admin');
        const user = await createUser(`Findme ${tag}`, `+855${digits}`);
        await pool.query(
            `INSERT INTO core.donor_profiles (user_id, blood_type) VALUES ($1, 'O+')`,
            [user.id],
        );

        const byName = await (await list(admin.token, `findme ${tag}`)).json();
        assert.equal(byName.length, 1);
        assert.equal(byName[0].id, user.id);
        assert.equal(byName[0].bloodType, 'O+');
        assert.equal(byName[0].organizationName, null);
        assert.equal(byName[0].password_hash, undefined);

        const byPhone = await (await list(admin.token, `0${digits}`)).json();
        assert.equal(byPhone[0]?.id, user.id);
    });
});
