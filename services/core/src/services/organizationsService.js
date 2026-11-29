import { query, withTransaction } from '../config/db.js';
import { AppError, fieldError } from '../utils/errors.js';
import * as organizationsRepository from '../repositories/organizationsRepository.js';
import * as membershipsRepository from '../repositories/membershipsRepository.js';
import * as documentsRepository from '../repositories/documentsRepository.js';
import * as bloodBanksRepository from '../repositories/bloodBanksRepository.js';
import * as donationsRepository from '../repositories/donationsRepository.js';
import * as documentStorage from '../storage/documentStorage.js';
import { storeDocument } from './documentsService.js';
import { loadViewer } from './viewerService.js';
import { notifyAdmins, notifyUser } from './notificationsService.js';
import { joinOrgRoom, leaveOrgRoom, meChanged, organizationChanged } from '../socket/events.js';
import * as usersService from './usersService.js';

const APPLICANT_TITLE = 'Organization admin';

// The Organization shape in api.md.
export function toOrganization(row) {
    return {
        id: row.id,
        name: row.name,
        type: row.type,
        status: row.status,
        address: row.address,
        phone: row.phone,
        lat: row.lat,
        lng: row.lng,
    };
}

function toAdminOrganization(row) {
    return {
        ...toOrganization(row),
        applicant: row.applicant_name ? { name: row.applicant_name, contact: row.applicant_contact } : null,
        document: row.document_name
            ? { name: row.document_name, mime: row.document_mime, sizeBytes: row.document_size }
            : null,
        declineReason: row.decline_reason,
        createdAt: row.created_at,
    };
}

function toJoinRequest(row) {
    return {
        id: row.id,
        organizationId: row.org_id,
        name: row.user_name,
        phone: row.phone,
        staffId: row.staff_id,
        title: row.title,
        createdAt: row.created_at,
    };
}

// No phone numbers here: members see each other's names and positions only. `isMe` marks the viewer's own row.
function toMember(row, viewerId) {
    return {
        id: row.id,
        name: row.user_name,
        role: row.role,
        title: row.title,
        since: row.decided_at,
        isMe: row.user_id === viewerId,
    };
}

function assertPlatformAdmin(viewer) {
    if (!viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Only platform admins can do this.');
}

function assertOrgAdmin(viewer, orgId) {
    if (viewer.orgId !== orgId || viewer.membership.role !== 'org_admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only an admin of this organization can do this.');
    }
}

// One pending or active membership per user: leave the current one first.
function assertCanApply(viewer) {
    if (viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Platform admins cannot belong to an organization.');
    if (viewer.membership) throw alreadyInOrganization(viewer.membership.org_name);
}

function alreadyInOrganization(orgName) {
    return new AppError(
        409,
        'ALREADY_IN_ORGANIZATION',
        orgName
            ? `You are already linked to ${orgName}. Leave that organization from your profile first.`
            : 'You are already linked to an organization. Leave it from your profile first.',
    );
}

function organizationNotFound() {
    return new AppError(404, 'ORGANIZATION_NOT_FOUND', 'This organization does not exist.');
}

function isUniqueViolation(err, constraint) {
    return err.code === '23505' && err.constraint === constraint;
}

export async function listVerified(search) {
    const rows = await organizationsRepository.searchVerifiedOrganizations(search);
    return rows.map(toOrganization);
}

// Verified organizations are visible to everyone signed in. Any other only to its applicant and platform admins.
export async function getOrganization(userId, id) {
    const [viewer, row] = await Promise.all([loadViewer(userId), organizationsRepository.findById(id)]);
    if (!row) throw organizationNotFound();
    if (row.status !== 'verified' && !viewer.isAdmin && row.registered_by !== viewer.id) throw organizationNotFound();
    return toOrganization(row);
}

export async function registerOrganization(userId, input, document = null) {
    const viewer = await loadViewer(userId);
    assertCanApply(viewer);
    const takenMessage = 'An organization with this name already exists. Ask to join it instead.';
    if (await organizationsRepository.nameInUse(input.name)) throw fieldError('name', takenMessage);
    if (documentStorage.isConfigured() && !document) {
        throw fieldError('document', 'Attach a registration letter or license so an admin can verify the organization.');
    }
    const stored =
        document && documentStorage.isConfigured()
            ? await storeDocument(document, documentStorage.ORGANIZATION_DOCUMENTS)
            : null;

    let row;
    try {
        row = await withTransaction(async (client) => {
            const org = await organizationsRepository.insertPending(client, { ...input, registeredBy: viewer.id });
            if (stored) {
                await documentsRepository.insertForOrganization(client, { orgId: org.id, uploadedBy: viewer.id, ...stored });
            }
            await membershipsRepository.insertPending(client, {
                orgId: org.id,
                userId: viewer.id,
                role: 'org_admin',
                title: APPLICANT_TITLE,
                staffId: null,
                phone: input.phone,
            });
            return org;
        });
    } catch (err) {
        // Nothing was saved, so its document must not stay on Cloudinary.
        if (stored) await documentStorage.deleteDocument(stored.storageKey);
        if (isUniqueViolation(err, 'organizations_name_key')) throw fieldError('name', takenMessage);
        if (isUniqueViolation(err, 'org_memberships_one_current')) throw alreadyInOrganization();
        throw err;
    }
    await notifyAdmins('org_registered', { organization: row.name });
    meChanged(viewer.id);
    organizationChanged(row.id);
    return toOrganization(row);
}

export async function requestToJoin(userId, orgId, input) {
    const viewer = await loadViewer(userId);
    assertCanApply(viewer);
    const org = await organizationsRepository.findVerifiedOrganization(orgId);
    if (!org) throw organizationNotFound();

    let row;
    try {
        row = await withTransaction((client) =>
            membershipsRepository.insertPending(client, {
                orgId,
                userId: viewer.id,
                role: 'staff',
                title: input.title,
                staffId: input.staffId ?? null,
                phone: input.phone,
            }),
        );
    } catch (err) {
        if (isUniqueViolation(err, 'org_memberships_one_current')) throw alreadyInOrganization();
        throw err;
    }
    if (!row) throw alreadyInOrganization(org.name);

    const me = await usersService.getMe(viewer.id);
    const adminIds = await membershipsRepository.findActiveAdminIds(orgId);
    const params = { organization: org.name, applicantFirstName: me.name.split(' ')[0], title: input.title };
    await Promise.all(adminIds.map((id) => notifyUser(id, 'join_request', params)));
    // Nobody at the organization can review it, so Red Drop's admins are asked instead.
    if (adminIds.length === 0) await notifyAdmins('join_request_unmanaged', params);
    meChanged(viewer.id);
    organizationChanged(orgId);
    return me;
}

export async function listJoinRequests(userId, orgId) {
    const viewer = await loadViewer(userId);
    assertOrgAdmin(viewer, orgId);
    return (await membershipsRepository.listPending(orgId)).map(toJoinRequest);
}

export async function listMembers(userId, orgId) {
    const viewer = await loadViewer(userId);
    if (viewer.orgId !== orgId) throw new AppError(403, 'FORBIDDEN', 'Only members of this organization can see its members.');
    return (await membershipsRepository.listActive(orgId)).map((row) => toMember(row, viewer.id));
}

// An org admin makes an active member an org admin, or makes an org admin (themselves included) staff again.
// This is how an organization is handed over: make someone else admin, then step down or leave.
// Returns the updated member list. The organization's row is locked, as in leaving, so two admins stepping down
// at once cannot leave it with none.
export async function changeMemberRole(userId, orgId, memberId, role) {
    const viewer = await loadViewer(userId);
    assertOrgAdmin(viewer, orgId);

    const changed = await withTransaction(async (client) => {
        await organizationsRepository.lockForUpdate(client, orgId);
        const member = await membershipsRepository.findById(memberId, client);
        if (!member || member.org_id !== orgId || member.status !== 'active') {
            throw new AppError(404, 'MEMBER_NOT_FOUND', 'This person is not a member of this organization.');
        }
        if (member.role === role) return null;
        if (role === 'staff' && (await membershipsRepository.countActiveAdmins(client, orgId)) <= 1) {
            throw new AppError(
                409,
                'LAST_ORG_ADMIN',
                'This is the only admin of the organization. Make another member an admin first.',
            );
        }
        return membershipsRepository.setRole(client, memberId, role);
    });

    if (changed) {
        if (changed.user_id !== viewer.id) {
            const org = await organizationsRepository.findById(orgId);
            await notifyUser(changed.user_id, 'role_changed', { organization: org.name, role });
        }
        meChanged(changed.user_id);
        organizationChanged(orgId);
    }
    return (await membershipsRepository.listActive(orgId)).map((row) => toMember(row, viewer.id));
}

function toDonation(row) {
    return {
        id: row.id,
        kind: row.kind,
        outcome: row.outcome,
        donor: { name: row.donor_name, bloodType: row.donor_blood_type },
        // Null for a no-show the scheduled job recorded.
        handledBy: row.handled_by_name ?? null,
        handledAt: row.handled_at,
        requestId: row.request_id ?? null,
        bloodBankName: row.bank_name ?? null,
    };
}

// The Donations page: the summary always covers everything, whatever the filter shows.
export async function listDonations(userId, orgId, filter) {
    const viewer = await loadViewer(userId);
    if (viewer.orgId !== orgId && !viewer.isAdmin) {
        throw new AppError(403, 'FORBIDDEN', 'Only members of this organization can see its donations.');
    }
    const [rows, summary] = await Promise.all([
        donationsRepository.listForOrganization(orgId, filter),
        donationsRepository.summaryForOrganization(orgId),
    ]);
    return {
        summary: { donated: summary.donated, walkIns: summary.walk_ins, notCounted: summary.not_counted },
        items: rows.map(toDonation),
    };
}

// Platform admins: join requests that no organization admin can review (the organization has none yet).
export async function listJoinRequestsForAdmin(userId) {
    const viewer = await loadViewer(userId);
    if (!viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Only platform admins can do this.');
    return (await membershipsRepository.listPendingWithoutAdmin()).map((row) => ({
        ...toJoinRequest(row),
        organizationName: row.org_name,
    }));
}

// The organization's admin decides; a platform admin decides only while the organization has no admin, and may make
// the person its admin (`role: 'org_admin'`), so the organization can run itself from then on.
async function decideJoinRequest(userId, id, status, role = 'staff') {
    const viewer = await loadViewer(userId);
    const request = await membershipsRepository.findById(id);
    // Join requests are pending staff memberships; a registration's applicant is decided by verifying the organization.
    if (!request || request.role !== 'staff') {
        throw new AppError(404, 'JOIN_REQUEST_NOT_FOUND', 'This join request does not exist.');
    }
    if (viewer.isAdmin) {
        if ((await membershipsRepository.countActiveAdmins({ query }, request.org_id)) > 0) {
            throw new AppError(403, 'HAS_ORG_ADMIN', 'This organization has its own admin, who reviews its join requests.');
        }
    } else {
        assertOrgAdmin(viewer, request.org_id);
        if (role === 'org_admin') {
            throw new AppError(403, 'FORBIDDEN', 'Approve them as staff, then make them an admin from the members list.');
        }
    }

    const decided = await membershipsRepository.decide(id, {
        status,
        decidedBy: viewer.id,
        role: status === 'active' && role === 'org_admin' ? 'org_admin' : null,
    });
    if (!decided) {
        throw new AppError(409, 'INVALID_TRANSITION', 'This join request was already handled.', { status: request.status });
    }
    const approved = status === 'active';
    if (approved) joinOrgRoom(decided.user_id, decided.org_id);
    const org = await organizationsRepository.findById(decided.org_id);
    await notifyUser(decided.user_id, 'join_decided', { organization: org.name, approved });
    meChanged(decided.user_id);
    organizationChanged(decided.org_id);
}

export function approveJoinRequest(userId, id, role) {
    return decideJoinRequest(userId, id, 'active', role);
}

export function declineJoinRequest(userId, id) {
    return decideJoinRequest(userId, id, 'declined');
}

// Leaving, or withdrawing a request. Returns the updated user.
export async function leaveMembership(userId) {
    const viewer = await loadViewer(userId);
    if (!viewer.membership) throw new AppError(404, 'MEMBERSHIP_NOT_FOUND', 'You are not linked to an organization.');
    const { id, org_id: orgId } = viewer.membership;

    await withTransaction(async (client) => {
        // The organization's row is locked so a verify, or a second admin leaving, cannot slip in between these checks.
        const org = await organizationsRepository.lockForUpdate(client, orgId);
        const current = await membershipsRepository.findById(id, client);
        if (current.status === 'active' && current.role === 'org_admin') {
            if ((await membershipsRepository.countActiveAdmins(client, orgId)) <= 1) {
                throw new AppError(
                    409,
                    'LAST_ORG_ADMIN',
                    'You are the only admin of this organization, so nobody could review its join requests. Make another member an admin first.',
                );
            }
        }
        if (!(await membershipsRepository.markLeft(client, id))) {
            throw new AppError(409, 'INVALID_TRANSITION', 'This membership has already ended.', { status: current.status });
        }
        // An applicant withdrawing their registration ends it, which also frees the name.
        if (org.status === 'pending') {
            await organizationsRepository.decide(client, orgId, {
                status: 'declined',
                decidedBy: viewer.id,
                reason: 'Withdrawn by the applicant.',
            });
        }
    });
    leaveOrgRoom(viewer.id, orgId);
    meChanged(viewer.id);
    organizationChanged(orgId);
    return usersService.getMe(viewer.id);
}

export async function listForAdmin(userId, status) {
    assertPlatformAdmin(await loadViewer(userId));
    return (await organizationsRepository.findForAdmin(status)).map(toAdminOrganization);
}

export async function getDocumentLink(userId, id) {
    assertPlatformAdmin(await loadViewer(userId));
    const document = await documentsRepository.findForOrganization(id);
    if (!document) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'This organization has no document.');
    const { url, expiresAt } = documentStorage.signedLink({ storageKey: document.storage_key, format: document.format });
    return { url, expiresAt, name: document.original_name, mime: document.mime };
}

// The registration and its applicant's membership change together, so nobody is left active in an unverified organization.
async function decideOrganization(userId, id, { status, reason = null }) {
    const viewer = await loadViewer(userId);
    assertPlatformAdmin(viewer);
    const result = await withTransaction(async (client) => {
        const org = await organizationsRepository.decide(client, id, { status, decidedBy: viewer.id, reason });
        if (!org) return null;
        if (status === 'verified' && org.type === 'blood_bank') await bloodBanksRepository.insertForOrganization(client, org);
        const applicant = await membershipsRepository.decideApplicant(client, id, {
            status: status === 'verified' ? 'active' : 'declined',
            decidedBy: viewer.id,
        });
        return { org, applicant };
    });
    if (!result) {
        const current = await organizationsRepository.findById(id);
        if (!current) throw organizationNotFound();
        throw new AppError(409, 'INVALID_TRANSITION', `This organization is already ${current.status}.`, {
            status: current.status,
        });
    }
    const { org, applicant } = result;
    if (applicant) {
        const approved = status === 'verified';
        if (approved) joinOrgRoom(applicant.user_id, org.id);
        await notifyUser(applicant.user_id, 'org_decided', { organization: org.name, approved, reason });
        meChanged(applicant.user_id);
    }
    organizationChanged(org.id);
    return toOrganization(org);
}

export function verifyOrganization(userId, id) {
    return decideOrganization(userId, id, { status: 'verified' });
}

export function declineOrganization(userId, id, reason) {
    return decideOrganization(userId, id, { status: 'declined', reason });
}
