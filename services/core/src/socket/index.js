import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { loadViewer } from '../services/viewerService.js';
import { isActive } from '../repositories/usersRepository.js';

let io = null;

// Every signed-in socket is in this room, for changes everyone may see (the open feed).
export const SIGNED_IN_ROOM = 'signed-in';

// The gateway forwards /socket.io (including the WebSocket upgrade) here, so CORS for sockets is set on this server.
// FRONTEND_URL is the list of allowed website origins.
export function initSocket(httpServer) {
    io = new Server(httpServer, { cors: { origin: env.FRONTEND_URL } });

    // A socket must carry the same token as the API: io({ auth: { token } }). It is checked once, on connect.
    io.use(async (socket, next) => {
        try {
            const payload = jwt.verify(socket.handshake.auth?.token ?? '', env.JWT_SECRET, { algorithms: ['HS256'] });
            if (!(await isActive(payload.sub))) return next(new Error('INVALID_TOKEN'));
            socket.data.userId = payload.sub;
            next();
        } catch {
            next(new Error('INVALID_TOKEN'));
        }
    });

    // Rooms from api.md: user:<id>, org:<id> for an active membership, admin for platform admins.
    io.on('connection', async (socket) => {
        try {
            const viewer = await loadViewer(socket.data.userId);
            const rooms = [SIGNED_IN_ROOM, `user:${viewer.id}`];
            if (viewer.orgId) rooms.push(`org:${viewer.orgId}`);
            if (viewer.isAdmin) rooms.push('admin');
            socket.join(rooms);
        } catch {
            socket.disconnect(true);
        }
    });
    return io;
}

// Null when there is no server (for example a script running the jobs), so callers can skip emitting.
export function getIO() {
    return io;
}
