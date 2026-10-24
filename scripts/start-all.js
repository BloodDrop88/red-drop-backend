import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs gateway, auth and core as three separate processes on one machine (one Render instance).
// Only the gateway listens on the public PORT; it reaches auth and core over localhost.
// On Render's free plan a sleeping service is not woken by calls from another Render service,
// so hosting them together means one outside request wakes all three.

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUTH_PORT = process.env.AUTH_PORT ?? '4001';
const CORE_PORT = process.env.CORE_PORT ?? '4002';

const services = [
    { name: 'auth', env: { PORT: AUTH_PORT } },
    { name: 'core', env: { PORT: CORE_PORT } },
    {
        name: 'gateway',
        env: {
            PORT: process.env.PORT ?? '4000',
            AUTH_SERVICE_URL: `http://127.0.0.1:${AUTH_PORT}`,
            CORE_SERVICE_URL: `http://127.0.0.1:${CORE_PORT}`,
        },
    },
];

let stopping = false;
const children = [];

function stopAll(exitCode) {
    if (stopping) return;
    stopping = true;
    process.exitCode = exitCode;
    for (const child of children) {
        if (child.exitCode === null) child.kill('SIGTERM');
    }
}

// Prefix every log line with the service name, like `npm run dev` does.
function prefixLines(name, target) {
    return (chunk) => {
        for (const line of chunk.toString().split('\n')) {
            if (line) target.write(`[${name}] ${line}\n`);
        }
    };
}

for (const { name, env } of services) {
    const child = spawn(process.execPath, ['src/server.js'], {
        cwd: path.join(root, 'services', name),
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', prefixLines(name, process.stdout));
    child.stderr.on('data', prefixLines(name, process.stderr));
    // If one service dies, stop the rest so the host restarts everything together.
    child.on('exit', (code, signal) => {
        if (!stopping) console.error(`[${name}] exited (${signal ?? code}), stopping all services`);
        stopAll(code ?? 1);
    });
    children.push(child);
}

process.on('SIGTERM', () => stopAll(0));
process.on('SIGINT', () => stopAll(0));
