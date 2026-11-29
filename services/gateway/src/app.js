import express from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { env } from './config/env.js';

function sendError(res, status, code, message) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code, message } }));
}

// Forwards matching requests to a service unchanged (same path, headers and body).
function proxyTo(target, options) {
    return createProxyMiddleware({
        target,
        changeOrigin: true,
        ...options,
        on: {
            error: (err, req, res) => {
                console.error(`Proxy error for ${req.method} ${req.url} -> ${target}:`, err.message);
                // For a WebSocket upgrade, res is a raw socket rather than an HTTP response.
                if (typeof res.writeHead !== 'function') return res.destroy();
                if (!res.headersSent) sendError(res, 502, 'SERVICE_UNAVAILABLE', 'The service is not reachable. Try again shortly.');
            },
        },
    });
}

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Not counted: the website asking every few seconds whether a Telegram app login was approved (it needs the
    // login's secret), and the bot's calls (they carry the bot secret and all come from the bot's one address).
    skip: (req) => req.path === '/telegram/app-login/poll' || req.path.startsWith('/bot/'),
    handler: (req, res) => {
        sendError(res, 429, 'TOO_MANY_REQUESTS', 'Too many attempts. Try again in 15 minutes.');
    },
});

// Socket.IO sets its own CORS headers on the core service, so it is proxied before the cors() middleware.
export const socketProxy = proxyTo(env.CORE_SERVICE_URL, { pathFilter: '/socket.io', ws: true });

export const app = express();

app.disable('x-powered-by');
// Render puts one proxy in front of this app; trusting it makes req.ip the real visitor for rate limiting.
app.set('trust proxy', 1);

app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'gateway' });
});

app.use(socketProxy);
app.use('/api', cors({ origin: env.FRONTEND_URL }));
app.use('/api/v1/auth', authLimiter);

// Order matters: /api/v1/auth goes to auth, every other /api/v1 path goes to core.
app.use(proxyTo(env.AUTH_SERVICE_URL, { pathFilter: '/api/v1/auth' }));
app.use(proxyTo(env.CORE_SERVICE_URL, { pathFilter: '/api/v1' }));

app.use((req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'Route not found.');
});
