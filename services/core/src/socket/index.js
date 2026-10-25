import { Server } from 'socket.io';
import { env } from '../config/env.js';

let io;

// The gateway forwards /socket.io (including the WebSocket upgrade) here, so CORS for sockets is set on this server.
// FRONTEND_URL is the list of allowed website origins.
export function initSocket(httpServer) {
    io = new Server(httpServer, { cors: { origin: env.FRONTEND_URL } });
    return io;
}

export function getIO() {
    if (!io) throw new Error('Socket.IO has not been initialised');
    return io;
}
