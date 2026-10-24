# red-drop-backend

Backend for Red Drop, split into three Node.js (Express) services that share one PostgreSQL database on Supabase.

```
Frontend ──HTTP/WS──> gateway :4000 ──┬──> auth :4001   (signup, login, JWT)       owns schema identity
                                      └──> core :4002   (/me, requests, Socket.IO)  owns schema core
                                                │
                                                └──HTTP──> red-drop-bot (Telegram notification service, separate repo)
```

| Service | Folder | Job |
|---|---|---|
| gateway | `services/gateway` | The only public entry point. CORS, rate limiting on `/api/v1/auth`, forwards `/api/v1/auth/*` to auth, every other `/api/v1/*` and `/socket.io` to core. |
| auth | `services/auth` | Accounts and login. Issues JWTs. |
| core | `services/core` | Every business rule in `docs/domain-rules.md`: profiles, organizations, requests, responses, walk-ins, jobs, realtime. Checks JWTs with the shared `JWT_SECRET`. |

Each service has its own `package.json`, `.env`, migrations and deploy, and can be run, changed and redeployed on its own.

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
npm run dev          # starts gateway, auth and core together with nodemon
```

Each service needs its own `.env` (copy `.env.example` in its folder). `JWT_SECRET` must be identical in auth and core.
Call everything through the gateway: `http://localhost:4000/api/v1/...`. Health checks: `/health` on each port.

## Deploy (Render)
Three web services from this repo, region Singapore, build `npm install`, start `npm start`, health check `/health`:

| Render service | Root directory | Environment |
|---|---|---|
| gateway (public URL for the frontend) | `services/gateway` | `NODE_ENV`, `FRONTEND_URL`, `AUTH_SERVICE_URL`, `CORE_SERVICE_URL` |
| auth | `services/auth` | `NODE_ENV`, `DATABASE_URL`, `JWT_SECRET` |
| core | `services/core` | `NODE_ENV`, `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `BOT_URL`, `BOT_SHARED_SECRET` |
