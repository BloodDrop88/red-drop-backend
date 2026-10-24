import { AppError } from '../utils/errors.js';
import * as usersRepository from '../repositories/usersRepository.js';
import * as membershipsRepository from '../repositories/membershipsRepository.js';
import * as donorProfilesRepository from '../repositories/donorProfilesRepository.js';

// Everything a rule needs to know about the signed-in user, loaded fresh on each request
// so a role or membership change applies immediately.
export async function loadViewer(userId) {
    const [user, membership, donorProfile] = await Promise.all([
        usersRepository.findUserById(userId),
        membershipsRepository.findCurrentMembership(userId),
        donorProfilesRepository.findDonorProfile(userId),
    ]);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');

    const activeMembership = membership?.status === 'active' ? membership : null;
    return {
        id: user.id,
        isAdmin: user.platform_role === 'admin',
        // Only an active membership counts for permissions; a pending one is just a join request.
        orgId: activeMembership?.org_id ?? null,
        membership,
        donorProfile,
    };
}

// Where distances are measured from: the coordinates the client sent, else the donor profile's.
export function viewerLocation(viewer, { lat, lng } = {}) {
    if (lat != null && lng != null) return { lat, lng };
    return { lat: viewer.donorProfile?.lat ?? null, lng: viewer.donorProfile?.lng ?? null };
}
