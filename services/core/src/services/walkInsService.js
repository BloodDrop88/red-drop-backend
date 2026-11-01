import { env } from '../config/env.js';
import { withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { eligibleFrom, isEligible, todayInCambodia } from '../utils/eligibility.js';
import * as walkInsRepository from '../repositories/walkInsRepository.js';
import * as bloodBanksRepository from '../repositories/bloodBanksRepository.js';
import * as membershipsRepository from '../repositories/membershipsRepository.js';
import * as responsesRepository from '../repositories/responsesRepository.js';
import { loadViewer } from './viewerService.js';
import { cancelWaiting, notifyUser, editSentMessages } from './notificationsService.js';
import { meChanged, walkInChanged } from '../socket/events.js';

const NO_LOCATION = { lat: null, lng: null };

// The WalkIn shape in api.md.
function toWalkIn(row) {
    return {
        id: row.id,
        bloodBankId: row.blood_bank_id,
        bloodBankName: row.bank_name,
        status: row.status,
        goingAt: row.going_at,
        arrivedAt: row.arrived_at,
        expiresAt: row.expires_at,
        resolvedAt: row.resolved_at,
        donor: { name: row.donor_name, bloodType: row.donor_blood_type },
        resolvedBy: row.resolved_by_name ?? null,
    };
}

function notFound() {
    return new AppError(404, 'WALK_IN_NOT_FOUND', 'This walk-in does not exist.');
}

function assertEligibleDonor(viewer) {
    const profile = viewer.donorProfile;
    if (!profile) throw new AppError(422, 'DONOR_PROFILE_MISSING', 'Set up your donor profile before donating.');
    if (!isEligible(profile.last_donation_date)) {
        const from = eligibleFrom(profile.last_donation_date);
        throw new AppError(422, 'COOLING_OFF', `You can donate again from ${from}.`, { eligibleFrom: from });
    }
}

async function loadOwn(viewer, id) {
    const walkIn = await walkInsRepository.findById(id);
    // Someone else's walk-in answers 404, so its existence is not revealed.
    if (!walkIn || walkIn.donor_user_id !== viewer.id) throw notFound();
    return walkIn;
}

function wrongState(row) {
    return new AppError(409, 'INVALID_TRANSITION', `This walk-in is already ${row.status}.`, {
        status: row.status,
        handledBy: row.resolved_by_name ?? null,
    });
}

// I am going: starts the window to arrive. Partner banks only, because only they can confirm a donation.
export async function startWalkIn(userId, bloodBankId) {
    const viewer = await loadViewer(userId);
    if (viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Platform admins do not donate through the app.');
    assertEligibleDonor(viewer);
    const bank = await bloodBanksRepository.findById(bloodBankId, NO_LOCATION);
    if (!bank) throw new AppError(404, 'BLOOD_BANK_NOT_FOUND', 'This blood bank does not exist.');
    if (!bank.partner) {
        throw new AppError(422, 'NOT_PARTNER_BANK', 'This blood bank is not on Red Drop yet, so it cannot confirm a donation.');
    }

    let id;
    try {
        id = await walkInsRepository.insertGoing({
            donorUserId: viewer.id,
            bloodBankId,
            windowMinutes: env.WALKIN_WINDOW_MINUTES,
        });
    } catch (err) {
        if (err.code === '23505') {
            throw new AppError(409, 'ALREADY_WALKING_IN', 'You already have a walk-in under way. Finish or cancel it first.');
        }
        throw err;
    }
    return toWalkIn(await walkInsRepository.findById(id));
}

// I am here: every active member of the bank's organization is messaged, and they get a new window to decide.
export async function arrive(userId, id) {
    const viewer = await loadViewer(userId);
    const walkIn = await loadOwn(viewer, id);
    assertEligibleDonor(viewer);
    if (!(await walkInsRepository.markHere(id, env.WALKIN_WINDOW_MINUTES))) {
        // Past the window but not picked up by the job yet: the same answer the job's result would give.
        if (walkIn.status === 'going') {
            throw new AppError(409, 'INVALID_TRANSITION', 'The 24-hour window has closed. Start again from the blood bank.', {
                status: 'expired',
            });
        }
        throw wrongState(walkIn);
    }

    const staffIds = await membershipsRepository.findActiveMemberIds(walkIn.org_id);
    await Promise.all(
        staffIds
            .filter((staffId) => staffId !== viewer.id)
            .map((staffId) =>
                notifyUser(staffId, 'walkin_staff', {
                    walkInId: id,
                    donorName: walkIn.donor_name,
                    bloodType: walkIn.donor_blood_type,
                    bloodBank: walkIn.bank_name,
                }),
            ),
    );
    walkInChanged(id, 'here', viewer.id, walkIn.org_id);
    return toWalkIn(await walkInsRepository.findById(id));
}

// Changed their mind before arriving. Once staff have been messaged, staff decide.
export async function cancel(userId, id) {
    const viewer = await loadViewer(userId);
    const walkIn = await loadOwn(viewer, id);
    if (!(await walkInsRepository.markCancelled(id))) throw wrongState(walkIn);
    walkInChanged(id, 'cancelled', viewer.id, walkIn.org_id);
    return toWalkIn(await walkInsRepository.findById(id));
}

// Used by the website's buttons and by the bot's. First tap wins (domain-rules.md).
export async function resolve(userId, id, outcome) {
    const viewer = await loadViewer(userId);
    const walkIn = await walkInsRepository.findById(id);
    if (!walkIn) throw notFound();
    if (walkIn.donor_user_id === viewer.id) {
        throw new AppError(403, 'DONOR_CANNOT_CONFIRM', 'A donor cannot confirm their own donation.');
    }
    if (!walkIn.org_id || viewer.orgId !== walkIn.org_id) {
        throw new AppError(403, 'FORBIDDEN', 'Only staff of this blood bank can do this.');
    }

    const changed = await withTransaction(async (client) => {
        if (!(await walkInsRepository.resolve(client, id, { outcome, resolvedBy: viewer.id }))) return false;
        if (outcome === 'donated') {
            await responsesRepository.creditDonor(client, { donorUserId: walkIn.donor_user_id, donationDate: todayInCambodia() });
        }
        await responsesRepository.logDonation(client, {
            orgId: walkIn.org_id,
            donorUserId: walkIn.donor_user_id,
            kind: 'walkin',
            sourceId: id,
            outcome,
            handledBy: viewer.id,
        });
        return true;
    });
    if (!changed) throw wrongState(await walkInsRepository.findById(id));

    if (outcome === 'donated') {
        await notifyUser(walkIn.donor_user_id, 'thank_you', {
            firstName: walkIn.donor_name.split(' ')[0],
            hospital: walkIn.bank_name,
        });
        meChanged(walkIn.donor_user_id);
    }
    if (outcome === 'ineligible') await notifyUser(walkIn.donor_user_id, 'walkin_ineligible_donor', { bloodBank: walkIn.bank_name });
    const resolved = await walkInsRepository.findById(id);
    await closeStaffMessages(walkIn, { outcome, staffName: resolved.resolved_by_name, except: viewer.id });
    walkInChanged(id, outcome, walkIn.donor_user_id, walkIn.org_id);
    return toWalkIn(resolved);
}

// The first decision ended it: staff messages still waiting are withdrawn, and the sent ones show what happened.
async function closeStaffMessages(walkIn, { outcome, staffName, except = null }) {
    await cancelWaiting('walkin_staff', { walkInId: walkIn.id });
    await editSentMessages(
        'walkin_staff',
        { walkInId: walkIn.id },
        'walkin_staff_handled',
        { donorName: walkIn.donor_name, outcome, staffName: staffName ?? null },
        { exceptUserId: except },
    );
}

export async function listMine(userId) {
    return (await walkInsRepository.listForDonor(userId)).map(toWalkIn);
}

// Donors at the desk, for the staff home.
export async function listAtDesk(userId, orgId) {
    const viewer = await loadViewer(userId);
    if (viewer.orgId !== orgId) throw new AppError(403, 'FORBIDDEN', 'Only members of this organization can see this.');
    return (await walkInsRepository.listHereForOrganization(orgId)).map(toWalkIn);
}

// Scheduled job: the window ran out, so nothing is counted. Returns false if it had already moved on.
export async function expireWalkIn(id) {
    const previousStatus = await walkInsRepository.markExpired(id);
    if (!previousStatus) return false;
    const walkIn = await walkInsRepository.findById(id);
    if (previousStatus === 'here') await closeStaffMessages(walkIn, { outcome: 'expired', staffName: null });
    walkInChanged(id, 'expired', walkIn.donor_user_id, walkIn.org_id);
    return true;
}
