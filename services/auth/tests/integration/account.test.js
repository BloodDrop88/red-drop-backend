import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';
const PASSWORD = 'old-password';

describe('editing accounts', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
    let pool;
    let server;
    let base;
    let passwordHash;

    before(async () => {
        Object.assign(process.env, { DATABASE_URL: TEST_DATABASE_URL, JWT_SECRET });
        ({ pool } = await import('../../src/config/db.js'));
        const { app } = await import('../../src/app.js');
        await new Promise((resolve) => {
            server = app.listen(0, resolve);
        });
        base = `http://127.0.0.1:${server.address().port}/api/v1/auth`;
        passwordHash = await bcrypt.hash(PASSWORD, 4);
    });

    after(async () => {
        await new Promise((resolve) => server.close(resolve));
        await pool.end();
    });

    async function createUser(role = 'user') {
        const id = randomUUID();
        const contact = `${id}@test.example`;
        await pool.query(
            `INSERT INTO identity.users (id, name, contact, password_hash, platform_role) VALUES ($1, 'Before', $2, $3, $4)`,
            [id, contact, passwordHash, role],
        );
        return { id, contact, token: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256' }) };
    }

    function patch(path, token, body) {
        return fetch(`${base}${path}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
            body: JSON.stringify(body),
        });
    }

    function login(contact, password) {
        return fetch(`${base}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contact, password }),
        });
    }

    async function errorCode(res) {
        return (await res.json()).error.code;
    }

    test('someone must be signed in', async () => {
        assert.equal((await patch('/account', null, { name: 'New' })).status, 401);
    });

    test('a name changes without the password', async () => {
        const user = await createUser();
        const res = await patch('/account', user.token, { name: '  New Name ', contact: user.contact });
        assert.equal(res.status, 200);
        assert.equal((await res.json()).name, 'New Name');
    });

    test('a contact needs the current password, and is normalized', async () => {
        const user = await createUser();
        const phone = `0${Math.floor(10000000 + Math.random() * 89999999)}`;

        const refused = await patch('/account', user.token, { contact: phone, currentPassword: 'wrong' });
        assert.equal(refused.status, 422);
        assert.equal(await errorCode(refused), 'WRONG_PASSWORD');

        const res = await patch('/account', user.token, { contact: phone, currentPassword: PASSWORD });
        assert.equal(res.status, 200);
        assert.equal((await res.json()).contact, `+855${phone.slice(1)}`);
        assert.equal((await login(phone, PASSWORD)).status, 200);
    });

    test('someone else\'s contact is refused', async () => {
        const [user, other] = [await createUser(), await createUser()];
        const res = await patch('/account', user.token, { contact: other.contact, currentPassword: PASSWORD });
        assert.equal(res.status, 409);
        assert.equal(await errorCode(res), 'CONTACT_TAKEN');
    });

    test('a new password needs the current one, then replaces it', async () => {
        const user = await createUser();
        assert.equal((await patch('/account', user.token, { newPassword: 'new-password' })).status, 422);
        assert.equal((await patch('/account', user.token, { newPassword: 'short', currentPassword: PASSWORD })).status, 400);

        const res = await patch('/account', user.token, { newPassword: 'new-password', currentPassword: PASSWORD });
        assert.equal(res.status, 200);
        assert.equal((await login(user.contact, PASSWORD)).status, 401);
        assert.equal((await login(user.contact, 'new-password')).status, 200);
    });

    test('an admin edits a user and sets a new password', async () => {
        const [admin, user] = [await createUser('admin'), await createUser()];
        const res = await patch(`/admin/users/${user.id}`, admin.token, { name: 'Corrected', newPassword: 'set-by-admin' });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.name, 'Corrected');
        assert.equal(body.password_hash, undefined);
        assert.equal((await login(user.contact, 'set-by-admin')).status, 200);
    });

    test('only an admin can edit others, and never another admin', async () => {
        const [admin, otherAdmin, user, other] = [
            await createUser('admin'),
            await createUser('admin'),
            await createUser(),
            await createUser(),
        ];
        const notAdmin = await patch(`/admin/users/${other.id}`, user.token, { newPassword: 'taken-over' });
        assert.equal(notAdmin.status, 403);
        assert.equal(await errorCode(notAdmin), 'FORBIDDEN');

        const onAdmin = await patch(`/admin/users/${otherAdmin.id}`, admin.token, { newPassword: 'taken-over' });
        assert.equal(onAdmin.status, 403);
        assert.equal(await errorCode(onAdmin), 'ADMIN_ACCOUNT');
        assert.equal((await login(otherAdmin.contact, PASSWORD)).status, 200);

        const missing = await patch(`/admin/users/${randomUUID()}`, admin.token, { name: 'Nobody' });
        assert.equal(missing.status, 404);
    });

    test('the role cannot be changed through these endpoints', async () => {
        const user = await createUser();
        const res = await patch('/account', user.token, { name: 'Same', platformRole: 'admin', platform_role: 'admin' });
        assert.equal(res.status, 200);
        assert.equal((await res.json()).platformRole, 'user');
    });
});
