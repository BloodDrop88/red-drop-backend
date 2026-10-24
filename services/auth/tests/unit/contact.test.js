import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeContact } from '../../src/utils/contact.js';

test('every common way of writing one Cambodian number gives the same result', () => {
    const forms = [
        '012 345 678',
        '012345678',
        '012-345-678',
        '+855 12 345 678',
        '+85512345678',
        '85512345678',
        '+855 012 345 678',
        '+855012345678',
        '855 012 345 678',
        '(+855) 12 345 678',
    ];
    for (const form of forms) {
        assert.equal(normalizeContact(form), '+85512345678', form);
    }
});

test('9-digit mobile numbers work too', () => {
    assert.equal(normalizeContact('097 123 4567'), '+855971234567');
    assert.equal(normalizeContact('+855 097 123 4567'), '+855971234567');
});

test('emails are trimmed and lowercased', () => {
    assert.equal(normalizeContact('  Sophea@Gmail.com '), 'sophea@gmail.com');
});

test('invalid contacts are rejected', () => {
    for (const bad of ['', 'hello', '12345', '+1 555 123 4567', '012 34', 'sophea@', '+855']) {
        assert.equal(normalizeContact(bad), null, bad);
    }
});