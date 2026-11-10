import { query } from '../config/db.js';
import { getIO, SIGNED_IN_ROOM } from './index.js';

// Realtime events (api.md, Realtime). They carry only ids and statuses: a client that hears one refetches the
// resource through the API, which applies that viewer's permissions. So an event never leaks request details.

async function requestAudience(requestId) {
    const { rows } = await query(
        `SELECT r.status, r.owner_user_id, r.owner_org_id, r.verified_at,
                COALESCE(array_agg(DISTINCT s.donor_user_id) FILTER (WHERE s.donor_user_id IS NOT NULL), '{}') AS donors
         FROM core.blood_requests r
         LEFT JOIN core.blood_responses s ON s.request_id = r.id
         WHERE r.id = $1
         GROUP BY r.id`,
        [requestId],
    );
    return rows[0] ?? null;
}

// A request changed: tell its owner, their organization, admins, the donors on it, and, once it has been public
// (verified at some point), everyone signed in, so feeds and open request pages refresh. Never throws.
export async function requestChanged(requestId, { isNew = false } = {}) {
    const io = getIO();
    if (!io) return;
    try {
        const audience = await requestAudience(requestId);
        if (!audience) return;
        const rooms = [`user:${audience.owner_user_id}`, 'admin', ...audience.donors.map((id) => `user:${id}`)];
        if (audience.owner_org_id) rooms.push(`org:${audience.owner_org_id}`);
        if (audience.verified_at) rooms.push(SIGNED_IN_ROOM);
        io.to(rooms).emit('request:updated', { id: requestId, status: audience.status });
        if (isNew && audience.verified_at) io.to(SIGNED_IN_ROOM).emit('feed:new', { id: requestId });
    } catch (err) {
        console.error(`Could not emit request:updated for ${requestId}:`, err.message);
    }
}

// The signed-in user's own profile changed (for example a confirmed donation), so they refetch /me.
export function meChanged(userId) {
    getIO()?.to(`user:${userId}`).emit('me:updated', {});
}

// New entries in these users' notification lists, so their bells refetch the unread count.
export function inboxChanged(userIds) {
    if (userIds.length === 0) return;
    getIO()?.to(userIds.map((id) => `user:${id}`)).emit('inbox:updated', {});
}

// Sockets are put in their rooms on connect, so a membership that starts or ends later moves the open ones by hand.
export function joinOrgRoom(userId, orgId) {
    getIO()?.in(`user:${userId}`).socketsJoin(`org:${orgId}`);
}

export function leaveOrgRoom(userId, orgId) {
    getIO()?.in(`user:${userId}`).socketsLeave(`org:${orgId}`);
}

// Its members or join requests changed, or its registration did: its members and platform admins refetch.
export function organizationChanged(orgId) {
    getIO()?.to([`org:${orgId}`, 'admin']).emit('org:updated', { id: orgId });
}

// A walk-in moved on: the donor and the bank's staff refetch.
export function walkInChanged(id, status, donorUserId, orgId) {
    const rooms = [`user:${donorUserId}`];
    if (orgId) rooms.push(`org:${orgId}`);
    getIO()?.to(rooms).emit('walkin:updated', { id, status });
}
