import { compatibleDonorTypes, compatibleRecipientTypes } from '../utils/blood.js';
import { lastEligibleDonationDate } from '../utils/eligibility.js';
import * as matchingRepository from '../repositories/matchingRepository.js';
import * as donorProfilesRepository from '../repositories/donorProfilesRepository.js';
import { inboxChanged } from '../socket/events.js';

// Donors farther than this from the hospital are not alerted (domain-rules.md, default).
export const ALERT_RADIUS_KM = 10;

// Alerts every matching donor not alerted yet: on the website, and on Telegram when linked. Returns how many.
// Called after the request is saved as verified; a failure here must never undo the request (backend-guide.md).
export async function alertMatchingDonors(request) {
    try {
        const alerted = await matchingRepository.alertMatchingDonors(request.id, {
            donorTypes: compatibleDonorTypes(request.blood_type),
            radiusKm: ALERT_RADIUS_KM,
            lastDonationOnOrBefore: lastEligibleDonationDate(),
        });
        inboxChanged(alerted);
        return alerted.length;
    } catch (err) {
        console.error(`Matching failed for request ${request.id}:`, err.message);
        return 0;
    }
}

// A donor just became reachable: they saved a location, turned availability on, or connected Telegram. Matching runs
// once, when a request is verified, so without this they would never hear about requests already open (domain-rules.md,
// Donor eligibility and matching). Never throws: the profile or link was saved either way.
export async function catchUpDonor(userId) {
    try {
        const profile = await donorProfilesRepository.findDonorProfile(userId);
        if (!profile?.available || profile.lat == null) return { newAlerts: 0, telegramQueued: 0 };
        const result = await matchingRepository.alertDonorForOpenRequests(userId, {
            recipientTypes: compatibleRecipientTypes(profile.blood_type),
            radiusKm: ALERT_RADIUS_KM,
            lastDonationOnOrBefore: lastEligibleDonationDate(),
        });
        if (result.newAlerts > 0) inboxChanged([userId]);
        return result;
    } catch (err) {
        console.error(`Catching up donor ${userId} failed:`, err.message);
        return { newAlerts: 0, telegramQueued: 0 };
    }
}
