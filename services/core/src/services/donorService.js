import { AppError } from '../utils/errors.js';
import { eligibleFrom, isEligible } from '../utils/eligibility.js';
import * as donorProfilesRepository from '../repositories/donorProfilesRepository.js';
import { catchUpDonor } from './matchingService.js';

// Saving a location (or a first profile) can make a donor reachable: alert them about matching requests open now.
export async function saveDonorProfile(userId, input) {
    await donorProfilesRepository.upsertDonorProfile(userId, input);
    await catchUpDonor(userId);
}

export async function setAvailability(userId, available) {
    const profile = await donorProfilesRepository.findDonorProfile(userId);
    if (!profile) {
        throw new AppError(404, 'DONOR_PROFILE_MISSING', 'Set up your donor profile first.');
    }
    // A donor in cooling-off cannot switch back on; the backend sets them available again when eligible.
    if (available && !isEligible(profile.last_donation_date)) {
        const from = eligibleFrom(profile.last_donation_date);
        throw new AppError(422, 'COOLING_OFF', `You can donate again from ${from}.`, { eligibleFrom: from });
    }
    await donorProfilesRepository.setAvailable(userId, available);
    if (available) await catchUpDonor(userId);
}