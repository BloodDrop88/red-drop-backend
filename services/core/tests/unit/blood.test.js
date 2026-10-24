import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLOOD_TYPES, canDonate, compatibleDonorTypes } from '../../src/utils/blood.js';

// Independent check of the table: a donor's ABO antigens must all be present in the recipient,
// and an Rh+ donor can only give to an Rh+ recipient.
function expected(donor, recipient) {
    const antigens = (type) => type.replace(/[+-]/, '').replace('O', '');
    const aboOk = [...antigens(donor)].every((antigen) => antigens(recipient).includes(antigen));
    const rhOk = donor.endsWith('-') || recipient.endsWith('+');
    return aboOk && rhOk;
}

test('all 64 donor and recipient pairs follow ABO and Rh rules', () => {
    for (const donor of BLOOD_TYPES) {
        for (const recipient of BLOOD_TYPES) {
            assert.equal(canDonate(donor, recipient), expected(donor, recipient), `${donor} -> ${recipient}`);
        }
    }
});

test('O- is the universal donor and AB+ the universal recipient', () => {
    assert.deepEqual(BLOOD_TYPES.filter((r) => canDonate('O-', r)).sort(), [...BLOOD_TYPES].sort());
    assert.deepEqual(compatibleDonorTypes('AB+').sort(), [...BLOOD_TYPES].sort());
});

test('who can give to an O+ patient', () => {
    assert.deepEqual(compatibleDonorTypes('O+').sort(), ['O+', 'O-']);
});

test('unknown types are never compatible', () => {
    assert.equal(canDonate('X', 'A+'), false);
});
