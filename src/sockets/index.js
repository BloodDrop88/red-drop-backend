const { Server } = require('socket.io');

// Real-time updates for staff/admin dashboards (e.g. live match status on a
// request). Event handlers are next-phase work (see CLAUDE.md Section 0) —
// this only wires up the transport so the scaffold is runnable end to end.
function initSockets(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: '*' },
  });

  io.on('connection', (socket) => {
    console.log(`Socket connected: ${socket.id}`);
  });

  return io;
}

module.exports = { initSockets };
