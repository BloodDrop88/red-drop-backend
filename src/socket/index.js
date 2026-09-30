import { Server } from 'socket.io';
import { env } from '../config/env.js';

let io;

export function initSocket(httpServer) {
  io = new Server(httpServer, { cors: { origin: env.FRONTEND_URL } });
  return io;
}

export function getIO() {
  if (!io) throw new Error('Socket.IO has not been initialised');
  return io;
}
