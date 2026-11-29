import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// The deletion itself is the core service's DELETE /me (tested there); this checks the ticket and that a deleted
// account's tokens and contact stop working here.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('the deletion ticket', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
    let pool;
    let server;
    let base;

    before(async () => {
        Object.assign(process.env, { DATABASE_URL: TEST_DATABASE_URL, JWT_SECRET });
        ({ pool } = await import('../../src/config/db.js'));
        const { app } = await import('../../src/app.js');
        await new Promise((resolve) => {
            server = app.listen(0, resolve);
        });
        base = `http://127.0.0.1:${server.address().port}/api/v1/auth`;
    });

    after(async () => {
        await new Promise((resolve) => server.close(resolve));
        await pool.end();
    });

    async function createUser({ password = 'my-password', role = 'user' } = {}) {
        const id = randomUUID();
        const contact = `${id}@test.example`;
        const hash = password ? await bcrypt.hash(password, 4) : null;
        await pool.query(
            'INSERT INTO identity.users (id, name, contact, password_hash, platform_role) VALUES ($1, $2, $3, $4, $5)',
            [id, 'Ticket Person', contact, hash, role],
        );
        return { id, contact, token: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256' }) };
    }

    function call(method, path, token, body) {
        return fetch(`${base}${path}`, {
            method,
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
    }

    const deletionKey = createHmac('sha256', JWT_SECRET).update('red-drop account deletion').digest();

    test('an account with a password needs the right one', async () => {
        const user = await createUser();
        assert.equal((await call('POST', '/account/deletion-ticket', user.token, {})).status, 422);
        const wrong = await call('POST', '/account/deletion-ticket', user.token, { currentPassword: 'nope' });
        assert.equal(wrong.status, 422);
        assert.equal((await wrong.json()).error.code, 'WRONG_PASSWORD');

        const res = await call('POST', '/account/deletion-ticket', user.token, { currentPassword: 'my-password' });
        assert.equal(res.status, 201);
        const { ticket, expiresAt } = await res.json();
        const payload = jwt.verify(ticket, deletionKey, { audience: 'account-deletion' });
        assert.equal(payload.sub, user.id);
        assert.ok(new Date(expiresAt) > new Date());
    });

    test('the ticket is not a login token', async () => {
        const user = await createUser();
        const { ticket } = await (await call('POST', '/account/deletion-ticket', user.token, { currentPassword: 'my-password' })).json();
        assert.equal((await call('GET', '/account', ticket)).status, 401);
    });

    test('an account without a password gets a ticket without one', async () => {
        const user = await createUser({ password: null });
        assert.equal((await call('POST', '/account/deletion-ticket', user.token, {})).status, 201);
    });

    test('a platform admin gets no ticket', async () => {
        const admin = await createUser({ role: 'admin' });
        const res = await call('POST', '/account/deletion-ticket', admin.token, { currentPassword: 'my-password' });
        assert.equal(res.status, 403);
        assert.equal((await res.json()).error.code, 'ADMIN_ACCOUNT');
    });

    test('a deleted account\'s token and contact stop working', async () => {
        const user = await createUser();
        await pool.query(
            `UPDATE identity.users SET name = 'Deleted user', contact = 'deleted:' || id, password_hash = NULL, deleted_at = now() WHERE id = $1`,
            [user.id],
        );
        assert.equal((await call('GET', '/account', user.token)).status, 401);
        assert.equal((await call('PATCH', '/account', user.token, { newPassword: 'revived-password' })).status, 401);
        assert.equal((await call('POST', '/login', null, { contact: user.contact, password: 'my-password' })).status, 401);

        // Not even a platform admin can give it a new contact and password.
        const admin = await createUser({ role: 'admin' });
        const revive = await call('PATCH', `/admin/users/${user.id}`, admin.token, { contact: '012 777 888', newPassword: 'revived-password' });
        assert.equal(revive.status, 404);
        assert.equal((await call('POST', '/login', null, { contact: '012 777 888', password: 'revived-password' })).status, 401);
    });
});
