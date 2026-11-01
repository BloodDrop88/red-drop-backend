import { env } from '../config/env.js';
import { withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { canDonate } from '../utils/blood.js';
import { eligibleFrom, isEligible, todayInCambodia } from '../utils/eligibility.js';
import { OPEN_STATUSES } from '../utils/requestRules.js';
import * as responsesRepository from '../repositories/responsesRepository.js';
import * as requestsRepository from '../repositories/requestsRepository.js';
import { loadViewer } from './viewerService.js';
import { alertMatchingDonors } from './matchingService.js';
import { cancelWaiting, notifyUser } from './notificationsService.js';
import { meChanged, requestChanged } from '../socket/events.js';

const NO_LOCATION = { lat: null, lng: null };

// The Response shape in api.md. Requesters see a donor's name and blood type only, never contact details.
export function toResponse(row) {
    return {
        id: row.id,
        requestId: row.request_id,
        status: row.status,
        donor: { name: row.donor_name, bloodType: row.donor_blood_type },
        respondedAt: row.responded_at,
        confirmedAt: row.confirmed_at,
        confirmedBy: row.confirmed_by_name ?? null,
    };
}

function firstName(name) {
    return name.split(' ')[0];
}

// The requester, an active member of the requester's organization, or a platform admin. Never the donor.
function assertCanConfirm(viewer, response) {
    if (response.donor_user_id === viewer.id) {
        throw new AppError(403, 'DONOR_CANNOT_CONFIRM', 'A donor cannot confirm their own donation.');
    }
    const isOwner = response.owner_user_id === viewer.id;
    const isOwnerOrg = response.owner_org_id !== null && response.owner_org_id === viewer.orgId;
    if (!isOwner && !isOwnerOrg && !viewer.isAdmin) {
        throw new AppError(403, 'FORBIDDEN', 'Only the requester, their hospital or an admin can confirm this donation.');
    }
}

function canSeeResponses(viewer, request) {
    return (
        request.owner_user_id === viewer.id ||
        (request.owner_org_id !== null && request.owner_org_id === viewer.orgId) ||
        viewer.isAdmin
    );
}

// Inside the same transaction as a response change: recompute the request's status from its responses
// (backend-guide.md, syncRequestStatus). Returns the donors whose responses were voided, so they can be told.
async function syncRequestStatus(client, request) {
    if (!OPEN_STATUSES.includes(request.status)) return [];
    const { confirmed, active } = await responsesRepository.countForRequest(client, request.id);

    if (confirmed >= request.units_needed) {
        await requestsRepository.setOpenStatus(client, request.id, 'fulfilled');
        return responsesRepository.voidAwaiting(client, request.id);
    }
    if (active > 0 && request.status === 'verified') await requestsRepository.setOpenStatus(client, request.id, 'responding');
    if (active === 0 && request.status === 'responding') await requestsRepository.setOpenStatus(client, request.id, 'verified');
    return [];
}

// The response no longer waits for a "Did you receive?" answer, so withdraw any reminder still queued for it.
function cancelPrompts(responseId) {
    return cancelWaiting('confirm_prompt', { responseId });
}

function tellVoided(voided, request, reason) {
    return Promise.all(
        voided.map((r) => {
            cancelPrompts(r.id);
            return notifyUser(r.donor_user_id, 'request_closed', {
                requestId: request.id,
                hospital: request.hospital_name,
                reason,
            });
        }),
    );
}

export async function respond(userId, requestId) {
    const viewer = await loadViewer(userId);
    if (viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Platform admins review requests and cannot respond to them.');

    const profile = viewer.donorProfile;
    if (!profile) throw new AppError(422, 'DONOR_PROFILE_MISSING', 'Set up your donor profile before responding.');
    if (!isEligible(profile.last_donation_date)) {
        const from = eligibleFrom(profile.last_donation_date);
        throw new AppError(422, 'COOLING_OFF', `You can donate again from ${from}.`, { eligibleFrom: from });
    }
    if (!profile.available) {
        throw new AppError(422, 'NOT_AVAILABLE', 'Turn on Available to donate before responding.');
    }

    const response = await withTransaction(async (client) => {
        const request = await requestsRepository.lockForUpdate(client, requestId);
        if (!request) throw new AppError(404, 'REQUEST_NOT_FOUND', 'This request does not exist.');
        if (!OPEN_STATUSES.includes(request.status) || new Date(request.expires_at) <= new Date()) {
            throw new AppError(409, 'REQUEST_NOT_OPEN', 'This request is no longer open.', { status: request.status });
        }
        if (request.owner_user_id === viewer.id) {
            throw new AppError(403, 'FORBIDDEN', 'You cannot respond to your own request.');
        }
        if (!canDonate(profile.blood_type, request.blood_type)) {
            throw new AppError(
                422,
                'NOT_COMPATIBLE',
                `Your blood type (${profile.blood_type}) cannot donate for ${request.blood_type}.`,
            );
        }

        let row;
        try {
            row = await responsesRepository.insert(client, { requestId, donorUserId: viewer.id });
        } catch (err) {
            if (err.code === '23505') {
                throw new AppError(409, 'ALREADY_RESPONDED', 'You have already responded to this request.');
            }
            throw err;
        }
        await syncRequestStatus(client, request);
        return row;
    });

    // Messages go out after the transaction, so a slow or failed notification never undoes the response.
    const request = await requestsRepository.findById(requestId, NO_LOCATION);
    const full = await responsesRepository.findById(response.id);
    await Promise.all([
        notifyUser(request.owner_user_id, 'donor_coming', {
            requestId,
            donorFirstName: firstName(full.donor_name),
            bloodType: full.donor_blood_type,
            hospital: request.hospital_name,
        }),
        notifyUser(viewer.id, 'arrival_details', {
            requestId,
            hospital: request.hospital_name,
            address: request.hospital_address,
            phone: request.hospital_phone,
            lat: request.hospital_lat,
            lng: request.hospital_lng,
        }),
        notifyUser(
            request.owner_user_id,
            'confirm_prompt',
            { requestId, responseId: response.id, donorFirstName: firstName(full.donor_name), hospital: request.hospital_name },
            env.CONFIRM_PROMPT_DELAY_MINUTES,
        ),
    ]);
    await requestChanged(requestId);
    return toResponse(full);
}

export async function withdraw(userId, responseId) {
    const viewer = await loadViewer(userId);
    const response = await responsesRepository.findById(responseId);
    if (!response || response.donor_user_id !== viewer.id) {
        throw new AppError(404, 'RESPONSE_NOT_FOUND', 'This response does not exist.');
    }

    await withTransaction(async (client) => {
        const request = await requestsRepository.lockForUpdate(client, response.request_id);
        const changed = await responsesRepository.closeAwaiting(client, responseId, 'withdrawn');
        if (!changed) {
            throw new AppError(409, 'INVALID_TRANSITION', `This response is already ${response.status}.`, {
                status: response.status,
            });
        }
        await syncRequestStatus(client, request);
    });

    cancelPrompts(responseId);
    // Units may be short again, so donors who became eligible or available since the first alert are alerted.
    const request = await requestsRepository.findById(response.request_id, NO_LOCATION);
    if (OPEN_STATUSES.includes(request.status)) await alertMatchingDonors(request);
    await requestChanged(request.id);
    return toResponse(await responsesRepository.findById(responseId));
}

// Used by the website's "Yes, received" and by the bot's button.
export async function confirm(userId, responseId) {
    const viewer = await loadViewer(userId);
    const response = await responsesRepository.findById(responseId);
    if (!response) throw new AppError(404, 'RESPONSE_NOT_FOUND', 'This response does not exist.');
    assertCanConfirm(viewer, response);

    const voided = await withTransaction(async (client) => {
        // Lock the request first, so two confirmations cannot push it past the units it needs (backend-guide.md).
        const request = await requestsRepository.lockForUpdate(client, response.request_id);
        const changed = await responsesRepository.closeAwaiting(client, responseId, 'confirmed', {
            confirmedBy: viewer.id,
        });
        if (!changed) {
            const current = await responsesRepository.findById(responseId);
            throw new AppError(409, 'INVALID_TRANSITION', `This response is already ${current.status}.`, {
                status: current.status,
                handledBy: current.confirmed_by_name ?? null,
            });
        }
        await responsesRepository.creditDonor(client, { donorUserId: response.donor_user_id, donationDate: todayInCambodia() });
        await responsesRepository.logDonation(client, {
            orgId: request.hospital_org_id,
            donorUserId: response.donor_user_id,
            sourceId: response.id,
            outcome: 'donated',
            handledBy: viewer.id,
        });
        return syncRequestStatus(client, request);
    });

    cancelPrompts(responseId);
    const request = await requestsRepository.findById(response.request_id, NO_LOCATION);
    await notifyUser(response.donor_user_id, 'thank_you', {
        requestId: request.id,
        firstName: firstName(response.donor_name),
        hospital: request.hospital_name,
    });
    await tellVoided(voided, request, 'fulfilled');
    await requestChanged(request.id);
    // The donor's donations, last donation and availability changed.
    meChanged(response.donor_user_id);
    return toResponse(await responsesRepository.findById(responseId));
}

// The bot's "Not yet": nothing changes, and the question is asked again later (domain-rules.md).
export async function notYet(userId, responseId) {
    const viewer = await loadViewer(userId);
    const response = await responsesRepository.findById(responseId);
    if (!response) throw new AppError(404, 'RESPONSE_NOT_FOUND', 'This response does not exist.');
    assertCanConfirm(viewer, response);
    if (response.status !== 'awaiting') {
        throw new AppError(409, 'INVALID_TRANSITION', `This response is already ${response.status}.`, {
            status: response.status,
            handledBy: response.confirmed_by_name ?? null,
        });
    }
    await responsesRepository.recordNotYet(responseId);
    // Only one question waits at a time, however often Not yet is tapped, and it replaces the first one if still waiting.
    await cancelPrompts(responseId);
    const request = await requestsRepository.findById(response.request_id, NO_LOCATION);
    await notifyUser(
        viewer.id,
        'confirm_prompt',
        { requestId: request.id, responseId, donorFirstName: firstName(response.donor_name), hospital: request.hospital_name },
        env.REPROMPT_DELAY_MINUTES,
    );
    return { askAgainInMinutes: env.REPROMPT_DELAY_MINUTES };
}

export async function listForRequest(userId, requestId) {
    const viewer = await loadViewer(userId);
    const request = await requestsRepository.findById(requestId, NO_LOCATION);
    if (!request || !canSeeResponses(viewer, request)) {
        throw new AppError(404, 'REQUEST_NOT_FOUND', 'This request does not exist.');
    }
    return (await responsesRepository.listForRequest(requestId)).map(toResponse);
}

// The donor's own responses, each with where to go.
export async function listMine(userId) {
    const rows = await responsesRepository.listForDonor(userId);
    return rows.map((row) => ({
        id: row.id,
        requestId: row.request_id,
        status: row.status,
        respondedAt: row.responded_at,
        confirmedAt: row.confirmed_at,
        request: {
            id: row.request_id,
            status: row.request_status,
            bloodType: row.blood_type,
            urgency: row.urgency,
            unitsNeeded: row.units_needed,
            hospital: {
                name: row.hospital_name,
                address: row.hospital_address,
                phone: row.hospital_phone,
                lat: row.hospital_lat,
                lng: row.hospital_lng,
            },
        },
    }));
}

// Scheduled job: the requester said Not yet and the no-show time has passed, so the donor did not come.
// Nothing is counted; the request may need donors again. Returns false if the response had already moved on.
export async function markNoShow(responseId) {
    const response = await responsesRepository.findById(responseId);
    if (!response) return false;
    const changed = await withTransaction(async (client) => {
        const request = await requestsRepository.lockForUpdate(client, response.request_id);
        const row = await responsesRepository.closeAwaiting(client, responseId, 'noshow');
        if (!row) return false;
        await responsesRepository.logDonation(client, {
            orgId: request.hospital_org_id,
            donorUserId: response.donor_user_id,
            sourceId: response.id,
            outcome: 'noshow',
            handledBy: null,
        });
        await syncRequestStatus(client, request);
        return true;
    });
    if (!changed) return false;
    cancelPrompts(responseId);
    const request = await requestsRepository.findById(response.request_id, NO_LOCATION);
    if (OPEN_STATUSES.includes(request.status)) await alertMatchingDonors(request);
    await requestChanged(request.id);
    return true;
}

// Cancelling a request voids its awaiting responses in the same transaction, then tells those donors not to go.
export async function voidForClosedRequest(client, requestId) {
    return responsesRepository.voidAwaiting(client, requestId);
}

export async function tellDonorsRequestClosed(voided, requestId, reason) {
    const request = await requestsRepository.findById(requestId, NO_LOCATION);
    await tellVoided(voided, request, reason);
}
