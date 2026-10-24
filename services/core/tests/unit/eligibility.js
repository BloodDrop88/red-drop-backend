import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eligibleFrom, isEligible, todayInCambodia } from '../../src/utils/eligibility.js';

test('never donated means eligible', () => {
    assert.equal(eligibleFrom(null), null);
    assert.equal(isEligible(null, '2026-10-24'), true);
});

test('eligible again 56 days after the last donation', () => {
    assert.equal(eligibleFrom('2026-07-10'), '2026-09-04');
    assert.equal(isEligible('2026-07-10', '2026-09-03'), false);
    assert.equal(isEligible('2026-07-10', '2026-09-04'), true);
});

test('cooling-off crosses a year end', () => {
    assert.equal(eligibleFrom('2026-12-01'), '2027-01-26');
});

test('today follows Cambodia time, not UTC', () => {
    // 18:00 UTC on 24 Oct is already 01:00 on 25 Oct in Phnom Penh.
    assert.equal(todayInCambodia(new Date('2026-10-24T18:00:00Z')), '2026-10-25');
});