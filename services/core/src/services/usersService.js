import { AppError } from '../utils/errors.js';
import { eligibleFrom } from '../utils/eligibility.js';
import { normalizePhone } from '../utils/phone.js';
import * as usersRepository from '../repositories/usersRepository.js';
import * as donorProfilesRepository from '../repositories/donorProfilesRepository.js';
import * as membershipsRepository from '../repositories/membershipsRepository.js';
import * as telegramRepository from '../repositories/telegramRepository.js';
import { loadViewer } from './viewerService.js';

// Display only: confirm the claim before publishing it (domain-rules.md).
const LIVES_PER_DONATION = 3;
// How long a declined request or registration is still shown on the website.
const SHOW_DECLINE_DAYS = 7;

function toDonor(profile) {
    if (!profile) return null;
    return {
        bloodType: profile.blood_type,
        available: profile.available,
        lastDonationDate: profile.last_donation_date,
        eligibleFrom: eligibleFrom(profile.last_donation_date),
        donations: profile.donations_count,
        livesImpacted: profile.donations_count * LIVES_PER_DONATION,
        age: profile.age,
        weightKg: profile.weight_kg,
        lat: profile.lat,
        lng: profile.lng,
        locationLabel: profile.location_label,
    };
}

function toMembership(membership) {
    if (!membership) return null;
    return {
        organizationId: membership.org_id,
        organizationName: membership.org_name,
        role: membership.role,
        status: membership.status,
        title: membership.title,
        since: membership.status === 'active' ? membership.decided_at : null,
    };
}

export async function getMe(userId) {
    const [user, donorProfile, membership, telegramLink] = await Promise.all([
        usersRepository.findUserById(userId),
        donorProfilesRepository.findDonorProfile(userId),
        membershipsRepository.findCurrentMembership(userId),
        telegramRepository.findLink(userId),
    ]);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');
    const declined = membership ? null : await membershipsRepository.findRecentlyDeclined(userId, SHOW_DECLINE_DAYS);

    return {
        id: user.id,
        name: user.name,
        contact: user.contact,
        platformRole: user.platform_role,
        donor: toDonor(donorProfile),
        telegram: { linked: Boolean(telegramLink?.active), username: telegramLink?.username ?? null },
        membership: toMembership(membership),
        lastDecline: declined
            ? {
                  organizationName: declined.org_name,
                  kind: declined.role === 'org_admin' ? 'registration' : 'join_request',
                  reason: declined.role === 'org_admin' ? declined.decline_reason : null,
              }
            : null,
    };
}

export async function adminListUsers(userId, search) {
    const viewer = await loadViewer(userId);
    if (!viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Only platform admins can do this.');
    const rows = await usersRepository.listForAdmin({ search, phone: search ? normalizePhone(search) : null });
    return rows.map((row) => ({
        id: row.id,
        name: row.name,
        contact: row.contact,
        platformRole: row.platform_role,
        bloodType: row.blood_type,
        organizationName: row.org_name,
        createdAt: row.created_at,
    }));
}
