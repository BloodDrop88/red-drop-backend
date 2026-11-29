import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// Regression test: cancelling a request still in review answered 500 before core migration 012.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';

describe('cancelling a request in review', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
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

    test('the requester cancels it, and it shows where it stopped', async () => {
        const id = randomUUID();
        await pool.query(`INSERT INTO identity.users (id, name, contact, password_hash) VALUES ($1, 'Requester', $2, 'x')`, [id, `${id}@test.example`]);
        const { rows } = await pool.query(
            `INSERT INTO core.organizations (name, type, address, lat, lng, status)
             VALUES ($1, 'hospital', '1 Test Street', 11.58, 104.92, 'verified') RETURNING id`,
            [`Hospital ${randomUUID()}`],
        );
        const headers = { Authorization: `Bearer ${jwt.sign({ sub: id }, JWT_SECRET)}`, 'Content-Type': 'application/json' };

        const created = await (await fetch(`${base}/requests`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ bloodType: 'A+', urgency: 'normal', unitsNeeded: 1, hospitalId: rows[0].id }),
        })).json();
        assert.equal(created.status, 'pending');

        const res = await fetch(`${base}/requests/${created.id}/cancel`, { method: 'POST', headers });
        assert.equal(res.status, 200);
        const cancelled = await res.json();
        assert.equal(cancelled.status, 'cancelled');
        assert.equal(cancelled.reachedStage, 'pending');
        assert.equal(cancelled.expiresAt, null);
    });
});
