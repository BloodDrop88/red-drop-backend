import { AppError } from '../utils/errors.js';
import { eligibleFrom } from '../utils/eligibility.js';
import * as usersRepository from '../repositories/usersRepository.js';
import * as donorProfilesRepository from '../repositories/donorProfilesRepository.js';

// Display only: confirm the claim before publishing it (domain-rules.md).
const LIVES_PER_DONATION = 3;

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

export async function getMe(userId) {
    const [user, donorProfile] = await Promise.all([
        usersRepository.findUserById(userId),
        donorProfilesRepository.findDonorProfile(userId),
    ]);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');

    return {
        id: user.id,
        name: user.name,
        contact: user.contact,
        platformRole: user.platform_role,
        donor: toDonor(donorProfile),
        telegram: { linked: false, username: null },
        membership: null, // filled in once org_memberships exists
    };
}