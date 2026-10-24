import { AppError } from '../utils/errors.js';
import * as usersRepository from '../repositories/usersRepository.js';

export async function getMe(userId) {
    const user = await usersRepository.findUserById(userId);
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'This account no longer exists.');

    return {
        id: user.id,
        name: user.name,
        contact: user.contact,
        platformRole: user.platform_role,
        donor: null, // filled in once donor_profiles exists
        telegram: { linked: false, username: null },
        membership: null, // filled in once org_memberships exists
    };
}