import { withTransaction } from '../config/db.js';
import { AppError, fieldError } from '../utils/errors.js';
import { DEADLINE_HOURS, fromStatesFor, OPEN_STATUSES } from '../utils/requestRules.js';
import * as requestsRepository from '../repositories/requestsRepository.js';
import * as organizationsRepository from '../repositories/organizationsRepository.js';
import * as responsesRepository from '../repositories/responsesRepository.js';
import * as documentsRepository from '../repositories/documentsRepository.js';
import * as documentStorage from '../storage/documentStorage.js';
import { detectDocumentType } from '../utils/fileTypes.js';
import { loadViewer, viewerLocation } from './viewerService.js';
import { alertMatchingDonors } from './matchingService.js';
import { notifyAdmins, notifyUser } from './notificationsService.js';
import { confirm as confirmResponse, tellDonorsRequestClosed, voidForClosedRequest } from './responsesService.js';
import { requestChanged } from '../socket/events.js';

function isMine(row, viewer) {
    return row.owner_user_id === viewer.id || (row.owner_org_id !== null && row.owner_org_id === viewer.orgId);
}

// The viewer's own latest response to each request, so screens know whether to show Respond or Withdraw.
async function myResponsesByRequest(viewer) {
    const byRequest = new Map();
    for (const row of await responsesRepository.listForDonor(viewer.id)) {
        if (!byRequest.has(row.request_id)) byRequest.set(row.request_id, { id: row.id, status: row.status });
    }
    return byRequest;
}

// The Request shape in api.md. Owners and admins also see why a request was rejected.
function toRequest(row, viewer, myResponses = new Map()) {
    const mine = isMine(row, viewer);
    return {
        id: row.id,
        status: row.status,
        bloodType: row.blood_type,
        urgency: row.urgency,
        unitsNeeded: row.units_needed,
        unitsConfirmed: row.units_confirmed,
        respondingCount: row.responding_count,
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
        myResponse: myResponses.get(row.id) ?? null,
        // Uploaded documents are visible only to the owner and admins (domain-rules.md, privacy).
        // `verified` means an admin approved the request after checking it.
        document:
            row.document_name && (mine || viewer.isAdmin)
                ? {
                      name: row.document_name,
                      mime: row.document_mime,
                      sizeBytes: row.document_size,
                      verified: row.verified_by !== null,
                  }
                : null,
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
    const [rows, myResponses] = await Promise.all([
        requestsRepository.findOpenFeed(viewerLocation(viewer, coords)),
        myResponsesByRequest(viewer),
    ]);
    return rows.map((row) => toRequest(row, viewer, myResponses));
}

export async function getRequest(userId, id, coords) {
    const viewer = await loadViewer(userId);
    const [row, myResponses] = await Promise.all([
        loadVisible(id, viewer, viewerLocation(viewer, coords)),
        myResponsesByRequest(viewer),
    ]);
    return toRequest(row, viewer, myResponses);
}

export async function listMyRequests(userId) {
    const viewer = await loadViewer(userId);
    const rows = await requestsRepository.findOwnedBy({ userId, orgId: viewer.orgId }, viewerLocation(viewer));
    return rows.map((row) => toRequest(row, viewer));
}

// Checks an uploaded file and stores it. Returns what the documents table needs, or throws a field error.
async function storeDocument(document) {
    const type = detectDocumentType(document.buffer);
    if (!type) throw fieldError('document', 'Attach a photo (JPG or PNG) or a PDF.');
    try {
        const { storageKey } = await documentStorage.uploadDocument(document.buffer);
        return { storageKey, ...type, originalName: document.originalName.slice(0, 200), sizeBytes: document.buffer.length };
    } catch (err) {
        console.error('Document upload failed:', err.message);
        throw new AppError(502, 'DOCUMENT_UPLOAD_FAILED', 'The document could not be saved. Try again in a moment.');
    }
}

export async function createRequest(userId, input, document = null) {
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
    // Everyone but active staff needs a hospital document for the admin to check (domain-rules.md).
    // Until document storage is configured, requests go to review without one.
    if (!isStaff && documentStorage.isConfigured() && !document) {
        throw fieldError('document', 'Attach a hospital document (a photo or PDF of the request slip or doctor\'s note).');
    }
    const stored = document && documentStorage.isConfigured() ? await storeDocument(document) : null;

    const status = isStaff ? 'verified' : 'pending';
    let id;
    try {
        id = await withTransaction(async (client) => {
            const newId = await requestsRepository.insertRequest(
                {
                    ownerUserId: viewer.id,
                    ownerOrgId: viewer.orgId,
                    hospitalOrgId,
                    bloodType: input.bloodType,
                    urgency: input.urgency,
                    unitsNeeded: input.unitsNeeded,
                    notes: input.notes || null,
                    status,
                    deadlineHours: DEADLINE_HOURS[input.urgency],
                },
                client,
            );
            if (stored) await documentsRepository.insert(client, { requestId: newId, uploadedBy: viewer.id, ...stored });
            return newId;
        });
    } catch (err) {
        // The request was not saved, so its document must not stay on Cloudinary.
        if (stored) await documentStorage.deleteDocument(stored.storageKey);
        throw err;
    }
    // Staff requests are verified straight away, so their donors are alerted now. Others wait for an admin.
    if (status === 'verified') await alertMatchingDonors({ id, blood_type: input.bloodType });
    await requestChanged(id, { isNew: true });
    return toRequest(await requestsRepository.findById(id, viewerLocation(viewer)), viewer);
}

export async function cancelRequest(userId, id) {
    const viewer = await loadViewer(userId);
    const row = await loadVisible(id, viewer, viewerLocation(viewer));
    if (!isMine(row, viewer)) {
        throw new AppError(403, 'FORBIDDEN', 'Only the person or organization that sent this request can cancel it.');
    }
    // Cancelling and voiding the awaiting responses happen in one transaction (domain-rules.md transitions).
    const voided = await withTransaction(async (client) => {
        const changed = await requestsRepository.closeRequest(
            id,
            { fromStatuses: fromStatesFor('cancelled'), status: 'cancelled' },
            client,
        );
        return changed ? voidForClosedRequest(client, id) : null;
    });
    if (voided === null) await explainNoChange(id);
    await tellDonorsRequestClosed(voided, id, 'cancelled');
    await requestChanged(id);
    return toRequest(await requestsRepository.findById(id, viewerLocation(viewer)), viewer);
}

export async function listForAdmin(userId, statuses, { stale = false } = {}) {
    const viewer = await loadViewer(userId);
    assertAdmin(viewer);
    const rows = await requestsRepository.findForAdmin(statuses, { stale }, viewerLocation(viewer));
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
    // Approval makes it public, so it is new to every feed.
    await requestChanged(id, { isNew: true });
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
    await requestChanged(id);
    return toRequest(row, viewer);
}

// A short-lived link to open the request's document. Only the owner (or their organization) and admins.
export async function getDocumentLink(userId, id) {
    const viewer = await loadViewer(userId);
    const row = await loadVisible(id, viewer, viewerLocation(viewer));
    const document = (isMine(row, viewer) || viewer.isAdmin) && (await documentsRepository.findForRequest(id));
    if (!document) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'This request has no document you can open.');
    const { url, expiresAt } = documentStorage.signedLink({ storageKey: document.storage_key, format: document.format });
    return { url, expiresAt, name: document.original_name, mime: document.mime };
}

// Expires an open request: its awaiting responses become void and those donors are told not to go, and the
// requester is told. Used by the deadline job and by an admin closing a stale request. False if it was not open.
export async function expireRequest(id) {
    const voided = await withTransaction(async (client) => {
        const changed = await requestsRepository.closeRequest(
            id,
            { fromStatuses: fromStatesFor('expired'), status: 'expired' },
            client,
        );
        return changed ? voidForClosedRequest(client, id) : null;
    });
    if (voided === null) return false;
    await tellDonorsRequestClosed(voided, id, 'expired');
    const row = await requestsRepository.findById(id, { lat: null, lng: null });
    await notifyUser(row.owner_user_id, 'request_expired', {
        requestId: id,
        bloodType: row.blood_type,
        hospital: row.hospital_name,
    });
    await requestChanged(id);
    return true;
}

// Scheduled job: a donor is on the way but the requester never answered "Did you receive?", so an admin decides
// (domain-rules.md, confirmation flow step 5). False if it was already flagged or is no longer open.
export async function flagStale(id) {
    if (!(await requestsRepository.setStale(id, true))) return false;
    const row = await requestsRepository.findById(id, { lat: null, lng: null });
    await notifyAdmins('stale_admin', { requestId: id, hospital: row.hospital_name, bloodType: row.blood_type });
    await requestChanged(id);
    return true;
}

async function loadStaleForAdmin(userId, id) {
    const viewer = await loadViewer(userId);
    assertAdmin(viewer);
    const row = await requestsRepository.findById(id, viewerLocation(viewer));
    if (!row) throw new AppError(404, 'REQUEST_NOT_FOUND', 'This request does not exist.');
    if (!row.stale) {
        throw new AppError(409, 'NOT_STALE', 'Admins can only confirm or close requests that are waiting for an answer.');
    }
    return { viewer, row };
}

// Admin, on a stale request: confirms every donation still waiting, as if the requester had tapped Yes, received.
export async function adminConfirmWaiting(userId, id) {
    const { viewer } = await loadStaleForAdmin(userId, id);
    for (const responseId of await responsesRepository.listAwaitingIds(id)) {
        try {
            await confirmResponse(userId, responseId);
        } catch (err) {
            // Already handled by someone else in the meantime: nothing to do for that one.
            if (!(err instanceof AppError && err.status === 409)) throw err;
        }
    }
    await requestsRepository.setStale(id, false);
    await requestChanged(id);
    return toRequest(await requestsRepository.findById(id, viewerLocation(viewer)), viewer);
}

// Admin, on a stale request: closes it as expired instead.
export async function adminClose(userId, id) {
    const { viewer } = await loadStaleForAdmin(userId, id);
    if (!(await expireRequest(id))) await explainNoChange(id);
    return toRequest(await requestsRepository.findById(id, viewerLocation(viewer)), viewer);
}
