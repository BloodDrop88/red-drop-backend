import { compatibleDonorTypes } from '../utils/blood.js';
import { lastEligibleDonationDate } from '../utils/eligibility.js';
import * as matchingRepository from '../repositories/matchingRepository.js';

// Donors farther than this from the hospital are not alerted (domain-rules.md, default).
export const ALERT_RADIUS_KM = 10;

// Queues a Telegram alert for every matching donor not alerted yet. Returns how many were queued.
// Called after the request is saved as verified; a failure here must never undo the request (backend-guide.md).
export async function alertMatchingDonors(request) {
    try {
        return await matchingRepository.alertMatchingDonors(request.id, {
            donorTypes: compatibleDonorTypes(request.blood_type),
            radiusKm: ALERT_RADIUS_KM,
            lastDonationOnOrBefore: lastEligibleDonationDate(),
        });
    } catch (err) {
        console.error(`Matching failed for request ${request.id}:`, err.message);
        return 0;
    }
}
