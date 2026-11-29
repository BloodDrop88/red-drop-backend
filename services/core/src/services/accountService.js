import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query, withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { getIO } from '../socket/index.js';
import { loadViewer } from './viewerService.js';
import { cancelRequest } from './requestsService.js';
import { withdraw } from './responsesService.js';
import { cancel as cancelWalkIn } from './walkInsService.js';
import { leaveMembership } from './organizationsService.js';
import * as accountRepository from '../repositories/accountRepository.js';
import * as membershipsRepository from '../repositories/membershipsRepository.js';
import { deleteDocument } from '../storage/documentStorage.js';

// The auth service checks the password and signs a 5-minute ticket with this key (derived from the shared JWT_SECRET,
// so it can never pass as a login token). See authService.createDeletionTicket.
const deletionKey = createHmac('sha256', env.JWT_SECRET).update('red-drop account deletion').digest();

function checkTicket(ticket, userId) {
    let payload;
    try {
        payload = jwt.verify(ticket, deletionKey, { algorithms: ['HS256'], audience: 'account-deletion' });
    } catch (err) {
        if (err instanceof jwt.TokenExpiredError) {
            throw new AppError(410, 'DELETION_EXPIRED', 'That took too long. Confirm again to delete your account.');
        }
        throw new AppError(401, 'DELETION_TICKET_INVALID', 'Confirm again to delete your account.');
    }
    if (payload.sub !== userId) throw new AppError(401, 'DELETION_TICKET_INVALID', 'Confirm again to delete your account.');
}

// Something that ended on its own a moment ago (a staff tap, the expiry job) is fine: it no longer needs ending.
async function unlessEnded(step) {
    try {
        await step;
    } catch (err) {
        if (!(err instanceof AppError && err.status === 409)) throw err;
    }
}

// DELETE /me. Everything under way is ended with the normal rules first, then the person is removed in one transaction.
// Each step is safe to repeat, so if something fails half way, deleting again finishes the job.
export async function deleteAccount(userId, ticket) {
    checkTicket(ticket, userId);
    const viewer = await loadViewer(userId);
    if (viewer.isAdmin) {
        throw new AppError(403, 'ADMIN_ACCOUNT', 'A platform admin account cannot be deleted here. Ask the Red Drop team.');
    }

    // Checked before anything changes: the organization would be left with nobody to review join requests.
    const membership = viewer.membership;
    if (membership?.status === 'active' && membership.role === 'org_admin') {
        if ((await membershipsRepository.countActiveAdmins({ query }, membership.org_id)) <= 1) {
            throw new AppError(
                409,
                'LAST_ORG_ADMIN',
                'You are the only admin of your organization. Make another member an admin, or step down, before deleting your account.',
            );
        }
    }

    for (const id of await accountRepository.openPersonalRequestIds(userId)) await unlessEnded(cancelRequest(userId, id));
    for (const id of await accountRepository.awaitingResponseIds(userId)) await unlessEnded(withdraw(userId, id));
    for (const id of await accountRepository.goingWalkInIds(userId)) await unlessEnded(cancelWalkIn(userId, id));
    if (membership) await leaveMembership(userId);

    const documentKeys = await accountRepository.requestDocumentKeys(userId);
    await withTransaction((client) => accountRepository.erase(client, userId));
    // Files go after the rows, so a failed transaction never leaves a request pointing at a missing file.
    await Promise.all(documentKeys.map((key) => deleteDocument(key)));

    // Open tabs of this account are disconnected; their next API call gets 401 and logs out.
    getIO()?.in(`user:${userId}`).disconnectSockets(true);
}
