import http from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { initSocket } from './socket/index.js';
import { startJobs } from './jobs/index.js';

const server = http.createServer(app);
initSocket(server);

server.listen(env.PORT, () => {
    console.log(`Red Drop core service listening on http://localhost:${env.PORT}`);
    startJobs();
});
