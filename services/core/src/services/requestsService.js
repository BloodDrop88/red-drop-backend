import { AppError, fieldError } from '../utils/errors.js';
import { DEADLINE_HOURS, fromStatesFor, OPEN_STATUSES } from '../utils/requestRules.js';
import * as requestsRepository from '../repositories/requestsRepository.js';
import * as organizationsRepository from '../repositories/organizationsRepository.js';
import { loadViewer, viewerLocation } from './viewerService.js';
import { alertMatchingDonors } from './matchingService.js';
import { notifyUser } from './notificationsService.js';

function isMine(row, viewer) {
    return row.owner_user_id === viewer.id || (row.owner_org_id !== null && row.owner_org_id === viewer.orgId);
}

// The Request shape in api.md. Owners and admins also see why a request was rejected.
function toRequest(row, viewer) {
    const mine = isMine(row, viewer);
    return {
        id: row.id,
        status: row.status,
        bloodType: row.blood_type,
        urgency: row.urgency,
        unitsNeeded: row.units_needed,
        unitsConfirmed: 0, // counted from confirmed responses once responses exist
        respondingCount: 0,
        // How many donors were sent a Telegram alert for this request.
        alertedCount: row.alerted_count,
        hospital: {
            id: row.hospital_org_id,
            name: row.hospital_name,
            address: row.hospital_address,
            phone: row.hospital_phone,
            lat: row.hospital_lat,
            lng: row.hospital_lng,
        },
        distanceKm: row.distance_km === null ? null : Math.round(row.distance_km * 10) / 10,
        notes: row.notes,
        stale: row.stale,
        reachedStage: row.reached_stage,
        rejectReason: mine || viewer.isAdmin ? row.reject_reason : null,
        createdAt: row.created_at,
        verifiedAt: row.verified_at,
        expiresAt: row.expires_at,
        closedAt: row.closed_at,
        // Individual requesters are shown by first name only.
        owner: row.owner_org_id
            ? { kind: 'organization', name: row.owner_org_name }
            : { kind: 'user', name: row.owner_user_name.split(' ')[0] },
        isMine: mine,
        document: null, // document upload arrives with Cloudinary
    };
}

function assertAdmin(viewer) {
    if (!viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Only platform admins can do this.');
}

function canSee(row, viewer) {
    return OPEN_STATUSES.includes(row.status) || isMine(row, viewer) || viewer.isAdmin;
}

async function loadVisible(id, viewer, location) {
    const row = await requestsRepository.findById(id, location);
    // A request the viewer may not see answers 404, so its existence is not revealed.
    if (!row || !canSee(row, viewer)) throw new AppError(404, 'REQUEST_NOT_FOUND', 'This request does not exist.');
    return row;
}

// A guarded update that changed nothing: say whether the request is missing or already moved on.
async function explainNoChange(id) {
    const status = await requestsRepository.findStatus(id);
    if (!status) throw new AppError(404, 'REQUEST_NOT_FOUND', 'This request does not exist.');
    throw new AppError(409, 'INVALID_TRANSITION', `This request is already ${status}.`, { status });
}

export async function listOpenFeed(userId, coords) {
    const viewer = await loadViewer(userId);
    const rows = await requestsRepository.findOpenFeed(viewerLocation(viewer, coords));
    return rows.map((row) => toRequest(row, viewer));
}

export async function getRequest(userId, id, coords) {
    const viewer = await loadViewer(userId);
    return toRequest(await loadVisible(id, viewer, viewerLocation(viewer, coords)), viewer);
}

export async function listMyRequests(userId) {
    const viewer = await loadViewer(userId);
    const rows = await requestsRepository.findOwnedBy({ userId, orgId: viewer.orgId }, viewerLocation(viewer));
    return rows.map((row) => toRequest(row, viewer));
}

export async function createRequest(userId, input) {
    const viewer = await loadViewer(userId);
    if (viewer.isAdmin) {
        throw new AppError(403, 'FORBIDDEN', 'Platform admins review requests and cannot send them.');
    }

    // Active staff post for their own organization and skip review. Everyone else picks a hospital and waits for an admin.
    // The hospital document check for non-staff arrives with document upload; until then their requests go to review without one.
    const isStaff = viewer.orgId !== null;
    const hospitalOrgId = isStaff ? viewer.orgId : input.hospitalId;
    if (!hospitalOrgId) throw fieldError('hospitalId', 'Choose a hospital from the list.');
    if (!(await organizationsRepository.findVerifiedOrganization(hospitalOrgId))) {
        throw fieldError('hospitalId', 'Choose a hospital from the list.');
    }

    const status = isStaff ? 'verified' : 'pending';
    const id = await requestsRepository.insertRequest({
        ownerUserId: viewer.id,
        ownerOrgId: viewer.orgId,
        hospitalOrgId,
        bloodType: input.bloodType,
        urgency: input.urgency,
        unitsNeeded: input.unitsNeeded,
        notes: input.notes || null,
        status,
        deadlineHours: DEADLINE_HOURS[input.urgency],
    });
    // Staff requests are verified straight away, so their donors are alerted now. Others wait for an admin.
    if (status === 'verified') await alertMatchingDonors({ id, blood_type: input.bloodType });
    return toRequest(await requestsRepository.findById(id, viewerLocation(viewer)), viewer);
}

export async function cancelRequest(userId, id) {
    const viewer = await loadViewer(userId);
    const row = await loadVisible(id, viewer, viewerLocation(viewer));
    if (!isMine(row, viewer)) {
        throw new AppError(403, 'FORBIDDEN', 'Only the person or organization that sent this request can cancel it.');
    }
    const changed = await requestsRepository.closeRequest(id, {
        fromStatuses: fromStatesFor('cancelled'),
        status: 'cancelled',
    });
    if (!changed) await explainNoChange(id);
    // TODO(phase F): void awaiting responses and tell those donors not to go.
    return toRequest(await requestsRepository.findById(id, viewerLocation(viewer)), viewer);
}

export async function listForAdmin(userId, statuses) {
    const viewer = await loadViewer(userId);
    assertAdmin(viewer);
    const rows = await requestsRepository.findForAdmin(statuses, viewerLocation(viewer));
    return rows.map((row) => toRequest(row, viewer));
}

export async function approveRequest(userId, id) {
    const viewer = await loadViewer(userId);
    assertAdmin(viewer);
    const row = await requestsRepository.findById(id, viewerLocation(viewer));
    if (!row) throw new AppError(404, 'REQUEST_NOT_FOUND', 'This request does not exist.');
    // Only a pending request can be approved; verified also lists responding, which is not a review.
    const changed = await requestsRepository.verifyRequest(id, {
        fromStatuses: ['pending'],
        verifiedBy: viewer.id,
        deadlineHours: DEADLINE_HOURS[row.urgency],
    });
    if (!changed) await explainNoChange(id);
    await alertMatchingDonors(row);
    return toRequest(await requestsRepository.findById(id, viewerLocation(viewer)), viewer);
}

export async function rejectRequest(userId, id, reason) {
    const viewer = await loadViewer(userId);
    assertAdmin(viewer);
    const changed = await requestsRepository.closeRequest(id, {
        fromStatuses: fromStatesFor('rejected'),
        status: 'rejected',
        rejectReason: reason,
    });
    if (!changed) await explainNoChange(id);
    const row = await requestsRepository.findById(id, viewerLocation(viewer));
    await notifyUser(row.owner_user_id, 'request_rejected', {
        requestId: row.id,
        bloodType: row.blood_type,
        hospital: row.hospital_name,
        reason,
    });
    return toRequest(row, viewer);
}
