import { compatibleDonorTypes } from '../utils/blood.js';
import { lastEligibleDonationDate } from '../utils/eligibility.js';
import * as matchingRepository from '../repositories/matchingRepository.js';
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
