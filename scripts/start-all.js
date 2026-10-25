import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs gateway, auth and core (and the bot, when it is present) as separate processes on one machine
// (one Render instance). Only the gateway listens on the public PORT; the others are reached over localhost.
// On Render's free plan a sleeping service is not woken by calls from another Render service,
// so hosting them together means one outside request wakes everything.

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GATEWAY_PORT = process.env.PORT ?? '4000';
const AUTH_PORT = process.env.AUTH_PORT ?? '4001';
const CORE_PORT = process.env.CORE_PORT ?? '4002';
const BOT_PORT = process.env.BOT_PORT ?? '4100';
// Downloaded from the red-drop-bot repo by scripts/fetch-bot.js during the build.
const BOT_DIR = path.join(root, '.bot');
const BOT_RESTART_DELAY_MS = 30_000;

const services = [
    { name: 'auth', cwd: path.join(root, 'services/auth'), env: { PORT: AUTH_PORT } },
    { name: 'core', cwd: path.join(root, 'services/core'), env: { PORT: CORE_PORT } },
    {
        name: 'gateway',
        cwd: path.join(root, 'services/gateway'),
        env: {
            PORT: GATEWAY_PORT,
            AUTH_SERVICE_URL: `http://127.0.0.1:${AUTH_PORT}`,
            CORE_SERVICE_URL: `http://127.0.0.1:${CORE_PORT}`,
        },
    },
];

let stopping = false;
const children = new Set();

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

function start({ name, cwd, env, script = 'src/server.js', onExit }) {
    const child = spawn(process.execPath, [script], {
        cwd,
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', prefixLines(name, process.stdout));
    child.stderr.on('data', prefixLines(name, process.stderr));
    child.on('exit', (code, signal) => {
        children.delete(child);
        onExit(code, signal);
    });
    children.add(child);
}

// If gateway, auth or core dies, stop everything so the host restarts it all together.
for (const service of services) {
    start({
        ...service,
        onExit: (code, signal) => {
            if (!stopping) console.error(`[${service.name}] exited (${signal ?? code}), stopping all services`);
            stopAll(code ?? 1);
        },
    });
}

// The bot is optional here: locally it usually runs from its own repo. It talks to the gateway over localhost.
// A bot crash (for example a second copy polling Telegram, or a bad token) must not take the API down,
// so it is restarted on its own after a pause instead.
function startBot() {
    start({
        name: 'bot',
        cwd: BOT_DIR,
        script: 'src/index.js',
        env: { PORT: BOT_PORT, BACKEND_URL: `http://127.0.0.1:${GATEWAY_PORT}/api/v1` },
        onExit: (code, signal) => {
            if (stopping) return;
            console.error(`[bot] exited (${signal ?? code}), restarting in ${BOT_RESTART_DELAY_MS / 1000} s`);
            setTimeout(() => !stopping && startBot(), BOT_RESTART_DELAY_MS);
        },
    });
}

// The bot's first outbox call goes through the gateway to core, so wait until both answer /health.
async function waitUntilReady(timeoutMs = 60_000) {
    const urls = [`http://127.0.0.1:${GATEWAY_PORT}/health`, `http://127.0.0.1:${CORE_PORT}/health`];
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !stopping) {
        const ok = await Promise.all(urls.map((url) => fetch(url).then((r) => r.ok, () => false)));
        if (ok.every(Boolean)) return;
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
}

if (!existsSync(path.join(BOT_DIR, 'src/index.js'))) {
    console.log('[bot] not started: no .bot/ folder (run `node scripts/fetch-bot.js` to include it)');
} else if (!process.env.TELEGRAM_BOT_TOKEN) {
    console.log('[bot] not started: TELEGRAM_BOT_TOKEN is not set');
} else {
    waitUntilReady().then(() => !stopping && startBot());
}

process.on('SIGTERM', () => stopAll(0));
process.on('SIGINT', () => stopAll(0));
