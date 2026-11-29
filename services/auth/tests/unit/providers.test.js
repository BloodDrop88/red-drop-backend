import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { signTelegramLogin, verifyTelegramLogin } from '../../src/utils/telegramLogin.js';
import { cleanName } from '../../src/utils/names.js';

const BOT_TOKEN = '123456789:test-token-for-unit-tests';
const NOW = Date.UTC(2026, 10, 25, 3, 0, 0);
const nowSeconds = NOW / 1000;

function login(fields = {}) {
    return signTelegramLogin({ id: 987654321, first_name: 'Sophea', auth_date: nowSeconds - 60, ...fields }, BOT_TOKEN);
}

function codeOf(fn) {
    try {
        fn();
        return null;
    } catch (err) {
        return err.code;
    }
}

describe('Telegram login signature', () => {
    test('data signed with the bot token is accepted', () => {
        assert.equal(codeOf(() => verifyTelegramLogin(login({ last_name: 'Chan', username: 'sophea_c' }), BOT_TOKEN, NOW)), null);
    });

    test('digits sent as text are checked the same way', () => {
        const data = login();
        assert.equal(codeOf(() => verifyTelegramLogin({ ...data, id: String(data.id) }, BOT_TOKEN, NOW)), null);
    });

    test('a changed field breaks the signature', () => {
        const data = login();
        assert.equal(codeOf(() => verifyTelegramLogin({ ...data, id: 111 }, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_INVALID');
        assert.equal(codeOf(() => verifyTelegramLogin({ ...data, first_name: 'Dara' }, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_INVALID');
    });

    test('an added or removed field breaks the signature', () => {
        const data = login({ username: 'sophea_c' });
        assert.equal(codeOf(() => verifyTelegramLogin({ ...data, extra: 'x' }, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_INVALID');
        const { username, ...withoutUsername } = data;
        assert.ok(username);
        assert.equal(codeOf(() => verifyTelegramLogin(withoutUsername, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_INVALID');
    });

    test('another bot\'s token does not match', () => {
        assert.equal(codeOf(() => verifyTelegramLogin(login(), '999:other-bot', NOW)), 'TELEGRAM_LOGIN_INVALID');
    });

    test('a missing or malformed hash is refused', () => {
        const { hash, ...noHash } = login();
        assert.ok(hash);
        assert.equal(codeOf(() => verifyTelegramLogin(noHash, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_INVALID');
        assert.equal(codeOf(() => verifyTelegramLogin({ ...noHash, hash: 'abc' }, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_INVALID');
    });

    test('a login older than a day is refused, as is one far in the future', () => {
        const old = login({ auth_date: nowSeconds - 24 * 60 * 60 - 1 });
        assert.equal(codeOf(() => verifyTelegramLogin(old, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_EXPIRED');
        const future = login({ auth_date: nowSeconds + 10 * 60 });
        assert.equal(codeOf(() => verifyTelegramLogin(future, BOT_TOKEN, NOW)), 'TELEGRAM_LOGIN_EXPIRED');
        const slightlyAhead = login({ auth_date: nowSeconds + 60 });
        assert.equal(codeOf(() => verifyTelegramLogin(slightlyAhead, BOT_TOKEN, NOW)), null);
    });
});

describe('names from a provider', () => {
    test('spaces are tidied', () => {
        assert.equal(cleanName('  Sophea   Chan '), 'Sophea Chan');
    });

    test('the first candidate with text wins', () => {
        assert.equal(cleanName('', '   ', null, undefined, 'sophea_c'), 'sophea_c');
        assert.equal(cleanName('Sophea ', 'sophea_c'), 'Sophea');
    });

    test('nothing usable gives null', () => {
        assert.equal(cleanName(), null);
        assert.equal(cleanName('', ' ', null), null);
    });

    test('Khmer and emoji are kept', () => {
        assert.equal(cleanName('សុភា ចាន់'), 'សុភា ចាន់');
        assert.equal(cleanName('Sophea 🌸'), 'Sophea 🌸');
    });

    test('long names are cut to 100 characters without splitting an emoji', () => {
        assert.equal(cleanName('a'.repeat(150)).length, 100);
        const name = cleanName(`${'a'.repeat(99)}🌸🌸`);
        assert.equal(name, 'a'.repeat(99));
        assert.ok(name.length <= 100);
    });
});
