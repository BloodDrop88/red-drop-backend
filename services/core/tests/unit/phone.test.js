import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone } from '../../src/utils/phone.js';

test('every common way of writing a Cambodian number is the same number', () => {
    for (const raw of ['012 345 678', '012345678', '+855 12 345 678', '+85512345678', '855 12 345 678', '+855 012 345 678']) {
        assert.equal(normalizePhone(raw), '+85512345678', raw);
    }
});

test('landlines are accepted', () => {
    assert.equal(normalizePhone('+855 23 426 948'), '+85523426948');
});

test('anything else is refused', () => {
    for (const raw of ['', 'hello', '12345', '+1 202 555 0100']) assert.equal(normalizePhone(raw), null, raw);
});
