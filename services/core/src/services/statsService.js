import { AppError } from '../utils/errors.js';
import * as statsRepository from '../repositories/statsRepository.js';
import { loadViewer } from './viewerService.js';

export async function adminStats(userId) {
    const viewer = await loadViewer(userId);
    if (!viewer.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Only platform admins can do this.');
    const [counts, week] = await Promise.all([statsRepository.counts(), statsRepository.requestsPerDay()]);
    return {
        requestsToReview: counts.requests_to_review,
        needConfirmation: counts.need_confirmation,
        organizationsToVerify: counts.organizations_to_verify,
        joinRequestsToReview: counts.join_requests_to_review,
        donorsAlertedToday: counts.donors_alerted_today,
        requestsPerDay: week,
    };
}
