import http from 'node:http';
import { app, socketProxy } from './app.js';
import { env } from './config/env.js';

const server = http.createServer(app);
// WebSocket upgrades bypass Express, so they are handed to the Socket.IO proxy directly.
server.on('upgrade', socketProxy.upgrade);

server.listen(env.PORT, () => {
    console.log(`Red Drop gateway listening on http://localhost:${env.PORT}`);
});
