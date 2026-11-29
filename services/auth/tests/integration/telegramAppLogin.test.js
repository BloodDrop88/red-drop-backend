import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

// Runs only with TEST_DATABASE_URL pointing at a throwaway database with the auth and core migrations applied.
// The bot's part is played by calling the bot endpoints with the bot secret, as the bot does.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';
const BOT_SECRET = 'integration-bot-secret';

describe('logging in through the Telegram app', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
    let pool;
    let server;
    let base;

    before(async () => {
        Object.assign(process.env, {
            DATABASE_URL: TEST_DATABASE_URL,
            JWT_SECRET,
            BOT_SHARED_SECRET: BOT_SECRET,
            TELEGRAM_BOT_USERNAME: 'RedDropTest_bot',
        });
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

    async function post(path, body, headers = {}) {
        const res = await fetch(`${base}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body ?? {}),
        });
        return { status: res.status, body: await res.json() };
    }
    const bot = (path, body) => post(path, body, { 'X-Bot-Secret': BOT_SECRET });

    let nextTelegramId = 9_000_000_000 + Math.floor(Math.random() * 100_000_000);

    async function start() {
        const res = await post('/telegram/app-login');
        assert.equal(res.status, 201);
        return { ...res.body, token: res.body.deepLink.split('start=login_')[1] };
    }
    const poll = (login, secret = login.pollSecret) => post('/telegram/app-login/poll', { loginId: login.loginId, pollSecret: secret });
    function tapStart(login, chatId = String(++nextTelegramId), extra = {}) {
        return bot('/bot/telegram-login', { token: login.token, chatId, username: 'sophea_app', firstName: 'Sophea', lastName: 'Chan', ...extra });
    }
    const answer = (loginId, chatId, approve) => bot('/bot/telegram-login/answer', { loginId, chatId, approve });

    test('start gives a deep link to the bot, a two-digit code and a secret', async () => {
        const login = await start();
        assert.match(login.deepLink, /^https:\/\/t\.me\/RedDropTest_bot\?start=login_[A-Za-z0-9_-]{32}$/);
        assert.match(login.code, /^\d{2}$/);
        assert.ok(login.pollSecret.length >= 32);
        assert.equal((await poll(login)).body.status, 'waiting');
    });

    test('Start, then Yes: a new person gets the contact step, with the Telegram name and a link ticket', async () => {
        const login = await start();
        const chatId = String(++nextTelegramId);
        const asked = await tapStart(login, chatId);
        assert.equal(asked.status, 200);
        assert.equal(asked.body.loginId, login.loginId);
        assert.equal(asked.body.code, login.code);
        assert.equal((await poll(login)).body.status, 'asked');

        assert.deepEqual((await answer(login.loginId, chatId, true)).body, { status: 'approved', phoneSaved: false });
        const done = await poll(login);
        assert.equal(done.status, 200);
        assert.equal(done.body.status, 'approved');
        assert.equal(done.body.needsContact, true);
        assert.equal(done.body.name, 'Sophea Chan');

        const key = createHmac('sha256', JWT_SECRET).update('red-drop telegram link').digest();
        const ticket = jwt.verify(done.body.telegramLinkTicket, key, { audience: 'telegram-link' });
        assert.equal(ticket.chatId, chatId);
        assert.equal(ticket.username, 'sophea_app');

        // Collected once only.
        const again = await poll(login);
        assert.equal(again.status, 410);
        assert.equal(again.body.error.code, 'TELEGRAM_LOGIN_USED');

        // Finishing the sign-up makes the account; the same Telegram account then logs straight in.
        const created = await post('/social/complete', {
            signupToken: done.body.signupToken, name: 'Sophea Chan', contact: `0${Math.floor(10000000 + Math.random() * 89999999)}`,
        });
        assert.equal(created.status, 201);
        const second = await start();
        await tapStart(second, chatId);
        await answer(second.loginId, chatId, true);
        const back = await poll(second);
        assert.equal(back.body.isNew, false);
        assert.equal(back.body.user.id, created.body.user.id);
        assert.ok(back.body.token);
    });

    test('someone who connected the bot logs in to that account', async () => {
        const id = randomUUID();
        await pool.query(`INSERT INTO identity.users (id, name, contact, password_hash) VALUES ($1, 'Linked Before', $2, 'x')`, [id, `${id}@test.example`]);
        const chatId = String(++nextTelegramId);
        await pool.query('INSERT INTO core.telegram_links (user_id, chat_id) VALUES ($1, $2)', [id, chatId]);

        const login = await start();
        await tapStart(login, chatId);
        await answer(login.loginId, chatId, true);
        const done = await poll(login);
        assert.equal(done.body.user.id, id);
        assert.equal(done.body.user.name, 'Linked Before');
    });

    test('No ends it, and nobody is logged in', async () => {
        const login = await start();
        const chatId = String(++nextTelegramId);
        await tapStart(login, chatId);
        assert.deepEqual((await answer(login.loginId, chatId, false)).body, { status: 'declined', phoneSaved: false });
        const res = await poll(login);
        assert.deepEqual(res.body, { status: 'declined' });
        assert.equal((await answer(login.loginId, chatId, true)).status, 410);
    });

    test('only the Telegram account that tapped Start can answer, and a link works for one account', async () => {
        const login = await start();
        const chatId = String(++nextTelegramId);
        await tapStart(login, chatId);
        const stranger = String(++nextTelegramId);
        assert.equal((await answer(login.loginId, stranger, true)).status, 410);
        assert.equal((await tapStart(login, stranger)).status, 410);
        // The same person tapping Start again is just asked again.
        assert.equal((await tapStart(login, chatId)).status, 200);
        assert.equal((await poll(login)).body.status, 'asked');
    });

    test('a wrong secret cannot see or collect the login', async () => {
        const login = await start();
        const chatId = String(++nextTelegramId);
        await tapStart(login, chatId);
        await answer(login.loginId, chatId, true);
        const wrong = await poll(login, 'not-the-secret');
        assert.equal(wrong.status, 404);
        assert.equal((await poll({ loginId: randomUUID(), pollSecret: login.pollSecret })).status, 404);
        // The real one still collects it.
        assert.equal((await poll(login)).body.status, 'approved');
    });

    test('an old link has expired, for the bot and for the website', async () => {
        const login = await start();
        await pool.query(`UPDATE identity.telegram_logins SET expires_at = now() - interval '1 second' WHERE id = $1`, [login.loginId]);
        const late = await tapStart(login);
        assert.equal(late.status, 410);
        assert.equal(late.body.error.code, 'LOGIN_LINK_INVALID');
        assert.deepEqual((await poll(login)).body, { status: 'expired' });
    });

    const freshPhone = () => `855${Math.floor(10000000 + Math.random() * 89999999)}`;

    test('a new person shares their Telegram phone number: the account is made with it, no contact step', async () => {
        const login = await start();
        const chatId = String(++nextTelegramId);
        const asked = await tapStart(login, chatId);
        assert.equal(asked.body.needsPhone, true);

        const phone = freshPhone();
        // From the bot's keyboard: no loginId, the chat's open question is answered.
        const shared = await bot('/bot/telegram-login/answer', { chatId, approve: true, phone, contactUserId: chatId });
        assert.deepEqual(shared.body, { status: 'approved', phoneSaved: true });

        const done = await poll(login);
        assert.equal(done.body.isNew, true);
        assert.equal(done.body.needsContact, undefined);
        assert.equal(done.body.user.contact, `+${phone}`);
        assert.equal(done.body.user.name, 'Sophea Chan');
        assert.ok(done.body.token && done.body.telegramLinkTicket);

        // Next time Red Drop knows them: plain Yes and No.
        const again = await start();
        assert.equal((await tapStart(again, chatId)).body.needsPhone, false);
    });

    test('a shared phone number that already has an account joins it', async () => {
        const id = randomUUID();
        const phone = freshPhone();
        await pool.query(`INSERT INTO identity.users (id, name, contact, password_hash) VALUES ($1, 'Phone Owner', $2, 'x')`, [id, `+${phone}`]);
        const login = await start();
        const chatId = String(++nextTelegramId);
        await tapStart(login, chatId);
        await bot('/bot/telegram-login/answer', { chatId, approve: true, phone: `+${phone}`, contactUserId: chatId });
        const done = await poll(login);
        assert.equal(done.body.isNew, false);
        assert.equal(done.body.user.id, id);
        assert.equal(done.body.user.name, 'Phone Owner');
    });

    test('a number from outside Cambodia is not kept, so the website asks for a contact', async () => {
        const login = await start();
        const chatId = String(++nextTelegramId);
        await tapStart(login, chatId);
        const shared = await bot('/bot/telegram-login/answer', { chatId, approve: true, phone: '14155550100', contactUserId: chatId });
        assert.deepEqual(shared.body, { status: 'approved', phoneSaved: false });
        assert.equal((await poll(login)).body.needsContact, true);
    });

    test('only your own contact counts', async () => {
        const login = await start();
        const chatId = String(++nextTelegramId);
        await tapStart(login, chatId);
        const other = await bot('/bot/telegram-login/answer', { chatId, approve: true, phone: freshPhone(), contactUserId: '1' });
        assert.equal(other.status, 422);
        assert.equal(other.body.error.code, 'NOT_OWN_PHONE');
        assert.equal((await poll(login)).body.status, 'asked');
    });

    test('the bot endpoints need the bot secret', async () => {
        const login = await start();
        const res = await post('/bot/telegram-login', { token: login.token, chatId: '123' });
        assert.equal(res.status, 401);
        assert.equal(res.body.error.code, 'BOT_SECRET_INVALID');
        const wrong = await post('/bot/telegram-login', { token: login.token, chatId: '123' }, { 'X-Bot-Secret': 'nope' });
        assert.equal(wrong.status, 401);
    });
});
