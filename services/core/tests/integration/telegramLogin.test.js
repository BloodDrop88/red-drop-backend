import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { signTelegramLogin } from '../../src/utils/telegramLogin.js';

// Runs only with TEST_DATABASE_URL pointing at a throwaway, already migrated database, because it writes rows.
// It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';
const BOT_TOKEN = '123456789:integration-test-bot-token';

describe('turning on alerts from a Telegram login', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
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
            TELEGRAM_BOT_TOKEN: BOT_TOKEN,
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

    async function createUser() {
        const id = randomUUID();
        await pool.query(
            `INSERT INTO identity.users (id, name, contact, password_hash) VALUES ($1, 'Sophea Chan', $2, NULL)`,
            [id, `${id}@test.example`],
        );
        return { id, token: jwt.sign({ sub: id }, JWT_SECRET, { algorithm: 'HS256' }) };
    }

    let nextId = 8_000_000_000 + Math.floor(Math.random() * 1_000_000_000);
    function telegramLogin(fields = {}) {
        nextId += 1;
        return signTelegramLogin(
            { id: nextId, first_name: 'Sophea', username: 'sophea_c', auth_date: Math.floor(Date.now() / 1000), ...fields },
            BOT_TOKEN,
        );
    }

    function link(token, body) {
        return fetch(`${base}/me/telegram/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
        });
    }

    test('signed login data links the chat and /me shows it', async () => {
        const user = await createUser();
        const data = telegramLogin();
        const res = await link(user.token, data);
        assert.equal(res.status, 200);
        assert.deepEqual((await res.json()).telegram, { linked: true, username: 'sophea_c' });

        const { rows } = await pool.query('SELECT chat_id FROM core.telegram_links WHERE user_id = $1', [user.id]);
        assert.equal(rows[0].chat_id, String(data.id));
    });

    test('tampered data is refused and links nothing', async () => {
        const user = await createUser();
        const res = await link(user.token, { ...telegramLogin(), id: 1 });
        assert.equal(res.status, 401);
        assert.equal((await res.json()).error.code, 'TELEGRAM_LOGIN_INVALID');
        const { rowCount } = await pool.query('SELECT 1 FROM core.telegram_links WHERE user_id = $1', [user.id]);
        assert.equal(rowCount, 0);
    });

    test('a link ticket from the Telegram app login links that chat', async () => {
        const user = await createUser();
        const { createHmac } = await import('node:crypto');
        const key = createHmac('sha256', JWT_SECRET).update('red-drop telegram link').digest();
        const chatId = String(nextId + 500);
        const ticket = jwt.sign({ chatId, username: 'app_user' }, key, { audience: 'telegram-link', expiresIn: '15m' });
        const res = await link(user.token, { ticket });
        assert.equal(res.status, 200);
        assert.deepEqual((await res.json()).telegram, { linked: true, username: 'app_user' });

        const forged = await link((await createUser()).token, { ticket: jwt.sign({ chatId: '1' }, JWT_SECRET, { audience: 'telegram-link' }) });
        assert.equal(forged.status, 401);
        assert.equal((await forged.json()).error.code, 'TELEGRAM_LINK_TICKET_INVALID');
    });

    test('someone must be signed in', async () => {
        const res = await fetch(`${base}/me/telegram/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(telegramLogin()),
        });
        assert.equal(res.status, 401);
    });
});
