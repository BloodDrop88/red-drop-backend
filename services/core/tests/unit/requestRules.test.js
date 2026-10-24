import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, fromStatesFor, REQUEST_STATUSES } from '../../src/utils/requestRules.js';

// The transition table in domain-rules.md, written out pair by pair.
const ALLOWED = new Set([
    'pending>verified',
    'pending>rejected',
    'pending>cancelled',
    'verified>responding',
    'verified>fulfilled',
    'verified>cancelled',
    'verified>expired',
    'responding>verified',
    'responding>fulfilled',
    'responding>cancelled',
    'responding>expired',
]);

test('every status pair matches the domain rules', () => {
    for (const from of REQUEST_STATUSES) {
        for (const to of REQUEST_STATUSES) {
            assert.equal(canTransition(from, to), ALLOWED.has(`${from}>${to}`), `${from} -> ${to}`);
        }
    }
});

test('closed statuses are final', () => {
    for (const from of ['fulfilled', 'rejected', 'cancelled', 'expired']) {
        for (const to of REQUEST_STATUSES) assert.equal(canTransition(from, to), false, `${from} -> ${to}`);
    }
});

test('guarded updates use the right starting statuses', () => {
    assert.deepEqual(fromStatesFor('cancelled'), ['pending', 'verified', 'responding']);
    assert.deepEqual(fromStatesFor('verified'), ['pending', 'responding']);
    assert.deepEqual(fromStatesFor('rejected'), ['pending']);
    assert.deepEqual(fromStatesFor('expired'), ['verified', 'responding']);
});
