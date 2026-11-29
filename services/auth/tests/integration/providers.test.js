import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { signTelegramLogin } from '../../src/utils/telegramLogin.js';

// Runs only with TEST_DATABASE_URL pointing at a throwaway database with the auth and core migrations applied, because
// it writes rows. It never falls back to DATABASE_URL, so a plain `npm test` cannot touch the shared database.
// Telegram goes through the API with data signed by a test bot token. Google and Facebook need their servers, so their
// part is tested from the profile the provider check returns (authService.loginWithProvider).
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'integration-test-secret-integration-test-secret';
const BOT_TOKEN = '123456789:integration-test-bot-token';

describe('log in with Google, Facebook or Telegram', { skip: TEST_DATABASE_URL ? false : 'set TEST_DATABASE_URL to run' }, () => {
    let pool;
    let server;
    let base;
    let authService;

    before(async () => {
        Object.assign(process.env, {
            DATABASE_URL: TEST_DATABASE_URL,
            JWT_SECRET,
            TELEGRAM_BOT_TOKEN: BOT_TOKEN,
            GOOGLE_CLIENT_ID: '',
            FACEBOOK_APP_ID: '',
            FACEBOOK_APP_SECRET: '',
        });
        ({ pool } = await import('../../src/config/db.js'));
        authService = await import('../../src/services/authService.js');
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

    let nextTelegramId = 7_000_000_000 + Math.floor(Math.random() * 1_000_000_000);

    function telegramLogin(fields = {}) {
        nextTelegramId += 1;
        return signTelegramLogin(
            { id: nextTelegramId, first_name: 'Sophea', last_name: 'Chan', auth_date: Math.floor(Date.now() / 1000), ...fields },
            BOT_TOKEN,
        );
    }

    function call(method, path, body, token) {
        return fetch(`${base}${path}`, {
            method,
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
    }

    async function errorCode(res) {
        return (await res.json()).error.code;
    }

    async function createPasswordUser(name = 'Before') {
        const id = randomUUID();
        const contact = `${id}@test.example`;
        await pool.query(
            'INSERT INTO identity.users (id, name, contact, password_hash) VALUES ($1, $2, $3, $4)',
            [id, name, contact, await bcrypt.hash('old-password', 4)],
        );
        return { id, contact };
    }

    function freshPhone() {
        return `0${Math.floor(10000000 + Math.random() * 89999999)}`;
    }

    // A Telegram sign-up all the way through: first tap, then the contact step.
    async function telegramSignup(fields) {
        const data = telegramLogin(fields);
        const first = await (await call('POST', '/telegram', data)).json();
        const res = await call('POST', '/social/complete', { signupToken: first.signupToken, name: first.name, contact: freshPhone() });
        return { data, res, body: await res.json() };
    }

    test('a new Telegram user is asked for a contact, with the name from Telegram', async () => {
        const res = await call('POST', '/telegram', telegramLogin({ first_name: '  Sophea ', last_name: 'Chan' }));
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.needsContact, true);
        assert.equal(body.name, 'Sophea Chan');
        assert.ok(body.signupToken);
        assert.equal(body.token, undefined);
    });

    test('finishing creates the account, and the next Telegram login opens it', async () => {
        const { data, res, body } = await telegramSignup();
        assert.equal(res.status, 201);
        assert.equal(body.isNew, true);
        assert.equal(body.user.name, 'Sophea Chan');
        assert.ok(body.token);

        const again = await call('POST', '/telegram', { ...data, auth_date: data.auth_date, hash: data.hash });
        assert.equal(again.status, 200);
        const second = await again.json();
        assert.equal(second.isNew, false);
        assert.equal(second.user.id, body.user.id);
    });

    test('the name can be corrected on the contact step', async () => {
        const first = await (await call('POST', '/telegram', telegramLogin())).json();
        const res = await call('POST', '/social/complete', { signupToken: first.signupToken, name: 'Sophea Chan Dara', contact: freshPhone() });
        assert.equal(res.status, 201);
        assert.equal((await res.json()).user.name, 'Sophea Chan Dara');
    });

    test('a later login never brings the provider\'s name back', async () => {
        const { data, body } = await telegramSignup();
        assert.equal((await call('PATCH', '/account', { name: 'My Own Name' }, body.token)).status, 200);
        const again = await (await call('POST', '/telegram', data)).json();
        assert.equal(again.user.name, 'My Own Name');
    });

    test('a contact someone already uses is refused on the contact step', async () => {
        const taken = await createPasswordUser();
        const first = await (await call('POST', '/telegram', telegramLogin())).json();
        const res = await call('POST', '/social/complete', { signupToken: first.signupToken, name: 'Sophea', contact: taken.contact });
        assert.equal(res.status, 409);
        assert.equal(await errorCode(res), 'CONTACT_TAKEN');
    });

    test('finishing twice logs in to the same account', async () => {
        const first = await (await call('POST', '/telegram', telegramLogin())).json();
        const one = await (await call('POST', '/social/complete', { signupToken: first.signupToken, name: 'Sophea', contact: freshPhone() })).json();
        const twoRes = await call('POST', '/social/complete', { signupToken: first.signupToken, name: 'Sophea', contact: freshPhone() });
        assert.equal(twoRes.status, 200);
        assert.equal((await twoRes.json()).user.id, one.user.id);
    });

    test('a forged or expired sign-up token is refused', async () => {
        const forged = await call('POST', '/social/complete', { signupToken: 'not-a-token', name: 'X', contact: freshPhone() });
        assert.equal(forged.status, 401);
        assert.equal(await errorCode(forged), 'SIGNUP_INVALID');

        const key = createHmac('sha256', JWT_SECRET).update('red-drop social signup').digest();
        const expiredToken = jwt.sign(
            { provider: 'telegram', pid: '1', exp: Math.floor(Date.now() / 1000) - 60 },
            key,
            { audience: 'social-signup' },
        );
        const expired = await call('POST', '/social/complete', { signupToken: expiredToken, name: 'X', contact: freshPhone() });
        assert.equal(expired.status, 410);
        assert.equal(await errorCode(expired), 'SIGNUP_EXPIRED');
    });

    test('a sign-up token is not a login token', async () => {
        const first = await (await call('POST', '/telegram', telegramLogin())).json();
        const res = await call('GET', '/account', undefined, first.signupToken);
        assert.equal(res.status, 401);
    });

    test('tampered Telegram data is refused', async () => {
        const data = telegramLogin();
        const res = await call('POST', '/telegram', { ...data, first_name: 'Someone else' });
        assert.equal(res.status, 401);
        assert.equal(await errorCode(res), 'TELEGRAM_LOGIN_INVALID');
    });

    test('someone who connected the bot logs in to that account with Telegram', async () => {
        const user = await createPasswordUser('Bot Linked');
        const data = telegramLogin({ first_name: 'Different' });
        await pool.query('INSERT INTO core.telegram_links (user_id, chat_id, username) VALUES ($1, $2, $3)', [user.id, data.id, 'linked']);

        const res = await call('POST', '/telegram', data);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.isNew, false);
        assert.equal(body.user.id, user.id);
        assert.equal(body.user.name, 'Bot Linked');

        const { rows } = await pool.query(
            `SELECT user_id FROM identity.user_identities WHERE provider = 'telegram' AND provider_user_id = $1`,
            [String(data.id)],
        );
        assert.equal(rows[0]?.user_id, user.id);
    });

    test('password login explains which button an account without a password uses', async () => {
        const first = await (await call('POST', '/telegram', telegramLogin())).json();
        const phone = freshPhone();
        await call('POST', '/social/complete', { signupToken: first.signupToken, name: 'Sophea', contact: phone });

        const res = await call('POST', '/login', { contact: phone, password: 'anything-at-all' });
        assert.equal(res.status, 401);
        const { error } = await res.json();
        assert.equal(error.code, 'PASSWORD_NOT_SET');
        assert.deepEqual(error.details.providers, ['telegram']);
        assert.match(error.message, /Telegram/);
    });

    test('an account without a password sets one without a current password, then needs it', async () => {
        const { body } = await telegramSignup();
        const account = await (await call('GET', '/account', undefined, body.token)).json();
        assert.equal(account.hasPassword, false);
        assert.deepEqual(account.providers, ['telegram']);

        const phone = freshPhone();
        const set = await call('PATCH', '/account', { contact: phone, newPassword: 'my-new-password' }, body.token);
        assert.equal(set.status, 200);
        assert.equal((await call('POST', '/login', { contact: phone, password: 'my-new-password' })).status, 200);
        assert.equal((await (await call('GET', '/account', undefined, body.token)).json()).hasPassword, true);

        const again = await call('PATCH', '/account', { newPassword: 'another-password' }, body.token);
        assert.equal(again.status, 422);
        assert.equal(await errorCode(again), 'WRONG_PASSWORD');
    });

    test('a verified Google email joins the account that uses it, keeping its name and password', async () => {
        const user = await createPasswordUser('Kept Name');
        const result = await authService.loginWithProvider({
            provider: 'google', providerUserId: randomUUID(), name: 'Google Name', contact: user.contact, contactVerified: true,
        });
        assert.equal(result.isNew, false);
        assert.equal(result.user.id, user.id);
        assert.equal(result.user.name, 'Kept Name');
        assert.equal((await call('POST', '/login', { contact: user.contact, password: 'old-password' })).status, 200);
    });

    test('a new Google user gets an account at once, with the Google name and email', async () => {
        const email = `${randomUUID()}@gmail.test`;
        const profile = { provider: 'google', providerUserId: randomUUID(), name: 'Dara Sok', contact: email, contactVerified: true };
        const result = await authService.loginWithProvider(profile);
        assert.equal(result.isNew, true);
        assert.equal(result.user.name, 'Dara Sok');
        assert.equal(result.user.contact, email);

        const again = await authService.loginWithProvider({ ...profile, name: 'Changed On Google' });
        assert.equal(again.isNew, false);
        assert.equal(again.user.id, result.user.id);
        assert.equal(again.user.name, 'Dara Sok');
    });

    test('a Facebook email already in use is not joined, because Facebook does not confirm it', async () => {
        const user = await createPasswordUser();
        await assert.rejects(
            authService.loginWithProvider({ provider: 'facebook', providerUserId: randomUUID(), name: 'FB', contact: user.contact, contactVerified: false }),
            (err) => err.code === 'ACCOUNT_EXISTS' && err.status === 409,
        );
    });

    test('a Facebook account without an email goes through the contact step', async () => {
        const result = await authService.loginWithProvider({
            provider: 'facebook', providerUserId: randomUUID(), name: 'Vanna Kim', contact: null, contactVerified: false,
        });
        assert.equal(result.needsContact, true);
        assert.equal(result.name, 'Vanna Kim');
    });

    test('a provider that is not set up answers 503', async () => {
        const res = await call('POST', '/google', { idToken: 'anything' });
        assert.equal(res.status, 503);
        assert.equal(await errorCode(res), 'PROVIDER_NOT_CONFIGURED');
    });
});
