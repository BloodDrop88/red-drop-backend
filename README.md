# red-drop-backend

Backend for Red Drop, split into three Node.js (Express) services that share one PostgreSQL database on Supabase.

```
Frontend ──HTTP/WS──> gateway :4000 ──┬──> auth :4001   (signup, login, JWT)                 owns schema identity
                                      └──> core :4002   (/me, requests, matching, Socket.IO)  owns schema core
                                                ▲
red-drop-bot ──HTTP──> gateway ─────────────────┘  links chats, polls the Telegram message outbox
```

| Service | Folder | Job |
|---|---|---|
| gateway | `services/gateway` | The only public entry point. CORS, rate limiting on `/api/v1/auth`, forwards `/api/v1/auth/*` to auth, every other `/api/v1/*` and `/socket.io` to core. |
| auth | `services/auth` | Accounts and login. Issues JWTs. |
| core | `services/core` | Every business rule in `docs/domain-rules.md`: profiles, organizations, requests, matching, the Telegram outbox, responses, walk-ins, jobs, realtime. Checks JWTs with the shared `JWT_SECRET`. |

Each service has its own `package.json`, `.env` and migrations, runs as its own process, and can be run, changed and deployed on its own.

## Data ownership
- One Supabase Postgres database, one schema per service: `identity` (auth) and `core` (core).
- Only the owning service writes to its schema. Core may read `identity.users` (never `password_hash`).
- Each service builds its schema with its own numbered files in `src/db/migrations/`, tracked in `<schema>.schema_migrations`.
- Request, response and donation tables stay together in core, so a confirmation is one database transaction.

## Run locally
Needs Node 24.

```bash
npm install          # root: installs concurrently
npm run install:all  # installs each service
npm run migrate      # applies auth then core migrations
npm run seed         # demo hospitals and accounts (see red-drop-docs database.md)
npm run dev          # starts gateway, auth and core together with nodemon
```

Each service needs its own `.env` (copy `.env.example` in its folder). `JWT_SECRET` must be identical in auth and core.
Call everything through the gateway: `http://localhost:4000/api/v1/...`. Health checks: `/health` on each port.

`npm start` runs all three the way production does (`scripts/start-all.js`): plain `node`, no file watching, gateway on `PORT`, auth on 4001 and core on 4002.

## Deploy (Render)
All three services run on **one** Render web service, as three processes started by `scripts/start-all.js`. On Render's free plan a sleeping service is not woken by a request from another Render service, so separate free services return 502 after 15 idle minutes. On one instance the gateway reaches auth and core over localhost, and one outside request wakes everything.

| Setting | Value |
|---|---|
| Root directory | (blank, the repo root) |
| Region | Singapore |
| Build command | `npm install && npm run build` |
| Start command | `npm start` |
| Health check path | `/health` |
| Environment | `NODE_ENV`, `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL` (comma-separated website origins), `BOT_SHARED_SECRET` |

`PORT` is set by Render and goes to the gateway. `AUTH_SERVICE_URL` and `CORE_SERVICE_URL` are set by `start-all.js`.
The bot runs separately on Northflank (see the red-drop-bot repo). Its outbox polling, every few seconds from outside Render, keeps this instance awake. The website is on Cloudflare Pages.
With a paid plan (no sleeping), each folder can instead be its own Render service with its root directory set to `services/<service>`.
