import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankOpening } from '../../src/utils/bankHours.js';

const WEEKDAYS_ONLY = [null, ['07:00', '17:00'], ['07:00', '17:00'], ['07:00', '17:00'], ['07:00', '17:00'], ['07:00', '17:30'], null];
// Cambodia is UTC+7. 2 November 2026 is a Monday.
const at = (date, time) => new Date(`${date}T${time}:00+07:00`);

test('open during the day, and closing time is exclusive', () => {
    assert.deepEqual(bankOpening(WEEKDAYS_ONLY, at('2026-11-02', '09:00')), { openNow: true, label: 'Closes 5:00 PM' });
    assert.equal(bankOpening(WEEKDAYS_ONLY, at('2026-11-02', '16:59')).openNow, true);
    assert.equal(bankOpening(WEEKDAYS_ONLY, at('2026-11-02', '17:00')).openNow, false);
    assert.equal(bankOpening(WEEKDAYS_ONLY, at('2026-11-06', '09:00')).label, 'Closes 5:30 PM');
});

test('closed: says when it opens next', () => {
    assert.deepEqual(bankOpening(WEEKDAYS_ONLY, at('2026-11-02', '06:30')), { openNow: false, label: 'Opens 7:00 AM' });
    assert.equal(bankOpening(WEEKDAYS_ONLY, at('2026-11-02', '18:00')).label, 'Opens 7:00 AM Tuesday');
    assert.equal(bankOpening(WEEKDAYS_ONLY, at('2026-11-07', '10:00')).label, 'Opens 7:00 AM Monday');
});

test('it uses Cambodia time, whatever the server clock', () => {
    // 01:00 UTC on Monday is 08:00 in Phnom Penh.
    assert.equal(bankOpening(WEEKDAYS_ONLY, new Date('2026-11-02T01:00:00Z')).openNow, true);
});

test('unknown hours say so instead of guessing', () => {
    assert.deepEqual(bankOpening(null), { openNow: null, label: 'Hours not listed' });
    assert.deepEqual(bankOpening([null, null, null, null, null, null, null]), { openNow: null, label: 'Hours not listed' });
});
