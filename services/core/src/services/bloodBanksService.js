import { AppError } from '../utils/errors.js';
import { bankOpening } from '../utils/bankHours.js';
import { canDonate } from '../utils/blood.js';
import * as bloodBanksRepository from '../repositories/bloodBanksRepository.js';
import * as requestsRepository from '../repositories/requestsRepository.js';
import * as responsesRepository from '../repositories/responsesRepository.js';
import { loadViewer, viewerLocation } from './viewerService.js';

// The BloodBank shape in api.md.
function toBloodBank(row) {
    const { openNow, label } = bankOpening(row.hours);
    return {
        id: row.id,
        name: row.name,
        address: row.address,
        lat: row.lat,
        lng: row.lng,
        partner: row.partner,
        organizationId: row.org_id,
        openNow,
        hours: label,
        distanceKm: row.distance_km === null ? null : Math.round(row.distance_km * 10) / 10,
    };
}

export async function listBloodBanks(userId, { search, ...coords }) {
    const viewer = await loadViewer(userId);
    return (await bloodBanksRepository.search(viewerLocation(viewer, coords), search)).map(toBloodBank);
}

// An open request here that this donor could give to, so they can donate for it instead (domain-rules.md, Walk-in).
async function findMatchingRequest(viewer, orgId) {
    const profile = viewer.donorProfile;
    if (!profile || !orgId) return null;
    const [requests, responses] = await Promise.all([
        requestsRepository.findOpenForHospital(orgId),
        responsesRepository.listForDonor(viewer.id),
    ]);
    const active = new Set(responses.filter((r) => ['awaiting', 'confirmed'].includes(r.status)).map((r) => r.request_id));
    const match = requests.find(
        (r) => r.owner_user_id !== viewer.id && !active.has(r.id) && canDonate(profile.blood_type, r.blood_type),
    );
    return match ? { id: match.id, bloodType: match.blood_type, urgency: match.urgency, unitsNeeded: match.units_needed } : null;
}

export async function getBloodBank(userId, id, coords) {
    const viewer = await loadViewer(userId);
    const row = await bloodBanksRepository.findById(id, viewerLocation(viewer, coords));
    if (!row) throw new AppError(404, 'BLOOD_BANK_NOT_FOUND', 'This blood bank does not exist.');
    return {
        ...toBloodBank(row),
        matchingRequest: row.partner ? await findMatchingRequest(viewer, row.org_id) : null,
    };
}
